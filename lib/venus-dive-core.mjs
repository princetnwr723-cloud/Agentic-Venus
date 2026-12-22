// Venus Dive step logic, pure and testable (no I/O, no frame storage).
// The desktop overlay sends ONE screenshot frame + the user's command; the
// model answers with the next small batch of actions in a strict JSON schema;
// this module validates the request, parses/clamps the model's reply, and
// applies the server-side safety gate before anything reaches the desktop.
//
// Coordinate system: x/y are normalised to 0..1000 across the frame, so the
// overlay can map them onto any screen size / DPI.

export const DIVE_STATUSES = ["working", "needs_approval", "done", "stuck", "blocked"];
export const DIVE_ACTION_TYPES = [
  "move", "click", "double_click", "right_click", "drag",
  "type", "key", "scroll", "wait", "open_app",
];

export const MAX_COMMAND_CHARS = 2000;
export const MAX_FRAME_B64_CHARS = 4_500_000; // ~3.3 MB of JPEG/PNG, plenty for one frame
export const MAX_HISTORY_ITEMS = 20;
export const MAX_ACTIONS = 8;

/** Prince's recommended models (display names). Availability depends on the
 *  provider/plan the user has connected; these are a recommendation, not a
 *  verified catalog entry. */
export const RECOMMENDED_DIVE_MODELS = ["GPT-6.3 Astra", "Fable 5.2"];
export const MODEL_GUIDANCE =
  "Choose the best model — GPT-6.3 Astra and Fable 5.2 work best. If something goes wrong while working, it is usually the model, try the other one.";

const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const str = (v, max) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** Best-guess provider for a model name when the desktop does not send one. */
export function inferDiveProvider(model) {
  const m = String(model || "").toLowerCase();
  if (/fable|claude|anthropic/.test(m)) return "anthropic";
  if (/gemini|google/.test(m)) return "gemini";
  if (/grok/.test(m)) return "grok";
  if (/gpt|astra|openai|o\d/.test(m)) return "openai";
  return "";
}

function normaliseFrame(frame) {
  let data = "";
  let mediaType = "image/jpeg";
  if (typeof frame === "string") data = frame.trim();
  else if (frame && typeof frame === "object") {
    data = typeof frame.data === "string" ? frame.data.trim() : "";
    if (typeof frame.mediaType === "string" && /^image\/(jpeg|png|webp)$/.test(frame.mediaType)) mediaType = frame.mediaType;
    else if (typeof frame.media_type === "string" && /^image\/(jpeg|png|webp)$/.test(frame.media_type)) mediaType = frame.media_type;
  }
  const dataUrl = data.match(/^data:(image\/(?:jpeg|png|webp));base64,(.+)$/s);
  if (dataUrl) { mediaType = dataUrl[1]; data = dataUrl[2].trim(); }
  data = data.replace(/\s+/g, "");
  return { data, mediaType };
}

function normaliseHistory(history) {
  if (!Array.isArray(history)) return [];
  const out = [];
  for (const item of history.slice(-MAX_HISTORY_ITEMS)) {
    if (typeof item === "string") { const t = str(item, 500); if (t) out.push(t); continue; }
    if (!item || typeof item !== "object") continue;
    const label = str(item.annotation || item.summary || item.content || item.text, 500);
    const acts = Array.isArray(item.actions)
      ? item.actions.map((a) => (a && typeof a === "object" ? str(a.type, 24) : "")).filter(Boolean).join(", ")
      : "";
    const status = str(item.status, 24);
    const line = [label, acts && `actions: ${acts}`, status && `status: ${status}`].filter(Boolean).join(" · ");
    if (line) out.push(line.slice(0, 600));
  }
  return out;
}

/**
 * Validate one step request body. Returns { ok:true, value } or
 * { ok:false, status, error, code } — never throws on bad input.
 */
export function validateDiveStep(body) {
  const b = body && typeof body === "object" ? body : {};
  const command = str(b.command, MAX_COMMAND_CHARS);
  if (!command) return { ok: false, status: 400, code: "NO_COMMAND", error: "Tell Venus Dive what to do: `command` is required." };

  const frame = normaliseFrame(b.frame);
  if (!frame.data) return { ok: false, status: 400, code: "NO_FRAME", error: "A screenshot `frame` (base64 JPEG) is required for each step." };
  if (frame.data.length > MAX_FRAME_B64_CHARS) return { ok: false, status: 413, code: "FRAME_TOO_LARGE", error: "Screenshot frame is too large. Send a smaller JPEG (max ~3 MB)." };
  if (!/^[A-Za-z0-9+/=]+$/.test(frame.data)) return { ok: false, status: 400, code: "BAD_FRAME", error: "`frame` must be base64 image data." };

  const model = str(b.model, 120) || RECOMMENDED_DIVE_MODELS[0];
  const provider = str(b.provider, 40).toLowerCase() || inferDiveProvider(model);
  const apiKey = typeof b.apiKey === "string" ? b.apiKey.trim() : "";
  const screen = b.screen && typeof b.screen === "object"
    ? { width: clamp(Math.round(num(b.screen.width) || 0), 0, 16384), height: clamp(Math.round(num(b.screen.height) || 0), 0, 16384) }
    : null;

  return {
    ok: true,
    value: {
      command,
      frame: frame.data,
      mediaType: frame.mediaType,
      model,
      provider,
      apiKey,
      history: normaliseHistory(b.history),
      screen: screen && screen.width && screen.height ? screen : null,
      step: clamp(Math.round(num(b.step) || 0), 0, 10000),
      // Live stream: continuous capture, latest frame only. Meta is advisory;
      // the frame itself is still used once and dropped, never stored.
      stream: b.stream && typeof b.stream === "object"
        ? { live: Boolean(b.stream.live), frameSeq: clamp(Math.round(num(b.stream.frameSeq) || 0), 0, 1_000_000_000) }
        : null,
      redirect: str(b.redirect, 500) || null,
      // In-chat dive (same agent, same chat context) vs standalone overlay:
      // metered against different buckets on Free, one combined bucket on paid.
      bucket: b.bucket === "in-chat" ? "in-chat" : "standalone",
      sessionId: str(b.sessionId, 80) || "default",
      context: str(b.context, 3000) || null,
      agentName: str(b.agentName, 80) || null,
      // Screen element map (accessibility tree / OCR hook): named elements with
      // 0..1000 coordinates so the model can aim without a vision call per check.
      elements: Array.isArray(b.elements) ? b.elements.slice(0, 60).map((e) => ({
        label: str(e && (e.label || e.name || e.text), 120),
        role: str(e && e.role, 40),
        x: Math.round(num(e && e.x) ?? -1), y: Math.round(num(e && e.y) ?? -1),
      })).filter((e) => e.label && e.x >= 0 && e.x <= 1000 && e.y >= 0 && e.y <= 1000) : [],
      // Changed-region crop the frame was taken from (0..1000), when localised.
      crop: b.crop && typeof b.crop === "object"
        ? { x: clamp(Math.round(num(b.crop.x) || 0), 0, 1000), y: clamp(Math.round(num(b.crop.y) || 0), 0, 1000),
            w: clamp(Math.round(num(b.crop.w) || 0), 0, 1000), h: clamp(Math.round(num(b.crop.h) || 0), 0, 1000) }
        : null,
      platform: ["windows", "mac"].includes(str(b.platform, 20).toLowerCase())
        ? str(b.platform, 20).toLowerCase()
        : "desktop",
      provisional: Boolean(b.provisional),
    },
  };
}

/** System + user text for the vision model. Strict JSON out, one step only. */
export function buildDivePrompt({ command, history = [], screen = null, step = 0, redirect = null, platform = "desktop", provisional = false, context = null, agentName = null, elements = [], crop = null }) {
  const system = [
    "You are Venus Dive, an agent that operates the user's own Windows or Mac computer while watching a LIVE stream of their screen; each message carries the newest frame.",
    "Reply with ONLY one JSON object, no markdown, no prose outside it:",
    '{"status":"working|needs_approval|done|stuck|blocked","annotation":"short line shown in the overlay pill","actions":[ ... ]}',
    "Each action is one of:",
    '{"type":"move","x":0,"y":0,"label":"what is there"}',
    '{"type":"click","x":0,"y":0,"label":"the button or item"} (also double_click / right_click)',
    '{"type":"drag","x":0,"y":0,"x2":0,"y2":0,"label":"what you drag"}',
    '{"type":"type","text":"text to type","label":"the field"}',
    '{"type":"key","key":"Enter|Tab|Escape|ctrl+l|cmd+s|...","label":"why"}',
    '{"type":"scroll","x":0,"y":0,"dy":-600,"label":"what you scroll"} (dy negative = up)',
    '{"type":"wait","ms":800,"label":"what you wait for"}',
    '{"type":"open_app","name":"Chrome","label":"why"} (app name or https URL)',
    "Coordinates are integers 0..1000 across the screenshot (x: 0 left, 1000 right; y: 0 top, 1000 bottom).",
    "Give at most 4 actions: batch the predictable ones together (click field + type + Enter in ONE reply) instead of one action per screenshot; stop the batch before anything you must verify first.",
    "ACCURACY: aim at the centre of the exact element you can see; never repeat a click that history shows already happened; numbers/names in the annotation must match the screenshot text exactly (531M stays 531M).",
    "The annotation is one short, human sentence for the overlay (what you are doing now), max 90 characters.",
    "SAFETY: never click Send, Delete, Pay, Buy, Checkout, Transfer or Submit, and never type a password, OTP or card number.",
    "FORM FIELDS: read the field label in the screenshot before typing. A field that asks for a USERNAME takes only a username (no @, never an email address); an email field takes only an email; a combined 'phone, email, or username' field accepts any. If the site shows a validation error, read it and change the value or stop as blocked - never submit the same value again, and never loop on a login screen. Never write a password, OTP or key in the annotation, and never repeat one the user said.",
    "When the next step is one of those, use status \"needs_approval\", describe exactly what will happen in the annotation, and put the single proposed action in actions. The user approves it in the overlay first.",
    "Use status \"done\" only when the screenshot proves the whole command is finished. Use \"stuck\" when you cannot proceed and say why in the annotation. Use \"blocked\" for sign-in walls, captchas or anything only the user can do.",
    "Do not claim anything happened that the screenshot does not show.",
  ].join("\n");
  const lines = [];
  if (agentName) lines.push(`You are ${agentName}, diving in from the chat with the same task and memory.`);
  if (context) lines.push(`Chat context:\n${context}`);
  lines.push(`Command: ${command}`);
  if (crop && crop.w > 0 && crop.h > 0 && (crop.w < 1000 || crop.h < 1000)) {
    lines.push(`This frame is a crop of the changed region (x ${crop.x}, y ${crop.y}, w ${crop.w}, h ${crop.h} in 0..1000 screen space). Give coordinates in full-screen 0..1000 space.`);
  }
  if (Array.isArray(elements) && elements.length) {
    lines.push("Screen elements (accessibility/text map — aim clicks at these coordinates):",
      ...elements.slice(0, 40).map((e) => `- "${e.label}"${e.role ? ` (${e.role})` : ""} at ${e.x},${e.y}`));
  }
  if (redirect) lines.push(`The user just spoke mid-task and redirected you: "${redirect}". Follow this newest instruction first; abandon the old plan where it conflicts.`);
  if (provisional) lines.push("This command is still being spoken (streaming). Do only safe preparation: open the named app/site or start a search. Never send, delete, pay, submit, or type into an unknown field until the final command arrives.");
  if (screen) lines.push(`Screen: ${screen.width}x${screen.height}. Coordinates stay 0..1000.`);
  if (step) lines.push(`This is step ${step}.`);
  if (history.length) lines.push("Already done (previous steps):", ...history.map((h, i) => `${i + 1}. ${h}`));
  lines.push("Look at the screenshot and give the next step as JSON only.");
  return { system, user: lines.join("\n") };
}

const KEY_ALLOWLIST = new Set([
  "enter", "tab", "escape", "backspace", "delete", "space",
  "up", "down", "left", "right", "home", "end", "pageup", "pagedown",
  "ctrl+a", "ctrl+c", "ctrl+v", "ctrl+x", "ctrl+z", "ctrl+s", "ctrl+f", "ctrl+l", "ctrl+t", "ctrl+w",
  "cmd+a", "cmd+c", "cmd+v", "cmd+x", "cmd+z", "cmd+s", "cmd+f", "cmd+l", "cmd+t", "cmd+w",
  "alt+tab", "shift+tab",
]);
const normaliseKey = (k) => String(k || "").trim().toLowerCase().replace(/\s+/g, "").replace("return", "enter").replace("esc", "escape").replace("command+", "cmd+").replace("control+", "ctrl+");

function normaliseAction(a) {
  if (!a || typeof a !== "object") return null;
  const type = str(a.type, 24).toLowerCase();
  if (!DIVE_ACTION_TYPES.includes(type)) return null;
  const label = str(a.label || a.reason || a.target, 160);
  // Out-of-range coordinates are invalid, not clamped: clamping (1400,-5) to (1000,0)
  // would click the window's close corner.
  const coord = (v) => { const n = num(v); return n === null || n < 0 || n > 1000 ? null : Math.round(n); };
  if (type === "type") {
    const text = typeof a.text === "string" ? a.text.slice(0, 2000) : "";
    if (!text) return null;
    return { type, text, ...(label ? { label } : {}) };
  }
  if (type === "key") {
    const key = normaliseKey(a.key);
    if (!KEY_ALLOWLIST.has(key)) return null;
    return { type, key, ...(label ? { label } : {}) };
  }
  if (type === "wait") {
    return { type, ms: Math.round(clamp(num(a.ms) ?? 800, 0, 5000)), ...(label ? { label } : {}) };
  }
  if (type === "open_app") {
    const name = str(a.name || a.app || a.url, 200);
    if (!name || /[;|&$`\\]/.test(name)) return null;
    return { type, name, ...(label ? { label } : {}) };
  }
  const x = coord(a.x); const y = coord(a.y);
  if (x === null || y === null) return null;
  if (type === "scroll") {
    return { type, x, y, dy: Math.round(clamp(num(a.dy) ?? 600, -2000, 2000)), ...(label ? { label } : {}) };
  }
  if (type === "drag") {
    const x2 = coord(a.x2); const y2 = coord(a.y2);
    if (x2 === null || y2 === null) return null;
    return { type, x, y, x2, y2, ...(label ? { label } : {}) };
  }
  return { type, x, y, ...(label ? { label } : {}) };
}

/** Parse the model's reply (raw or fenced JSON) into a clamped step result. */
export function parseDiveReply(text) {
  const raw = typeof text === "string" ? text : "";
  let json = null;
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidates = [fenced?.[1], raw, raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1)].filter(Boolean);
  for (const c of candidates) {
    try { const v = JSON.parse(c); if (v && typeof v === "object") { json = v; break; } } catch { /* try next */ }
  }
  if (!json) {
    return { status: "stuck", annotation: "The model did not answer in a usable way. Try the other model.", actions: [], parseError: true };
  }
  const rawStatus = str(json.status, 24).toLowerCase();
  if (!DIVE_STATUSES.includes(rawStatus)) {
    return { status: "stuck", annotation: "The model did not answer in a usable way. Try the other model.", actions: [], parseError: true };
  }
  const status = rawStatus;
  let annotation = str(json.annotation || json.message || json.note, 240) || (status === "done" ? "Done." : "Working on it…");
  const rawActions = Array.isArray(json.actions) ? json.actions : [];
  const actions = rawActions.map(normaliseAction);
  // Never execute a partial batch: dropping one invalid action (e.g. the type step)
  // and running the rest (e.g. Enter) can submit the wrong thing.
  if (rawActions.length > MAX_ACTIONS || actions.some((a) => !a)) {
    return { status: "stuck", annotation: "The model sent a step Venus Dive could not use safely. Try the other model.", actions: [], parseError: true };
  }
  // The annotation is shown in the overlay: never echo typed text (it may be a secret) there.
  for (const a of actions) if (a.type === "type" && a.text.length >= 4 && annotation.includes(a.text)) annotation = annotation.split(a.text).join("•••");
  if (status === "working" && actions.length === 0) {
    return { status: "stuck", annotation: annotation || "No next action came back. Try the other model.", actions: [], parseError: true };
  }
  return { status, annotation, actions };
}

// --- server-side safety gate -------------------------------------------------
// Even if the model ignores the prompt, a step that would send, delete, pay
// or enter credentials never leaves the server as an executable action.
const RISKY = /\b(send|delete|remove|pay|payment|buy|purchase|checkout|transfer|wire|submit|confirm|approve|unsubscribe|deactivate|close account|discard|erase|destroy|publish|post)\b/i;
const CREDENTIAL = /\b(password|passcode|otp|one[- ]time code|2fa|verification code|card number|cvv|pin)\b/i;

export function applyDiveSafetyGate(result, { provisional = false } = {}) {
  const actions = Array.isArray(result?.actions) ? result.actions : [];
  const describe = (a) => [a.label, a.type === "type" ? a.text : "", a.key, a.type === "open_app" ? a.name : ""].filter(Boolean).join(" ");

  // field mismatch gate: an email address typed into a field labelled username is refused
  // here in code (the X "Confirm your account" loop), whatever the model decided
  const mismatch = actions.find((a) => a.type === "type" && /\buser ?name\b/i.test(a.label || "") && !/or\b.*\b(email|phone)/i.test(a.label || "") && String(a.text || "").includes("@"));
  if (mismatch) {
    return {
      status: "blocked",
      annotation: "That field asks for a username, not an email. Please give the username (without @) and I will continue.",
      actions: [],
      requiresApproval: false,
      blockedReason: "field_mismatch_username_email",
    };
  }

  const credential = actions.find((a) => CREDENTIAL.test([a.label, a.key, a.type === "open_app" ? a.name : ""].filter(Boolean).join(" ")));
  if (credential) {
    return {
      status: "blocked",
      annotation: "This step needs a password or code — only you can enter that. Venus Dive is paused here.",
      actions: [],
      requiresApproval: false,
      blockedReason: "credential_entry",
    };
  }

  // Typing a newline presses Enter in chat/message boxes: that is a send, whatever the label says.
  const risky = actions.filter((a) => (a.type === "type" ? RISKY.test(a.label || "") || /[\r\n]/.test(a.text || "") : RISKY.test(describe(a))));

  if (provisional) {
    // Still being spoken: no approval card and no terminal claim may surface yet, and only
    // reversible preparation may run. A needs_approval / done reply is held, not acted on.
    const safe = result.status === "working"
      ? actions.filter((a) => ["open_app", "scroll", "wait", "move"].includes(a.type) && !risky.includes(a))
      : [];
    return { status: "working", annotation: "Listening — preparing…", actions: safe, requiresApproval: false, provisional: true };
  }

  // Terminal replies execute nothing: actions riding along with done/stuck/blocked are dropped.
  if (result.status === "done" || result.status === "stuck" || result.status === "blocked") {
    return { status: result.status, annotation: result.annotation, actions: [], requiresApproval: false, ...(result.parseError ? { parseError: true } : {}) };
  }

  if (risky.length && result.status === "working") {
    return {
      status: "needs_approval",
      annotation: result.annotation || "This step needs your approval before it happens.",
      // nothing executable: the overlay shows the approval card, and only after the user
      // approves may it run `approval.proposed` locally. The whole batch is proposed, in
      // order: approving only the Send click would send whatever draft was already there.
      actions: [],
      requiresApproval: true,
      approval: { reason: "send_delete_or_pay", proposed: actions },
    };
  }

  if (result.status === "needs_approval") {
    return {
      status: "needs_approval",
      annotation: result.annotation,
      actions: [],
      requiresApproval: true,
      approval: { reason: "model_requested", proposed: actions },
    };
  }

  return { status: result.status, annotation: result.annotation, actions, requiresApproval: false };
}
