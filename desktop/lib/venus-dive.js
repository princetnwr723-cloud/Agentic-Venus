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
// Accuracy note: Fast's 1024px/q45 frame can blur tiny text and small icons — that is the
// price of the speed; Balanced (1440px/q68) is the pick when small text matters.
// Live stream: capture runs CONTINUOUSLY at captureFps whether or not a step is in flight, so
// perception never waits for the model. Only changed frames are sent (frame-diff on top), and
// only the LATEST frame is ever sent — a stale frame is dropped, never queued. captureFps is
// the target clock; the overlay telemetry reports the measured fps, which is lower on slow PCs.
const SPEED_PROFILES = {
  fast: { id: "fast", label: "Fast", frameWidth: 1024, jpegQuality: 45, intervalMs: 20, diffSampleWidth: 144, maxSteps: 80, stepTimeoutMs: 30000, captureFps: 10, diffThreshold: 0.0015, staleFrameMs: 1200 },
  balanced: { id: "balanced", label: "Balanced", frameWidth: 1440, jpegQuality: 68, intervalMs: 180, diffSampleWidth: 176, maxSteps: 80, stepTimeoutMs: 30000, captureFps: 5, diffThreshold: 0.002, staleFrameMs: 3000 },
};
const speedProfile = (id) => SPEED_PROFILES[id] || SPEED_PROFILES.fast;

const ACTION_TYPES = ["click", "type", "scroll", "key", "open_app", "wait", "annotate", "done", "move", "double_click", "right_click", "drag"];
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
// Model coordinates must already be inside 0..1000. Clamping an out-of-range point
// (1400,-5) to the corner (1000,0) would click the window close button.
const coordOrNull = (v) => {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 && n <= 1000 ? Math.round(n) : null;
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
  if (type === "click" || type === "scroll" || type === "annotate" || type === "move" || type === "double_click" || type === "right_click" || type === "drag") {
    const x = coordOrNull(raw.x), y = coordOrNull(raw.y);
    if (x == null || y == null) { errors.push(type + " needs numeric x/y in 0..1000"); return null; }
    if (type === "click") return { type, x, y, button: raw.button === "right" ? "right" : "left", double: Boolean(raw.double), label };
    if (type === "double_click") return { type: "click", x, y, button: "left", double: true, label };
    if (type === "right_click") return { type: "click", x, y, button: "right", double: false, label };
    if (type === "move") return { type: "annotate", x, y, w: 80, h: 40, label };
    if (type === "drag") {
      const x2 = coordOrNull(raw.x2), y2 = coordOrNull(raw.y2);
      if (x2 == null || y2 == null) { errors.push("drag needs numeric x2/y2 in 0..1000"); return null; }
      return { type, x, y, x2, y2, label };
    }
    if (type === "scroll") {
      // Server model speaks pixels (dy -600 = up); executor speaks wheel ticks.
      const ticks = (v) => { const n = Number(v) || 0; const t = Math.abs(n) > 20 ? Math.round(n / 120) : Math.round(n); return Math.max(-20, Math.min(20, t || (n ? Math.sign(n) : 0))); };
      const dy = ticks(raw.dy), dx = ticks(raw.dx);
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
    try { data = JSON.parse(text); } catch { return { actions: [], errors: ["reply was not JSON"], done: false, summary: "", say: "", status: "stuck" }; }
  }
  const status = data && typeof data.status === "string" ? data.status.toLowerCase() : "";
  const annotation = str(data && (data.annotation || data.say), 300);
  // Server step replies: terminal statuses execute nothing, and needs_approval carries
  // its batch in approval.proposed (actions is empty on purpose until the person approves).
  if (status === "done") return { actions: [], errors, done: true, summary: annotation || str(data.summary, 500) || "Done.", say: annotation, status };
  if (status === "blocked" || status === "stuck") return { actions: [], errors, done: false, summary: annotation, say: annotation, status };
  const proposed = status === "needs_approval" && data.approval && Array.isArray(data.approval.proposed) ? data.approval.proposed : null;
  const list = proposed || (Array.isArray(data) ? data : Array.isArray(data && data.actions) ? data.actions : data && data.type ? [data] : []);
  if (!list.length && !(data && data.done)) errors.push("no actions in reply");
  if (list.length > MAX_ACTIONS) errors.push("too many actions in reply");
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
    say: annotation || str(data && data.say, 300),
    status: status || (doneAction ? "done" : "working"),
    needsApproval: status === "needs_approval",
    approvalReason: annotation,
  };
}

// ---- safety gate: pause before anything that sends, deletes, pays or submits ----
// A click is judged by the label the model saw on screen; typing is judged by its field label;
// Enter/Delete keys are judged by the surrounding command + labels. The person confirms in the
// overlay, exactly like Skydive pauses before send/delete.
const RISKY_WORDS = [
  "send", "delete", "remove", "pay", "payment", "buy", "purchase", "checkout", "submit",
  "password", "confirm order", "place order", "transfer", "withdraw", "unsubscribe",
  "discard", "erase", "destroy", "post", "publish", "reply all", "confirm", "approve",
];
const riskyWordIn = (text) => {
  const t = String(text || "").toLowerCase();
  return RISKY_WORDS.find((w) => new RegExp("(?<![a-z0-9])" + w.replace(/ /g, "\\s+") + "(?![a-z0-9])").test(t)) || null;
};

function safetyGate(actions, contextText = "") {
  const risky = [];
  for (const action of actions || []) {
    let reason = null;
    if (action.type === "click" || action.type === "drag") {
      const w = riskyWordIn(action.label);
      if (w) reason = `${action.type === "drag" ? "Dragging" : "Clicking"} "${action.label}" looks like ${w}.`;
    } else if (action.type === "type") {
      const w = riskyWordIn(action.label);
      if (w === "password" || /password|passcode|otp|verification code/i.test(action.label || "")) reason = "Typing into a password field.";
      else if (/[\r\n]/.test(action.text || "")) reason = "Typing a new line here would press Enter and may send it.";
      else if (w) reason = `Typing into "${action.label}" looks like ${w}.`;
    } else if (action.type === "key" && (action.key === "delete" || action.key === "backspace")) {
      reason = `Pressing ${action.key} deletes something.`;
    } else if (action.type === "key" && action.key === "enter") {
      const w = riskyWordIn(contextText) || riskyWordIn(action.label);
      const typedInMessage = (actions || []).some((a) => a.type === "type" && /message|chat|reply|comment|post/i.test(a.label || ""));
      if (w) reason = `Pressing Enter here looks like ${w}.`;
      else if (typedInMessage) reason = "Pressing Enter in a message box would send it.";
    } else if (action.type === "open_app") {
      const w = riskyWordIn(action.name) || riskyWordIn(action.label);
      if (w) reason = `Opening "${action.name}" looks like ${w}.`;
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
  let prepMs = null; // last streaming-prep execution time (interim words -> app/site open)
  return {
    noteCapture(now) {
      captures.push(now);
      while (captures.length && now - captures[0] > 3000) captures.shift();
    },
    noteLatency(ms) {
      if (Number.isFinite(ms) && ms >= 0) { latencies.push(ms); if (latencies.length > windowSize) latencies.shift(); }
    },
    notePrep(ms) {
      if (Number.isFinite(ms) && ms >= 0) prepMs = Math.round(ms);
    },
    snapshot(now) {
      while (captures.length && now - captures[0] > 3000) captures.shift();
      const fps = captures.length > 1 ? Math.round(((captures.length - 1) / Math.max(1, now - captures[0])) * 10000) / 10 : 0;
      const latencyMs = latencies.length ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length) : null;
      return { fps, latencyMs, prepMs };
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
  if (running && isStopCommand(clean)) return { kind: "stop" };
  if (running) return { kind: "redirect", text: clean, interrupt: isInterruptCommand(clean) };
  return { kind: "command", text: clean };
}

// A bare stop phrase (interim or final): "stop", "ruko", "band karo", "stop, not that".
// Word-boundary matched, so "stopwatch kholo" is a command, not a stop.
function isStopCommand(text) {
  const raw = String(text || "").trim().toLowerCase();
  if (!raw) return false;
  if (/^(stop|ruko|ruk jao|band karo|band kar|pause|cancel|रुको|बंद करो)\s*[,—-]/.test(raw)) return true;
  const t = raw.replace(/[.,!?]/g, " ").replace(/\s+/g, " ").trim();
  return /^(please )?(stop|ruko|ruk jao|rukjao|band karo|band kar|pause|cancel|रुको|बंद करो)( please| stop| now)?$/.test(t);
}

// ---- streaming prep (pure): start the safe part WHILE the person is still speaking ----
// Interim speech-recognition text goes in; at most one prep comes out, and it is always a
// single open_app action (known app, known site, explicit https/domain, or a web-search URL).
// Prep NEVER sends, deletes, pays, submits, types, or touches a password/OTP field — those
// still wait for the final command, the model, and the safety gate. Deterministic patterns
// (English + Hinglish) only: unlike a raw-audio model this cannot guess intent it cannot see
// in the words, which is exactly why it is safe to run on half-finished sentences.
// doneKeys (Set or array) is the dedupe ledger for the current utterance: call again with the
// same interim text and the NEXT not-yet-done prep is returned (open Chrome, then search).
// One search per utterance: the query is still growing while speaking, so a second, longer
// query must not open a second tab — the final command/model refine from the first results.
const PREP_APPS = [
  { name: "chrome", label: "Chrome", aliases: ["google chrome", "chrome"] },
  { name: "safari", label: "Safari", aliases: ["safari"] },
  { name: "edge", label: "Edge", aliases: ["microsoft edge", "edge"] },
  { name: "firefox", label: "Firefox", aliases: ["firefox"] },
  { name: "notepad", label: "Notepad", aliases: ["notepad"] },
  { name: "textedit", label: "TextEdit", aliases: ["textedit", "text edit"] },
  { name: "finder", label: "Finder", aliases: ["finder"] },
  { name: "explorer", label: "File Explorer", aliases: ["file explorer", "explorer"] },
  { name: "calculator", label: "Calculator", aliases: ["calculator", "calc"] },
  { name: "mail", label: "Mail", aliases: ["mail app", "mail"] },
  { name: "outlook", label: "Outlook", aliases: ["microsoft outlook", "outlook"] },
  { name: "word", label: "Word", aliases: ["microsoft word", "word"] },
  { name: "excel", label: "Excel", aliases: ["microsoft excel", "excel"] },
  { name: "vscode", label: "VS Code", aliases: ["visual studio code", "vs code", "vscode"] },
  { name: "terminal", label: "Terminal", aliases: ["terminal"] },
  { name: "spotify", label: "Spotify", aliases: ["spotify"] },
  { name: "whatsapp", label: "WhatsApp", aliases: ["whatsapp"] },
  { name: "slack", label: "Slack", aliases: ["slack"] },
  { name: "zoom", label: "Zoom", aliases: ["zoom"] },
];
const PREP_SITES = [
  { label: "YouTube", url: "https://www.youtube.com", aliases: ["youtube"] },
  { label: "Gmail", url: "https://mail.google.com", aliases: ["gmail"] },
  { label: "Google", url: "https://www.google.com", aliases: ["google"] },
  { label: "GitHub", url: "https://github.com", aliases: ["github"] },
  { label: "Facebook", url: "https://www.facebook.com", aliases: ["facebook"] },
  { label: "Instagram", url: "https://www.instagram.com", aliases: ["instagram"] },
  { label: "LinkedIn", url: "https://www.linkedin.com", aliases: ["linkedin"] },
  { label: "Amazon", url: "https://www.amazon.in", aliases: ["amazon"] },
  { label: "Flipkart", url: "https://www.flipkart.com", aliases: ["flipkart"] },
  { label: "Netflix", url: "https://www.netflix.com", aliases: ["netflix"] },
  { label: "ChatGPT", url: "https://chatgpt.com", aliases: ["chatgpt", "chat gpt"] },
  { label: "WhatsApp Web", url: "https://web.whatsapp.com", aliases: ["whatsapp web"] },
];
const PREP_OPEN_BEFORE = "(?:open(?: up)?|launch|start|run|visit|go to|kholo|khol do|chalao|chalu karo|खोलो)";
const PREP_OPEN_AFTER = "(?:kholo|khol do|kholna|khol|chalao|chalu karo|open karo|open kar do|open karna|jao|chalo|खोलो)";
const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// Where does "<verb> <alias>" or "<alias> <verb>" occur? Returns index or -1.
function prepAliasIndex(t, alias) {
  const a = escapeRegExp(alias);
  const before = new RegExp(`\\b${PREP_OPEN_BEFORE}\\s+(?:the\\s+|my\\s+)?${a}\\b`).exec(t);
  if (before) return before.index;
  const after = new RegExp(`\\b${a}\\s+(?:ko\\s+|pe\\s+|par\\s+|me\\s+|mein\\s+)?${PREP_OPEN_AFTER}\\b`).exec(t);
  return after ? after.index : -1;
}
const PREP_UNSTABLE_END = new Set(["to", "for", "in", "on", "at", "of", "the", "a", "an", "and", "aur", "ka", "ki", "ke", "me", "mein", "par", "pe", "se", "with", "from", "near"]);
function cleanPrepQuery(raw) {
  let q = String(raw || "").trim().replace(/\s+/g, " ");
  q = q.replace(/^(?:please\s+|zara\s+)/, "").replace(/\s+(?:please|na|now|jaldi|karo|kar do)$/, "");
  // "open chrome and search ..." / "chrome me ..." prefixes are instructions, not query words.
  q = q.replace(/^(?:open|launch|kholo)\s+\w+(?:\s+\w+)?\s+(?:and|aur)\s+/, "");
  q = q.replace(/^(?:chrome|google|youtube|internet|web)\s+(?:me|mein|pe|par|on)\s+/, "");
  q = q.replace(/\s+(?:on|in)\s+(?:google|chrome|youtube|the web|web)$/, "");
  return q.trim();
}
function prepSearchCandidate(t) {
  let query = null, explicit = false, index = -1;
  let m = /\b(search for|search about|look up|lookup|google|search|find)\s+(.+)$/.exec(t);
  if (m && !/^(karo|kar do|karna)\b/.test(m[2])) {
    explicit = m[1] !== "find";
    query = m[2]; index = m.index;
  } else if ((m = /\b(?:search karo|search kar do|dhundho|dhoondho|dhundo|khojo|google karo|google kar do)\s+(.+)$/.exec(t))) {
    explicit = true; query = m[1]; index = m.index;
  } else if ((m = /^(.+?)\s+(?:search karo|search kar do|search karna|dhundho|dhoondho|dhundo|khojo|google karo|google kar do)\b/.exec(t))) {
    explicit = true; query = m[1]; index = m.index;
  }
  if (query == null) return null;
  query = cleanPrepQuery(query);
  const words = query ? query.split(" ") : [];
  // Still mid-phrase ("flights to…") or too short to be stable: wait for more words.
  if (!words.length || PREP_UNSTABLE_END.has(words[words.length - 1])) return null;
  if (words.length < 3 && !(explicit && words.length >= 2)) return null;
  if (PREP_APPS.some((a) => a.aliases.includes(query)) || PREP_SITES.some((s) => s.aliases.includes(query))) return null;
  const onYouTube = /\byoutube\b/.test(t);
  const url = onYouTube
    ? "https://www.youtube.com/results?search_query=" + encodeURIComponent(query)
    : "https://www.google.com/search?q=" + encodeURIComponent(query);
  return {
    key: `search:${onYouTube ? "youtube" : "google"}:${query}`,
    kind: "search", index, confidence: words.length >= 5 ? 0.92 : 0.85,
    label: `Search: ${query}`, query,
    status: `Started while you speak: Searching for “${query}”…`,
    action: { type: "open_app", name: url, label: `Search: ${query}` },
  };
}
function streamingPrep(text, doneKeys) {
  const raw = String(text || "").trim().toLowerCase().slice(0, 500);
  if (!raw || isStopCommand(raw)) return null;
  // Secrets are never prepped on, and a negated/question command is not a command to start.
  if (/\b(password|passwd|otp|cvv|pin code|card number|secret key|one time code)\b/.test(raw)) return null;
  // Never send a secret-looking interim phrase to a search engine or open it as a URL.
  if (/[\w.+-]+@[\w-]+\.[\w.]+/.test(raw)) return null;
  if (/(?:\d[ -]?){12,}\d/.test(raw)) return null;
  if (/\b(don't|dont|do not|never)\s+(open|launch|start|search|go)\b/.test(raw)) return null;
  if (/\bmat\s+(kholo|kholna|chalao|search)\b/.test(raw) || /\b(kholo|open)\s+mat\b/.test(raw)) return null;
  if (/^(how|kaise|kya|why|kyun)\b/.test(raw)) return null;
  const done = doneKeys instanceof Set ? doneKeys : new Set(doneKeys || []);
  const t = raw.replace(/[.,!?;:"'()]/g, " ").replace(/\s+/g, " ").trim();
  const candidates = [];
  for (const site of PREP_SITES) {
    for (const alias of site.aliases) {
      const index = prepAliasIndex(t, alias);
      if (index >= 0) {
        candidates.push({
          key: `site:${site.label.toLowerCase()}`, kind: "site", index, confidence: 0.95,
          label: site.label, status: `Started while you speak: Opening ${site.label}…`,
          action: { type: "open_app", name: site.url, label: site.label },
        });
        break;
      }
    }
  }
  for (const app of PREP_APPS) {
    // WhatsApp Web (site, above) wins over the WhatsApp app when "web" was said.
    if (app.name === "whatsapp" && /\bwhatsapp web\b/.test(t)) continue;
    for (const alias of app.aliases) {
      const index = prepAliasIndex(t, alias);
      if (index >= 0) {
        candidates.push({
          key: `app:${app.name}`, kind: "app", index, confidence: 0.95,
          label: app.label, status: `Started while you speak: Opening ${app.label}…`,
          action: { type: "open_app", name: app.name, label: app.label },
        });
        break;
      }
    }
  }
  // Explicit https / www / bare domain ("open example.com", "github.com kholo").
  const urlMatch = /(https:\/\/[^\s]+|www\.[^\s]+|\b[a-z0-9][a-z0-9-]*\.(?:com|in|org|net|io|co|ai|dev|xyz|app|me|tv)(?:\.[a-z]{2})?(?:\/[^\s]*)?)/.exec(raw);
  if (urlMatch) {
    const explicitUrl = /^(https:\/\/|www\.)/.test(urlMatch[1]);
    const hasOpenVerb = new RegExp(`\\b${PREP_OPEN_BEFORE}\\b|\\b${PREP_OPEN_AFTER}\\b`).test(t);
    if (explicitUrl || hasOpenVerb) {
      try {
        const u = new URL(explicitUrl && urlMatch[1].startsWith("https://") ? urlMatch[1].replace(/[.,!?)]+$/, "") : "https://" + urlMatch[1].replace(/[.,!?)]+$/, ""));
        const host = u.hostname.toLowerCase();
        const local = host === "localhost" || /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host);
        // A prep GET must never trigger an action: no delete/unsubscribe/confirm/pay
        // paths and no token-bearing query strings while the sentence is unfinished.
        const riskyUrl = /\b(delete|remove|unsubscribe|confirm|approve|pay|payment|checkout|transfer|deactivate|close-account)\b/i.test(u.pathname + u.search)
          || /[?&](token|key|secret|auth|code|password)=/i.test(u.search);
        if (u.protocol === "https:" && host.includes(".") && !u.username && !u.password && !local && !riskyUrl) {
          candidates.push({
            key: `url:${host}${u.pathname === "/" ? "" : u.pathname}`, kind: "url",
            index: urlMatch.index, confidence: 0.95, label: host,
            status: `Started while you speak: Opening ${host}…`,
            action: { type: "open_app", name: u.toString(), label: host },
          });
        }
      } catch { /* not a usable address: no prep */ }
    }
  }
  const search = prepSearchCandidate(t);
  if (search) candidates.push(search);
  const fresh = candidates.filter((c) => !done.has(c.key)
    && !(c.kind === "search" && [...done].some((k) => String(k).startsWith("search:")))
    // A site and its own domain are the same prep ("open youtube.com").
    && !(c.kind === "url" && candidates.some((o) => o.kind === "site" && o.action.name.includes(c.label))));
  fresh.sort((a, b) => a.index - b.index || b.confidence - a.confidence);
  if (!fresh.length) return null;
  const { index, ...prep } = fresh[0];
  return prep;
}

// The JSON body for POST /api/venus-dive/step (backend built separately; this is the contract).
// prepHistory lists what streaming prep already opened while the person was speaking, so the
// model continues from there instead of repeating it (and follows the final command if the
// finished sentence contradicts the prep).
function buildStepRequest({ command, model, speed, step, frame, display, history, stream, redirect, prepHistory, bucket, sessionId, context, agentName, elements, crop }) {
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
    // In-chat dive: same agent/context, metered in the in-chat bucket.
    bucket: bucket === "in-chat" ? "in-chat" : "standalone",
    sessionId: String(sessionId || "default").slice(0, 80),
    context: context ? String(context).slice(0, 3000) : null,
    agentName: agentName ? String(agentName).slice(0, 80) : null,
    elements: normaliseElements(elements),
    crop: crop && crop.w > 0 && crop.h > 0 ? crop : null,
    prepHistory: (Array.isArray(prepHistory) ? prepHistory : []).slice(-6).map((p) => (typeof p === "string"
      ? { label: p.slice(0, 160) }
      : {
        key: str(p && p.key, 200), kind: str(p && p.kind, 20), label: str(p && p.label, 160),
        action: str(p && (p.actionName || (p.action && p.action.name)), 300),
      })),
  };
}

// Screen element map: accessibility tree (macOS AX / Windows UIA via the main
// process hook) or OCR text, normalised to 0..1000. Never invents elements.
function normaliseElements(raw, max = 60) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const e of raw) {
    if (!e || typeof e !== "object") continue;
    const label = String(e.label || e.name || e.text || "").trim().slice(0, 120);
    const x = Math.round(Number(e.x)), y = Math.round(Number(e.y));
    if (!label || !Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x > 1000 || y < 0 || y > 1000) continue;
    out.push({ label, role: String(e.role || "").slice(0, 40), x, y });
    if (out.length >= max) break;
  }
  return out;
}

// Changed-region crop in 0..1000 space from a frameDiff box (sample pixels).
function cropFromDiff(box, sampleWidth, sampleHeight, pad = 60) {
  if (!box || !sampleWidth || !sampleHeight) return null;
  const x0 = Math.max(0, Math.round((box.x / sampleWidth) * 1000) - pad);
  const y0 = Math.max(0, Math.round((box.y / sampleHeight) * 1000) - pad);
  const w = Math.min(1000 - x0, Math.round((box.w / sampleWidth) * 1000) + pad * 2);
  const h = Math.min(1000 - y0, Math.round((box.h / sampleHeight) * 1000) + pad * 2);
  if (w * h >= 0.8 * 1000 * 1000) return null; // basically the whole screen: send full frame
  return { x: x0, y: y0, w, h };
}

module.exports = {
  normaliseElements, cropFromDiff,
  MODEL_NOTE, MODELS, modelById, SPEED_PROFILES, speedProfile,
  ACTION_TYPES, MAX_ACTIONS, KEY_ALLOWLIST, normaliseKey, isSafeKey,
  clampCoord, toScreenPoint, parseActions, safetyGate, RISKY_WORDS,
  frameDiff, batchActions, buildStepRequest,
  createFramePipeline, createTelemetry, MIC_STATES, micTransition,
  INTERRUPT_WORDS, isInterruptCommand, voiceIntent, isStopCommand,
  streamingPrep, PREP_APPS, PREP_SITES,
};
