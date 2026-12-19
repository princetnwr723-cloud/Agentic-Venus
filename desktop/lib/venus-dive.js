"use strict";
// Venus Dive core: the pure, testable brain shared by the overlay loop in main.js and the tests.
// No Electron, no OS calls here. The model looks at a screenshot and answers with actions in a
// 0..1000 coordinate space (so the same answer works on any screen size); this file validates
// those actions, decides which ones must pause for the person's OK, and works out whether the
// screen actually changed since the last frame (so unchanged frames are never re-sent: speed).

const MODEL_NOTE = "Choose the best model — GPT-6.3 Astra and Fable 5.2 work best. If something goes wrong while working, it is usually the model, try the other one.";

// The backend maps these ids to real providers; the desktop only ever sends the id.
const MODELS = [
  { id: "gpt-6.3-astra", label: "GPT-6.3 Astra", recommended: true },
  { id: "fable-5.2", label: "Fable 5.2", recommended: true },
  { id: "gpt-5.2", label: "GPT-5.2" },
  { id: "claude-sonnet-4.5", label: "Claude Sonnet 4.5" },
  { id: "gemini-3-pro", label: "Gemini 3 Pro" },
];
const modelById = (id) => MODELS.find((m) => m.id === id) || MODELS[0];

// Speed first: Fast sends a smaller, lighter frame more often; Balanced trades a little speed
// for a sharper picture when small text matters. intervalMs is the pause between loop steps.
// Live stream: capture runs CONTINUOUSLY at captureFps whether or not a step is in flight, so
// perception never waits for the model. Only changed frames are sent (frame-diff on top), and
// only the LATEST frame is ever sent — a stale frame is dropped, never queued.
const SPEED_PROFILES = {
  fast: { id: "fast", label: "Fast", frameWidth: 1280, jpegQuality: 55, intervalMs: 120, diffSampleWidth: 160, maxSteps: 80, stepTimeoutMs: 30000, captureFps: 5, diffThreshold: 0.0015, staleFrameMs: 2500 },
  balanced: { id: "balanced", label: "Balanced", frameWidth: 1600, jpegQuality: 72, intervalMs: 300, diffSampleWidth: 192, maxSteps: 80, stepTimeoutMs: 30000, captureFps: 2, diffThreshold: 0.002, staleFrameMs: 4000 },
};
const speedProfile = (id) => SPEED_PROFILES[id] || SPEED_PROFILES.fast;

const ACTION_TYPES = ["click", "type", "scroll", "key", "open_app", "wait", "annotate", "done"];
const MAX_ACTIONS = 12;
const MAX_TEXT = 2000;

// Keys the model may press. Anything else is rejected, so a key action can never smuggle a
// shell/OS shortcut we did not intend (no Win+R style launchers, no arbitrary chords).
const KEY_ALLOWLIST = new Set([
  "enter", "tab", "escape", "backspace", "delete", "space",
  "up", "down", "left", "right", "home", "end", "pageup", "pagedown",
  "ctrl+a", "ctrl+c", "ctrl+v", "ctrl+x", "ctrl+z", "ctrl+s", "ctrl+f", "ctrl+l", "ctrl+t", "ctrl+w",
  "cmd+a", "cmd+c", "cmd+v", "cmd+x", "cmd+z", "cmd+s", "cmd+f", "cmd+l", "cmd+t", "cmd+w",
  "alt+tab", "shift+tab",
]);
const normaliseKey = (k) => String(k || "").trim().toLowerCase().replace(/\s+/g, "").replace("return", "enter").replace("esc", "escape").replace("command+", "cmd+").replace("control+", "ctrl+");
const isSafeKey = (k) => KEY_ALLOWLIST.has(normaliseKey(k));

const clampCoord = (v) => {
  const n = Number(v);
  if (!Number.isFinite(n)) return null;
  return Math.min(1000, Math.max(0, Math.round(n)));
};
// 0..1000 model space -> real screen pixels inside a display's bounds.
function toScreenPoint(action, bounds) {
  const x = clampCoord(action && action.x), y = clampCoord(action && action.y);
  if (x == null || y == null || !bounds) return null;
  return {
    x: Math.round(bounds.x + (x / 1000) * bounds.width),
    y: Math.round(bounds.y + (y / 1000) * bounds.height),
  };
}

const str = (v, max) => (typeof v === "string" ? v.slice(0, max) : "");

// Validate one raw action. Returns the cleaned action or null (with the reason pushed to errors).
function cleanAction(raw, errors) {
  if (!raw || typeof raw !== "object") { errors.push("action is not an object"); return null; }
  const type = String(raw.type || "").trim().toLowerCase();
  if (!ACTION_TYPES.includes(type)) { errors.push("unknown action type: " + type); return null; }
  const label = str(raw.label || raw.target || "", 120);
  if (type === "click" || type === "scroll" || type === "annotate") {
    const x = clampCoord(raw.x), y = clampCoord(raw.y);
    if (x == null || y == null) { errors.push(type + " needs numeric x/y in 0..1000"); return null; }
    if (type === "click") return { type, x, y, button: raw.button === "right" ? "right" : "left", double: Boolean(raw.double), label };
    if (type === "scroll") {
      const dy = Math.max(-20, Math.min(20, Math.round(Number(raw.dy) || 0)));
      const dx = Math.max(-20, Math.min(20, Math.round(Number(raw.dx) || 0)));
      if (!dx && !dy) { errors.push("scroll needs dx or dy"); return null; }
      return { type, x, y, dx, dy, label };
    }
    return { type, x, y, w: clampCoord(raw.w) ?? 80, h: clampCoord(raw.h) ?? 40, label: label || str(raw.text, 120) };
  }
  if (type === "type") {
    const text = str(raw.text, MAX_TEXT);
    if (!text) { errors.push("type needs text"); return null; }
    return { type, text, label };
  }
  if (type === "key") {
    const key = normaliseKey(raw.key || raw.keys);
    if (!isSafeKey(key)) { errors.push("key not allowed: " + key); return null; }
    return { type, key, label };
  }
  if (type === "open_app") {
    const name = str(raw.name || raw.app || raw.url, 200).trim();
    if (!name) { errors.push("open_app needs a name or https URL"); return null; }
    return { type, name, label };
  }
  if (type === "wait") return { type, ms: Math.max(50, Math.min(5000, Math.round(Number(raw.ms) || 500))) };
  return { type: "done", summary: str(raw.summary || raw.text, 500), label }; // done
}

// Parse whatever the backend/model returned: an object, an array, or JSON text (fences tolerated).
// Always returns { actions, errors, done, summary, say } — never throws.
function parseActions(input) {
  const errors = [];
  let data = input;
  if (typeof input === "string") {
    const text = input.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
    try { data = JSON.parse(text); } catch { return { actions: [], errors: ["reply was not JSON"], done: false, summary: "", say: "" }; }
  }
  const list = Array.isArray(data) ? data : Array.isArray(data && data.actions) ? data.actions : data && data.type ? [data] : [];
  if (!list.length && !(data && data.done)) errors.push("no actions in reply");
  const actions = [];
  for (const raw of list.slice(0, MAX_ACTIONS)) {
    const a = cleanAction(raw, errors);
    if (a) actions.push(a);
    if (a && a.type === "done") break; // nothing after done runs
  }
  const doneAction = actions.find((a) => a.type === "done");
  return {
    actions,
    errors,
    done: Boolean(doneAction || (data && data.done)),
    summary: (doneAction && doneAction.summary) || str(data && data.summary, 500),
    say: str(data && (data.say || data.status), 300),
  };
}

// ---- safety gate: pause before anything that sends, deletes, pays or submits ----
// A click is judged by the label the model saw on screen; typing is judged by its field label;
// Enter/Delete keys are judged by the surrounding command + labels. The person confirms in the
// overlay, exactly like Skydive pauses before send/delete.
const RISKY_WORDS = [
  "send", "delete", "remove", "pay", "payment", "buy", "purchase", "checkout", "submit",
  "password", "confirm order", "place order", "transfer", "withdraw", "unsubscribe",
  "discard", "erase", "destroy", "post", "publish", "reply all",
];
const riskyWordIn = (text) => {
  const t = " " + String(text || "").toLowerCase() + " ";
  return RISKY_WORDS.find((w) => t.includes(w)) || null;
};

function safetyGate(actions, contextText = "") {
  const risky = [];
  for (const action of actions || []) {
    let reason = null;
    if (action.type === "click") {
      const w = riskyWordIn(action.label);
      if (w) reason = `Clicking "${action.label}" looks like ${w}.`;
    } else if (action.type === "type") {
      const w = riskyWordIn(action.label);
      if (w === "password") reason = "Typing into a password field.";
      else if (w) reason = `Typing into "${action.label}" looks like ${w}.`;
    } else if (action.type === "key" && (action.key === "delete" || action.key === "backspace")) {
      reason = `Pressing ${action.key} deletes something.`;
    } else if (action.type === "key" && action.key === "enter") {
      const w = riskyWordIn(contextText) || riskyWordIn(action.label);
      if (w) reason = `Pressing Enter here looks like ${w}.`;
    } else if (action.type === "open_app") {
      const w = riskyWordIn(action.name);
      if (w === "pay" || w === "payment") reason = `Opening "${action.name}" looks like a payment step.`;
    }
    if (reason) risky.push({ action, reason });
  }
  return { needsConfirm: risky.length > 0, risky, reasons: risky.map((r) => r.reason) };
}

// ---- frame diff on raw RGBA buffers (pure) ----
// Compares two same-size raw frames tile by tile. Returns whether enough changed to be worth
// another model call, the changed ratio, and the bounding box of the change (in pixels).
function frameDiff(prev, next, width, height, opts = {}) {
  const tile = Math.max(4, opts.tile || 16);
  const threshold = opts.threshold ?? 0.002; // 0.2% of pixels changed = worth a new look
  const delta = opts.delta ?? 24; // per-channel change that counts as "different"
  if (!prev || !next || prev.length !== next.length || width <= 0 || height <= 0 || prev.length < width * height * 4) {
    return { changed: true, ratio: 1, box: null, tilesChanged: 0, tilesTotal: 0 };
  }
  let changedPx = 0;
  let minX = width, minY = height, maxX = -1, maxY = -1;
  const tilesX = Math.ceil(width / tile), tilesY = Math.ceil(height / tile);
  const tileHit = new Set();
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      if (Math.abs(prev[i] - next[i]) > delta || Math.abs(prev[i + 1] - next[i + 1]) > delta || Math.abs(prev[i + 2] - next[i + 2]) > delta) {
        changedPx++;
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
        tileHit.add(Math.floor(y / tile) * tilesX + Math.floor(x / tile));
      }
    }
  }
  const ratio = changedPx / (width * height);
  return {
    changed: ratio >= threshold,
    ratio,
    box: maxX < 0 ? null : { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 },
    tilesChanged: tileHit.size,
    tilesTotal: tilesX * tilesY,
  };
}

// ---- batching: fewer OS round-trips, same order ----
// Consecutive waits merge, consecutive scrolls at one spot merge, and a batch never crosses a
// done/annotate boundary. Risky actions are isolated into their own batch so the confirm pause
// happens exactly before them, not after earlier actions in the same batch already ran.
function batchActions(actions, contextText = "") {
  const batches = [];
  let current = [];
  const flush = () => { if (current.length) batches.push(current); current = []; };
  for (const action of actions || []) {
    const risky = safetyGate([action], contextText).needsConfirm;
    if (risky) { flush(); batches.push([action]); continue; }
    const last = current[current.length - 1];
    if (action.type === "wait" && last && last.type === "wait") { last.ms = Math.min(5000, last.ms + action.ms); continue; }
    if (action.type === "scroll" && last && last.type === "scroll" && last.x === action.x && last.y === action.y) {
      last.dx = Math.max(-20, Math.min(20, last.dx + action.dx));
      last.dy = Math.max(-20, Math.min(20, last.dy + action.dy));
      continue;
    }
    current.push({ ...action });
    if (action.type === "done" || action.type === "annotate") flush();
  }
  flush();
  return batches;
}

// ---- live stream pipeline (pure): latest frame wins, stale frames die ----
// Capture produces frames continuously; the step loop consumes them. This gate decides what
// may be sent: a frame is sendable only if it is the newest captured, it changed enough since
// the last SENT frame (or it is the first / a redirect forced a fresh look), and it is not
// older than staleFrameMs when picked up. While a step is in flight, newer frames simply
// replace the pending one — the queue depth is always at most 1.
function createFramePipeline(profile) {
  const p = profile || SPEED_PROFILES.fast;
  let seq = 0;
  let latest = null; // { seq, capturedAt, changedRatio, force }
  let lastSentSeq = 0;
  let sent = 0, droppedStale = 0, skippedUnchanged = 0;
  return {
    // Called by the capture loop for every captured frame. diffRatio vs previous capture.
    offer(capturedAt, diffRatio, force = false) {
      seq += 1;
      const changed = force || diffRatio == null || diffRatio >= p.diffThreshold;
      if (!changed) { skippedUnchanged += 1; return { seq, accepted: false, reason: "unchanged" }; }
      if (latest && latest.seq > lastSentSeq) droppedStale += 1; // replaced before ever being sent
      latest = { seq, capturedAt, changedRatio: diffRatio, force: Boolean(force) };
      return { seq, accepted: true };
    },
    // Called by the step loop when it is free to think. Returns the frame meta to send or null.
    take(now) {
      if (!latest || latest.seq <= lastSentSeq) return null;
      if (now - latest.capturedAt > p.staleFrameMs && !latest.force) {
        droppedStale += 1;
        const staleSeq = latest.seq;
        latest = null;
        return { stale: true, seq: staleSeq };
      }
      lastSentSeq = latest.seq;
      sent += 1;
      const out = { ...latest };
      latest = null;
      return out;
    },
    hasPending: () => Boolean(latest && latest.seq > lastSentSeq),
    stats: () => ({ captured: seq, sent, droppedStale, skippedUnchanged }),
  };
}

// Rolling latency (step round-trip) + measured capture fps, for the honest overlay readout.
function createTelemetry(windowSize = 12) {
  const latencies = [];
  const captures = [];
  return {
    noteCapture(now) {
      captures.push(now);
      while (captures.length && now - captures[0] > 3000) captures.shift();
    },
    noteLatency(ms) {
      if (Number.isFinite(ms) && ms >= 0) { latencies.push(ms); if (latencies.length > windowSize) latencies.shift(); }
    },
    snapshot(now) {
      while (captures.length && now - captures[0] > 3000) captures.shift();
      const fps = captures.length > 1 ? Math.round(((captures.length - 1) / Math.max(1, now - captures[0])) * 10000) / 10 : 0;
      const latencyMs = latencies.length ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length) : null;
      return { fps, latencyMs };
    },
  };
}

// ---- live mic (pure): state machine + Hinglish interrupt detection ----
// States: off -> listening (continuous) -> hearing (interim words) -> listening ...
// A final utterance while idle starts a dive; while working it REDIRECTS the dive.
const MIC_STATES = ["off", "listening", "hearing", "unavailable", "denied"];
function micTransition(state, event) {
  const s = MIC_STATES.includes(state) ? state : "off";
  switch (event) {
    case "toggle_on": return s === "unavailable" || s === "denied" ? s : "listening";
    case "toggle_off": return "off";
    case "interim": return s === "listening" || s === "hearing" ? "hearing" : s;
    case "final": return s === "hearing" || s === "listening" ? "listening" : s;
    case "silence": return s === "hearing" ? "listening" : s;
    case "unavailable": return "unavailable";
    case "denied": return "denied";
    case "error": return s === "off" ? "off" : "listening"; // recogniser auto-restarts while live
    default: return s;
  }
}
// Words that mean "stop / change direction" mid-task, English + Hinglish (Roman + Devanagari).
const INTERRUPT_WORDS = [
  "stop", "wait", "hold on", "pause", "cancel", "no no", "not that",
  "ruko", "ruk jao", "rukjao", "band karo", "band kar", "mat karo", "nahi nahi",
  "pehle ye", "pehle yeh", "usko chhodo", "chhodo", "रुको", "बंद करो", "मत करो", "पहले ये",
];
function isInterruptCommand(text) {
  const t = " " + String(text || "").toLowerCase().replace(/[.,!?]/g, " ").replace(/\s+/g, " ") + " ";
  return INTERRUPT_WORDS.some((w) => t.includes(" " + w + " ") || t.includes(" " + w));
}
// What a final utterance should do, given whether a dive is running.
function voiceIntent(text, running) {
  const clean = String(text || "").trim();
  if (!clean) return { kind: "ignore" };
  if (running && /^(stop|band karo|band kar|ruk jao|ruko|रुको|बंद करो)[.! ]*$/i.test(clean)) return { kind: "stop" };
  if (running) return { kind: "redirect", text: clean, interrupt: isInterruptCommand(clean) };
  return { kind: "command", text: clean };
}

// The JSON body for POST /api/venus-dive/step (backend built separately; this is the contract).
function buildStepRequest({ command, model, speed, step, frame, display, history, stream, redirect }) {
  return {
    command: String(command || "").slice(0, 2000),
    model: modelById(model).id,
    speed: speedProfile(speed).id,
    step: Math.max(0, Math.round(Number(step) || 0)),
    coordinateSpace: 1000,
    display: display ? { width: display.width, height: display.height, scaleFactor: display.scaleFactor || 1 } : null,
    screen: display ? { width: display.width, height: display.height } : null,
    frame: frame ? { mime: "image/jpeg", mediaType: "image/jpeg", width: frame.width, height: frame.height, data: frame.data } : null,
    history: Array.isArray(history) ? history.slice(-12) : [],
    // Live-stream meta: the server may ignore it; it proves which frame this is and how fresh.
    stream: stream ? {
      live: true,
      frameSeq: Math.max(0, Math.round(Number(stream.frameSeq) || 0)),
      capturedAt: Number(stream.capturedAt) || null,
      changedRatio: Number.isFinite(stream.changedRatio) ? stream.changedRatio : null,
    } : null,
    redirect: redirect ? String(redirect).slice(0, 500) : null,
  };
}

module.exports = {
  MODEL_NOTE, MODELS, modelById, SPEED_PROFILES, speedProfile,
  ACTION_TYPES, MAX_ACTIONS, KEY_ALLOWLIST, normaliseKey, isSafeKey,
  clampCoord, toScreenPoint, parseActions, safetyGate, RISKY_WORDS,
  frameDiff, batchActions, buildStepRequest,
  createFramePipeline, createTelemetry, MIC_STATES, micTransition,
  INTERRUPT_WORDS, isInterruptCommand, voiceIntent,
};
