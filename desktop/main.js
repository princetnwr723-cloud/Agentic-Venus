"use strict";
// AgenticVenus desktop app. The window shows the real website, so plans, limits and payments work exactly as on the web
// (they are decided on the server). This process adds only: login, and the "hands" for a Linux computer on this PC.
const { app, BrowserWindow, Tray, Menu, ipcMain, shell, safeStorage, nativeImage, session, dialog, globalShortcut, desktopCapturer, screen, systemPreferences } = require("electron");
const path = require("path");
const fs = require("fs");
const cfg = require("./config.json");
const { pkce, redeem, signIn, Session } = require("./lib/auth");
const { Vm } = require("./lib/vm");
const { RelayClient } = require("./lib/relay-client");
const { inspect } = require("./lib/host");
const loopback = require("./lib/loopback");
const agents = require("./lib/cli-agents");
const diveCore = require("./lib/venus-dive");
const { createExecutor, validateOpenTarget } = require("./lib/dive-executor");

const APP_URL = String(process.env.VENUS_APP_URL || cfg.appUrl).replace(/\/+$/, "");
const API_KEY = process.env.VENUS_FIREBASE_API_KEY || cfg.firebaseApiKey;
const APP_ORIGIN = new URL(APP_URL).origin;
const SCHEME = "agenticvenus";
// The app opens straight into the chat, never the website landing page.
// Signed out it opens its own login; login is once (Firebase persistence in
// this window + the encrypted refresh token), then chat on every open.
const CHAT_URL = APP_URL + "/dashboard";
const LOGIN_URL = APP_URL + "/app-login";
let quitting = false;
const isApp = (u) => { try { return new URL(u).origin === APP_ORIGIN; } catch { return false; } };

if (!app.requestSingleInstanceLock()) app.quit();
if (process.defaultApp && process.argv[1]) app.setAsDefaultProtocolClient(SCHEME, process.execPath, [path.resolve(process.argv[1])]);
else app.setAsDefaultProtocolClient(SCHEME);

let win = null, panel = null, agentsWin = null, agentRun = null, tray = null, pending = null, loginToken = null, relay = null, vm = null, host = null, diveWin = null;
// Venus Dive run state. One run at a time; stopFlag + executor.stop() interrupt the loop between
// (and during) steps, and confirmResolve is how the overlay answers a safety-gate pause.
const dive = {
  running: false, stopFlag: false, executor: null, confirmResolve: null, shortcut: null, lastEsc: 0,
  // Live stream: abortCtrl cancels the in-flight step request on voice redirect/STOP;
  // redirectText is the newest spoken instruction; generation invalidates stale replies.
  abortCtrl: null, redirectText: null, generation: 0,
  // Streaming prep: safe opens done from interim speech while the person is still talking.
  // prepKeys dedupes per utterance; prepHistory is handed to runDive so the model does not
  // repeat what already opened. Cleared on STOP/close, consumed by the final command, and
  // expires after 30s so an abandoned half-sentence never attaches to a later command.
  prepHistory: [], prepKeys: new Set(), prepExecutor: null, prepChain: null, prepGeneration: 0,
  // In-chat dive context (same agent/task/memory from the chat) + metering session.
  inChat: null, sessionId: null, startedAt: 0,
};
const PREP_TTL_MS = 30000;
const dir = () => app.getPath("userData");
const file = (n) => path.join(dir(), n);

// ---- small saved state (device id) and the encrypted refresh token ----
const state = {
  get() { try { return JSON.parse(fs.readFileSync(file("state.json"), "utf8")); } catch { return {}; } },
  set(p) { fs.writeFileSync(file("state.json"), JSON.stringify({ ...this.get(), ...p })); },
};
const sess = new Session(API_KEY, (token) => {
  try {
    if (!token) return fs.rmSync(file("session.bin"), { force: true });
    if (safeStorage.isEncryptionAvailable()) fs.writeFileSync(file("session.bin"), safeStorage.encryptString(token), { mode: 0o600 });
  } catch { /* the user simply signs in again next time */ }
});
function restoreSession() {
  try { if (safeStorage.isEncryptionAvailable()) sess.restore(safeStorage.decryptString(fs.readFileSync(file("session.bin")))); } catch { /* none */ }
}

const snapshot = () => ({ signedIn: sess.signedIn, setUp: Boolean(vm && vm.isSetUp), vm: { state: vm ? vm.state : "stopped", detail: vm ? vm.detail : "" }, host: host || { problems: [], missing: [], ready: false } });
const push = () => { if (panel && !panel.isDestroyed()) panel.webContents.send("panel:state", snapshot()); if (tray) tray.setToolTip("AgenticVenus · " + (vm ? vm.state : "stopped")); };

// ---- windows ----
function savedBounds() {
  const b = state.get().bounds;
  if (b && [b.x, b.y, b.width, b.height].every((n) => Number.isFinite(n)) && b.width >= 800 && b.height >= 560) return b;
  return { width: 1280, height: 860 };
}
function openMain(url) {
  if (win && !win.isDestroyed()) {
    // Already open (maybe hidden in the tray): show the chat exactly as it
    // was left. No reload, no loader again — instant, like a real app.
    if (url && win.webContents.getURL() !== url) void win.loadURL(url);
    if (win.isMinimized()) win.restore();
    win.show(); win.focus();
    return;
  }
  win = new BrowserWindow({
    ...savedBounds(), minWidth: 800, minHeight: 560, title: "AgenticVenus", backgroundColor: "#0e0e0e",
    // Claude-like shell (Prince target): no white flash, no menu bar. The
    // small orange buddy (local loader page) paints instantly, first only,
    // while the chat loads behind it — nobody can tell web is inside.
    show: false, autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: true },
  });
  const target = url || CHAT_URL;
  let shown = false, retries = 0;
  win.once("ready-to-show", () => { shown = true; win.show(); win.focus(); });
  // Local loader first (instant), then the chat replaces it when it commits.
  void win.loadFile(path.join(__dirname, "renderer", "loader.html"))
    .catch(() => {})
    .then(() => { if (win && !win.isDestroyed()) return win.loadURL(target); })
    .catch(() => {});
  // Offline / server hiccup: stay on the buddy and retry quietly a few times
  // instead of showing a browser error page.
  win.webContents.on("did-fail-load", (_e, code, _desc, failedUrl, isMainFrame) => {
    if (!isMainFrame || code === -3 || !failedUrl.startsWith(APP_ORIGIN)) return;
    if (retries++ < 5) setTimeout(() => { if (win && !win.isDestroyed()) void win.loadURL(target).catch(() => {}); }, 4000);
  });
  // Only the AgenticVenus website may load here. Everything else (Google, links) opens in the real browser.
  win.webContents.setWindowOpenHandler(({ url: u }) => { if (/^https:\/\//i.test(u) && !isApp(u)) void shell.openExternal(u); else if (isApp(u)) return { action: "allow" }; return { action: "deny" }; });
  win.webContents.on("will-navigate", (e, u) => { if (!isApp(u) && !u.startsWith("file://")) { e.preventDefault(); if (/^https:\/\//i.test(u)) void shell.openExternal(u); } });
  // The window is the app, not a browser tab: fixed title, no reload /
  // devtools / view-source shortcuts, and a small native right-click menu
  // (cut/copy/paste only) instead of the web page menu.
  win.on("page-title-updated", (e) => e.preventDefault());
  win.webContents.on("before-input-event", (e, input) => {
    if (input.type !== "keyDown") return;
    const mod = input.control || input.meta;
    const key = String(input.key || "").toLowerCase();
    if (key === "f5" || key === "f12" || (mod && key === "r") || (mod && input.shift && ["i", "j", "c"].includes(key)) || (mod && key === "u")) e.preventDefault();
  });
  win.webContents.on("context-menu", (_e, params) => {
    const items = [];
    if (params.isEditable) items.push({ role: "cut" }, { role: "copy" }, { role: "paste" }, { type: "separator" }, { role: "selectAll" });
    else if (params.selectionText) items.push({ role: "copy" }, { role: "selectAll" });
    if (items.length) Menu.buildFromTemplate(items).popup({ window: win });
  });
  // Close hides to the tray (the computer keeps working); reopening is the
  // same chat instantly. Quit lives in the tray menu.
  win.on("close", (e) => { if (!quitting) { e.preventDefault(); win.hide(); } });
  let saveTimer = null;
  const saveBounds = () => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => { try { if (win && !win.isDestroyed() && !win.isMaximized() && !win.isMinimized()) state.set({ bounds: win.getBounds() }); } catch { /* ignore */ } }, 400);
  };
  win.on("resize", saveBounds);
  win.on("move", saveBounds);
  void shown;
}
function openPanel() {
  if (panel && !panel.isDestroyed()) return panel.show();
  panel = new BrowserWindow({
    width: 520, height: 520, title: "Your AgenticVenus computer", autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, "renderer", "panel-preload.js"), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  void panel.loadFile(path.join(__dirname, "renderer", "panel.html"));
}

// The window for the person's own coding agents (their installed Claude Code / Codex / OpenCode). It is a local page, never the website:
// nothing a website or a model says can start a tool on this PC, only a click in this window can.
function openAgents() {
  if (agentsWin && !agentsWin.isDestroyed()) { agentsWin.show(); return agentsWin.focus(); }
  agentsWin = new BrowserWindow({
    width: 880, height: 820, title: "Coding agents on this PC", autoHideMenuBar: true, backgroundColor: "#0f1115",
    webPreferences: { preload: path.join(__dirname, "renderer", "agents-preload.js"), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  agentsWin.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  agentsWin.webContents.on("will-navigate", (e) => e.preventDefault());
  agentsWin.on("closed", () => { if (agentRun) agentRun.cancel(); agents.cancelSignIn(); agentRun = null; agentsWin = null; });
  void agentsWin.loadFile(path.join(__dirname, "renderer", "agents.html"));
}

// ---- Venus Dive: overlay pill at the top-centre that sees the screen and works on it ----
// Clicking Venus Dive (sidebar via preload startDive, tray, or the global shortcut) minimises the
// AgenticVenus window and drops the logo pill at the top-centre. The loop: capture -> frame-diff
// (unchanged frames are skipped, never re-sent) -> POST /api/venus-dive/step -> validated actions
// -> safety gate (send/delete/pay/submit pause for the person's OK) -> real clicks/keys.
// Esc twice or the big STOP interrupts at any point. Every failure lands in the overlay as a
// plain message; this loop must never crash the app.
const sendDive = (ev) => { if (diveWin && !diveWin.isDestroyed()) diveWin.webContents.send("dive:event", ev); };
const diveSleep = (ms) => new Promise((r) => setTimeout(r, ms));

function divePermissionNote() {
  if (process.platform !== "darwin") return null;
  try {
    if (systemPreferences.getMediaAccessStatus("screen") !== "granted") return "Venus Dive cannot see the screen yet. Allow Screen Recording for AgenticVenus in System Settings > Privacy & Security, then reopen the app.";
    if (!systemPreferences.isTrustedAccessibilityClient(false)) return "Venus Dive cannot click or type yet. Allow Accessibility for AgenticVenus in System Settings > Privacy & Security.";
  } catch { /* older macOS: the executor error will explain instead */ }
  return null;
}

function openDive(ctx) {
  if (ctx && ctx.bucket === "in-chat") {
    dive.inChat = {
      chatId: String(ctx.chatId || "").slice(0, 120),
      agentName: String(ctx.agentName || "").slice(0, 80),
      context: String(ctx.context || "").slice(0, 3000),
      command: String(ctx.command || "").slice(0, 2000),
    };
  }
  if (win && !win.isDestroyed() && win.isVisible()) win.minimize(); // chat minimises, pill takes the screen
  if (diveWin && !diveWin.isDestroyed()) {
    diveWin.show(); diveWin.focus();
    if (dive.inChat) sendDive({ type: "in-chat", ...dive.inChat });
    return { ok: true, shortcut: dive.shortcut };
  }
  const wa = screen.getPrimaryDisplay().workArea;
  const width = Math.min(700, wa.width - 24);
  diveWin = new BrowserWindow({
    width, height: 460, x: Math.round(wa.x + (wa.width - width) / 2), y: wa.y + 10,
    frame: false, transparent: true, alwaysOnTop: true, resizable: false, skipTaskbar: true,
    hasShadow: false, title: "Venus Dive",
    webPreferences: { preload: path.join(__dirname, "renderer", "dive-preload.js"), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  diveWin.setAlwaysOnTop(true, "screen-saver");
  diveWin.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  diveWin.webContents.on("will-navigate", (e) => e.preventDefault());
  // Esc twice = full stop (works even while a confirm card is up).
  diveWin.webContents.on("before-input-event", (_e, input) => {
    if (input.type === "keyDown" && input.key === "Escape") {
      const now = Date.now();
      if (now - dive.lastEsc < 600) stopDive();
      dive.lastEsc = now;
    }
  });
  diveWin.on("closed", () => { stopDive(); diveWin = null; });
  diveWin.webContents.once("did-finish-load", () => {
    if (dive.inChat) sendDive({ type: "in-chat", ...dive.inChat });
  });
  void diveWin.loadFile(path.join(__dirname, "renderer", "dive.html"));
  return { ok: true, shortcut: dive.shortcut };
}

function clearPrep() {
  dive.prepHistory = [];
  dive.prepKeys = new Set();
  dive.prepGeneration += 1; // queued prep from before the stop must not run after it
  if (dive.prepExecutor) { dive.prepExecutor.stop(); dive.prepExecutor = null; }
}
// In-chat dive ended: post the short summary back into the chat and restore it.
function diveSummaryToChat(outcome, detail) {
  if (!dive.inChat) return;
  const mins = dive.startedAt ? Math.max(1, Math.round((Date.now() - dive.startedAt) / 60000)) : 0;
  const text = outcome === "done"
    ? `Venus Dive finished${mins ? ` (${mins} dive minute${mins === 1 ? "" : "s"} used)` : ""}. ${detail || "Done."}`
    : `Venus Dive stopped${mins ? ` (${mins} dive minute${mins === 1 ? "" : "s"} used)` : ""}. ${detail || "Nothing else was changed."} Tell me here if you want me to continue.`;
  if (win && !win.isDestroyed()) {
    win.webContents.send("venus:diveSummary", { chatId: dive.inChat.chatId, text });
    win.show(); win.focus();
  }
  dive.inChat = null;
}

async function endDiveSessionServer() {
  if (!dive.sessionId) return;
  const sessionId = dive.sessionId;
  dive.sessionId = null;
  try {
    const token = await sess.idToken();
    await fetch(APP_URL + "/api/venus-dive/end", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
      body: JSON.stringify({ sessionId }),
    });
  } catch { /* server session expires on its own */ }
}

function stopDive() {
  dive.stopFlag = true;
  dive.generation += 1;
  clearPrep();
  if (dive.abortCtrl) { try { dive.abortCtrl.abort(); } catch { /* already done */ } dive.abortCtrl = null; }
  if (dive.executor) dive.executor.stop();
  if (dive.confirmResolve) { dive.confirmResolve(false); dive.confirmResolve = null; }
  if (dive.running) sendDive({ type: "stopped" });
}
// Live mic redirect: the person spoke mid-task. Cancel the in-flight step request and the
// current action batch, remember the new instruction, and let the loop re-look immediately
// with a forced fresh frame. The dive itself keeps running.
function redirectDive(text) {
  const clean = String(text || "").trim().slice(0, 500);
  if (!clean || !dive.running) return { ok: false };
  dive.redirectText = clean;
  dive.generation += 1;
  if (dive.abortCtrl) { try { dive.abortCtrl.abort(); } catch { /* already done */ } }
  if (dive.executor) dive.executor.interrupt();
  if (dive.confirmResolve) { dive.confirmResolve(false); dive.confirmResolve = null; }
  sendDive({ type: "status", text: "Got it — " + clean, state: "listening" });
  return { ok: true };
}
// Streaming prep from interim speech (overlay only — enforced at the IPC handler). Only the
// deterministic safe opens from diveCore.streamingPrep run here: a known app, a known site, an
// explicit https address, or a web-search URL. No send/delete/pay/submit/typing/password step
// can prep. Sign-in is NOT required: opening an app/site is local and reversible, uses no
// server or credits, and the overlay being open is the person's explicit action; the dive
// itself still requires sign-in. Prep never runs while a dive is working (it would race the
// action batch on screen) — a mid-task redirect still goes through the final utterance.
function prepDive(text) {
  const generation = dive.prepGeneration; // captured at enqueue: queued prep from before STOP/final must not run after it
  const run = async () => {
    if (generation !== dive.prepGeneration) return { ok: true, prep: null, skipped: "stopped" };
    if (dive.running) return { ok: true, prep: null, skipped: "running" };
    if (dive.prepHistory.length && Date.now() - dive.prepHistory[dive.prepHistory.length - 1].at > PREP_TTL_MS) clearPrep();
    const prep = diveCore.streamingPrep(String(text || "").slice(0, 500), dive.prepKeys);
    if (!prep) return { ok: true, prep: null };
    if (diveCore.safetyGate([prep.action], "").needsConfirm) return { ok: true, prep: null };
    dive.prepKeys.add(prep.key); // record first: a repeated interim must never open it twice
    const display = screen.getPrimaryDisplay();
    const sf = process.platform === "win32" ? display.scaleFactor || 1 : 1;
    const bounds = { x: Math.round(display.bounds.x * sf), y: Math.round(display.bounds.y * sf), width: Math.round(display.bounds.width * sf), height: Math.round(display.bounds.height * sf) };
    dive.prepExecutor = createExecutor({ platform: process.platform, bounds, shell });
    const startedAt = Date.now();
    const r = await dive.prepExecutor.execute(prep.action);
    const latencyMs = Date.now() - startedAt;
    if (generation !== dive.prepGeneration) return { ok: true, prep: null, skipped: "stopped" };
    if (!r.ok) {
      // Keep the dedupe key (no retry spam on every interim word) but do not tell the model
      // it opened — it did not.
      sendDive({ type: "prep", ok: false, label: prep.label, latencyMs, text: "Could not start " + prep.label + " yet — Venus Dive will try again with your full command." });
      return { ok: false, prep: null, error: r.error || "Prep failed." };
    }
    const entry = { key: prep.key, kind: prep.kind, label: prep.label, actionName: prep.action.name, at: Date.now(), latencyMs };
    dive.prepHistory.push(entry);
    sendDive({ type: "prep", ok: true, label: prep.label, latencyMs, text: prep.status });
    return { ok: true, prep: { key: prep.key, kind: prep.kind, label: prep.label, status: prep.status, latencyMs } };
  };
  // Serialise: interim updates can arrive while an open is still spawning.
  dive.prepChain = (dive.prepChain || Promise.resolve()).then(run, run).catch(() => ({ ok: false, prep: null }));
  return dive.prepChain;
}
// Hand pending prep to the final command (fresh entries only), then start a clean ledger.
function takePrepHistory() {
  const fresh = dive.prepHistory.filter((e) => Date.now() - e.at <= PREP_TTL_MS);
  dive.prepHistory = [];
  dive.prepKeys = new Set();
  dive.prepGeneration += 1; // interim prep still queued belongs to the finished utterance
  return fresh;
}
function closeDive() {
  stopDive();
  if (diveWin && !diveWin.isDestroyed()) diveWin.close();
}

function askDiveConfirm(reasons) {
  if (dive.confirmResolve) { const old = dive.confirmResolve; dive.confirmResolve = null; old(false); }
  sendDive({ type: "confirm", reasons });
  return new Promise((resolve) => {
    const timer = setTimeout(() => { dive.confirmResolve = null; resolve(false); }, 90000);
    dive.confirmResolve = (approved) => { clearTimeout(timer); resolve(Boolean(approved)); };
  });
}

// Screen element map hook: accessibility tree where the OS offers one
// (macOS AX via System Events, Windows UI Automation), best-effort with a
// hard timeout and a 3s cache. Failure = empty map; the vision frame still
// drives the dive. Coordinates are normalised to 0..1000. Untested on real
// Windows/Mac hardware in this build — see the release notes.
const { execFile } = require("child_process");
let elementCache = { at: 0, elements: [] };
function collectElementMap(display) {
  if (Date.now() - elementCache.at < 3000) return Promise.resolve(elementCache.elements);
  const finish = (elements) => {
    elementCache = { at: Date.now(), elements: diveCore.normaliseElements(elements) };
    return elementCache.elements;
  };
  const parse = (out) => {
    const els = [];
    for (const line of String(out || "").split("\n")) {
      const parts = line.split("\t");
      if (parts.length < 3) continue;
      const x = Number(parts[1]), y = Number(parts[2]);
      if (!parts[0] || !Number.isFinite(x) || !Number.isFinite(y)) continue;
      els.push({
        label: parts[0], role: parts[3] || "",
        x: Math.round(((x - display.bounds.x) / Math.max(1, display.bounds.width)) * 1000),
        y: Math.round(((y - display.bounds.y) / Math.max(1, display.bounds.height)) * 1000),
      });
    }
    return els;
  };
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(finish(elementCache.elements)), 900);
    const done = (err, stdout) => { clearTimeout(timer); resolve(finish(err ? [] : parse(stdout))); };
    try {
      if (process.platform === "darwin") {
        const script = [
          'tell application "System Events"',
          'set p to first process whose frontmost is true',
          'set out to ""',
          'repeat with w in windows of p',
          'repeat with e in UI elements of w',
          'try',
          'set out to out & (name of e as text) & "\t" & (item 1 of position of e) & "\t" & (item 2 of position of e) & "\t" & (role of e as text) & "\n"',
          'end try',
          'end repeat',
          'end repeat',
          'return out',
          'end tell',
        ].join("\n");
        execFile("osascript", ["-e", script], { timeout: 850 }, done);
      } else if (process.platform === "win32") {
        const ps = [
          'Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes;',
          '$root = [System.Windows.Automation.AutomationElement]::RootElement;',
          '$cond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::IsControlElementProperty, $true);',
          'foreach ($e in $root.FindAll([System.Windows.Automation.TreeScope]::Children, $cond)) {',
          '  $r = $e.Current.BoundingRectangle;',
          '  if ($e.Current.Name) { "{0}`t{1}`t{2}`t{3}" -f $e.Current.Name, [int]($r.X + $r.Width/2), [int]($r.Y + $r.Height/2), $e.Current.ControlType.ProgrammaticName }',
          '}',
        ].join(" ");
        execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", ps], { timeout: 850, windowsHide: true }, done);
      } else {
        clearTimeout(timer);
        resolve(finish([]));
      }
    } catch { clearTimeout(timer); resolve(finish([])); }
  });
}

async function captureDiveFrame(profile, display) {
  const aspect = display.size.height / Math.max(1, display.size.width);
  let sources;
  try {
    sources = await desktopCapturer.getSources({
      types: ["screen"],
      thumbnailSize: { width: profile.frameWidth, height: Math.round(profile.frameWidth * aspect) },
    });
  } catch {
    // Older/weaker machines (early Windows 10, macOS 11) can refuse large
    // captures — retry once smaller instead of failing the dive.
    sources = await desktopCapturer.getSources({
      types: ["screen"],
      thumbnailSize: { width: 960, height: Math.round(960 * aspect) },
    });
  }
  const source = sources.find((s) => String(s.display_id) === String(display.id)) || sources[0];
  if (!source || source.thumbnail.isEmpty()) throw new Error("Venus Dive could not capture the screen. Check the Screen Recording permission (Mac) and try again.");
  const img = source.thumbnail;
  const size = img.getSize();
  const sample = img.resize({ width: profile.diffSampleWidth });
  const sampleSize = sample.getSize();
  return {
    jpegBase64: img.toJPEG(profile.jpegQuality).toString("base64"),
    width: size.width, height: size.height, img,
    sampleBitmap: sample.toBitmap(), sampleWidth: sampleSize.width, sampleHeight: sampleSize.height,
  };
}

const describeAction = (a) =>
  a.type === "click" ? "Clicking" + (a.label ? " “" + a.label + "”" : "") + "…"
  : a.type === "type" ? "Typing…"
  : a.type === "scroll" ? "Scrolling…"
  : a.type === "key" ? "Pressing " + a.key + "…"
  : a.type === "open_app" ? "Opening " + a.name + "…"
  : a.type === "wait" ? "Waiting for the screen…"
  : "Working…";

async function runDive({ command, model, speed, prepHistory }) {
  if (dive.running) return { ok: false, error: "Venus Dive is already working. Press STOP first." };
  let text = String(command || "").trim().slice(0, 2000);
  if (!text) return { ok: false, error: "Type or speak a command first." };
  if (!sess.signedIn) { sendDive({ type: "error", text: "Sign in to AgenticVenus first, then dive again." }); return { ok: false, error: "Sign in first." }; }
  const profile = diveCore.speedProfile(speed);
  const display = screen.getPrimaryDisplay();
  const sf = process.platform === "win32" ? display.scaleFactor || 1 : 1;
  const bounds = { x: Math.round(display.bounds.x * sf), y: Math.round(display.bounds.y * sf), width: Math.round(display.bounds.width * sf), height: Math.round(display.bounds.height * sf) };
  dive.running = true;
  dive.stopFlag = false;
  dive.sessionId = "dive-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8);
  dive.startedAt = Date.now();
  const bucket = dive.inChat ? "in-chat" : "standalone";
  dive.redirectText = null;
  dive.executor = createExecutor({ platform: process.platform, bounds, shell });
  const prep = Array.isArray(prepHistory) ? prepHistory.slice(-6) : [];
  // Seed history so the model knows what streaming prep already opened and continues from
  // there; if the finished command contradicts the prep, the command wins (redirect logic).
  const history = prep.map((e) => ({
    step: -1,
    actions: ["prep:already opened " + e.label + " while the user was speaking — do not repeat it; follow the final command if it asks for something else"],
  }));
  const pipeline = diveCore.createFramePipeline(profile);
  const telemetry = diveCore.createTelemetry();
  if (prep.length) telemetry.notePrep(prep[prep.length - 1].latencyMs);
  let latestFrame = null;      // newest captured frame (jpeg + sample), replaced continuously
  let newestFrame = null;      // newest capture even when unchanged (verification look)
  let prevSample = null;
  let captureAlive = true;
  let captureFailures = 0;
  let lastTelemetryAt = 0;

  // ---- LIVE VIDEO STREAM: capture runs on its own clock, never waits for the model ----
  // Frames flow into the pipeline; unchanged ones are skipped, changed ones replace any
  // pending frame (latest wins). The step loop below only ever sends the newest frame.
  const captureLoop = (async () => {
    const frameMs = Math.max(50, Math.round(1000 / profile.captureFps));
    while (captureAlive && !dive.stopFlag) {
      const started = Date.now();
      try {
        const frame = await captureDiveFrame(profile, display);
        captureFailures = 0;
        let ratio = null;
        let crop = null;
        if (prevSample) {
          const diff = diveCore.frameDiff(prevSample, frame.sampleBitmap, frame.sampleWidth, frame.sampleHeight, { threshold: profile.diffThreshold });
          ratio = diff.ratio;
          crop = diveCore.cropFromDiff(diff.box, frame.sampleWidth, frame.sampleHeight);
        }
        prevSample = frame.sampleBitmap;
        // Changed-region crop: send only the part that moved (full-screen
        // coordinates are restored by the prompt), never the whole screen
        // again for a small change.
        if (crop && frame.img) {
          try {
            const cx = Math.round((crop.x / 1000) * frame.width);
            const cy = Math.round((crop.y / 1000) * frame.height);
            const cw = Math.max(1, Math.round((crop.w / 1000) * frame.width));
            const ch = Math.max(1, Math.round((crop.h / 1000) * frame.height));
            frame.jpegBase64 = frame.img.crop({ x: cx, y: cy, width: cw, height: ch }).toJPEG(profile.jpegQuality).toString("base64");
            frame.crop = crop;
          } catch { frame.crop = null; }
        }
        const force = Boolean(dive.redirectText);
        if (!captureAlive || dive.stopFlag) break;
        const offered = pipeline.offer(started, ratio, force);
        newestFrame = { ...frame, seq: offered.seq, capturedAt: started, changedRatio: ratio };
        if (offered.accepted) latestFrame = newestFrame;
        telemetry.noteCapture(started);
        if (started - lastTelemetryAt > 700) {
          lastTelemetryAt = started;
          const t = telemetry.snapshot(started);
          sendDive({ type: "telemetry", live: true, fps: t.fps, latencyMs: t.latencyMs, prepMs: t.prepMs, model: diveCore.modelById(model).label, speed: profile.label });
        }
      } catch (err) {
        captureFailures += 1;
        if (captureFailures === 3) sendDive({ type: "status", text: "Screen capture is struggling — retrying smaller…", state: "watching" });
        if (captureFailures >= 12) {
          sendDive({ type: "error", text: (err && err.message) || "Venus Dive could not capture the screen.", permission: divePermissionNote() ? "screen" : null });
          dive.stopFlag = true;
          break;
        }
      }
      const wait = frameMs - (Date.now() - started);
      if (wait > 0) await diveSleep(wait);
    }
  })();

  const waitForFrame = async (forceFresh) => {
    // Prefer a changed frame, but an unchanged screen is also an answer (the click did
    // nothing): after a short settle, send the newest capture instead of waiting 12 s.
    const settleMs = profile.id === "fast" ? 350 : 700;
    const startedAt = Date.now();
    for (let i = 0; i < 600; i++) {
      if (dive.stopFlag) return null;
      const taken = pipeline.take(Date.now());
      if (taken && !taken.stale && latestFrame && latestFrame.seq === taken.seq) return { meta: taken, frame: latestFrame };
      if (taken && taken.stale) continue; // dropped; a fresher capture is already coming
      if ((forceFresh || Date.now() - startedAt > settleMs) && newestFrame) {
        return { meta: { seq: newestFrame.seq, capturedAt: newestFrame.capturedAt, changedRatio: newestFrame.changedRatio }, frame: newestFrame };
      }
      await diveSleep(20); // poll fast: a fresh frame should never wait on our sleep
    }
    return newestFrame ? { meta: { seq: newestFrame.seq, capturedAt: newestFrame.capturedAt, changedRatio: null }, frame: newestFrame } : null;
  };

  try {
    sendDive({ type: "status", text: "Live — watching your screen…", state: "watching" });
    for (let step = 0; step < profile.maxSteps; step++) {
      if (dive.stopFlag) { sendDive({ type: "stopped" }); return { ok: true }; }
      const redirect = dive.redirectText;
      if (redirect) {
        dive.redirectText = null;
        text = (text + " — update: " + redirect).slice(0, 2000);
        history.push({ step, actions: ["redirect:" + redirect.slice(0, 80)] });
        if (dive.executor) dive.executor.clearInterrupt();
      }
      const generation = dive.generation;
      const got = await waitForFrame(step === 0 || Boolean(redirect));
      if (!got || dive.stopFlag) { if (dive.stopFlag) sendDive({ type: "stopped" }); else sendDive({ type: "error", text: "Venus Dive could not capture the screen. Check the Screen Recording permission (Mac) and try again." }); return { ok: true }; }
      if (generation !== dive.generation) { step -= 1; continue; } // redirected while waiting: never act on the old plan
      sendDive({ type: "status", text: step === 0 ? "Looking at your screen…" : "Checking the result…", state: "working" });
      let reply = null;
      // Pipelined request with reconnect: network drops retry with backoff; a voice redirect
      // or STOP aborts instantly and the stale reply is discarded by generation check.
      for (let attempt = 0; attempt < 4 && !reply; attempt++) {
        try {
          const token = await sess.idToken();
          const ctrl = new AbortController();
          dive.abortCtrl = ctrl;
          const timer = setTimeout(() => ctrl.abort(), profile.stepTimeoutMs);
          const sentAt = Date.now();
          const r = await fetch(APP_URL + "/api/venus-dive/step", {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
            body: JSON.stringify(diveCore.buildStepRequest({
              command: text, model, speed: profile.id, step, history, redirect, prepHistory: prep,
              frame: { width: got.frame.width, height: got.frame.height, data: got.frame.jpegBase64 },
              display: { width: display.size.width, height: display.size.height, scaleFactor: display.scaleFactor },
              stream: { frameSeq: got.meta.seq, capturedAt: got.meta.capturedAt, changedRatio: got.meta.changedRatio },
              bucket, sessionId: dive.sessionId,
              context: dive.inChat ? dive.inChat.context : null,
              agentName: dive.inChat ? dive.inChat.agentName : null,
              elements: await collectElementMap(display).catch(() => []),
              crop: got.frame.crop || null,
            })),
            signal: ctrl.signal,
          }).finally(() => clearTimeout(timer));
          telemetry.noteLatency(Date.now() - sentAt);
          if (r.status === 404 || r.status === 501) throw new Error("Venus Dive's brain is not switched on yet on the server. The overlay, shortcut and controls are ready — try again once it is live.");
          const j = await r.json().catch(() => ({}));
          if (!r.ok) throw new Error(j.error || ("Venus Dive step failed (" + r.status + "). Try the other model."));
          reply = j;
          if (j.dive) sendDive({ type: "telemetry", minutesLeft: j.dive.minutesLeft, warn1Min: j.dive.warn1Min, sessionCapMinutes: j.dive.sessionCapMinutes });
        } catch (err) {
          if (dive.stopFlag) { sendDive({ type: "stopped" }); return { ok: true }; }
          if (generation !== dive.generation) break; // redirected: discard, loop re-looks fresh
          const networky = err && (err.name === "TypeError" || /fetch|network|ECONN|socket/i.test(err.message || ""));
          if (networky && attempt < 3) {
            sendDive({ type: "status", text: "Connection dropped — reconnecting…", state: "watching" });
            await diveSleep(600 * (attempt + 1));
            continue;
          }
          sendDive({ type: "error", text: err && err.name === "AbortError" ? "That step took too long. Try again, or try the other model." : (err.message || "Venus Dive could not reach the server.") });
          return { ok: true };
        } finally {
          if (dive.abortCtrl && dive.abortCtrl.signal.aborted) dive.abortCtrl = null;
        }
      }
      if (!reply) continue; // redirected mid-request: next loop uses the new instruction
      if (generation !== dive.generation) continue; // stale reply after redirect: never act on it
      const parsed = diveCore.parseActions(reply);
      if (parsed.done) { sendDive({ type: "done", text: parsed.summary || parsed.say || "Done." }); diveSummaryToChat("done", parsed.summary || parsed.say || "Done."); return { ok: true }; }
      if (parsed.status === "blocked" || parsed.status === "stuck") {
        sendDive({ type: "error", text: parsed.say || "Venus Dive is stuck. Try the other model." });
        return { ok: true };
      }
      // No partial batches: one unusable action stops the whole step before anything runs.
      const unusable = parsed.errors.length > 0
        || parsed.actions.some((a) => a.type === "drag" && process.platform === "darwin")
        || parsed.actions.some((a) => a.type === "open_app" && !validateOpenTarget(a.name, process.platform).ok);
      if (unusable || !parsed.actions.length) {
        sendDive({ type: "error", text: "The model sent a step Venus Dive could not use safely. Try the other model." });
        return { ok: true };
      }
      if (parsed.say) sendDive({ type: "status", text: parsed.say, state: parsed.needsApproval ? "approval" : "working" });
      let stepApproved = false;
      if (parsed.needsApproval) {
        const approved = await askDiveConfirm([parsed.approvalReason || "This step needs your approval before it happens."]);
        if (generation !== dive.generation) continue;
        if (!approved || dive.stopFlag) { sendDive({ type: "stopped" }); return { ok: true }; }
        stepApproved = true; // the batch gate below must not ask a second time for the same step
      }
      history.push({ step, actions: parsed.actions.map((a) => a.type + (a.label ? ":" + a.label : "")) });
      for (const batch of diveCore.batchActions(parsed.actions, text)) {
        if (dive.stopFlag) { sendDive({ type: "stopped" }); return { ok: true }; }
        if (generation !== dive.generation) break; // voice redirect mid-batch
        const gate = diveCore.safetyGate(batch, text);
        if (gate.needsConfirm && !stepApproved) {
          sendDive({ type: "status", text: "Paused for your OK.", state: "approval" });
          const approved = await askDiveConfirm(gate.reasons);
          if (generation !== dive.generation) break;
          if (!approved || dive.stopFlag) { sendDive({ type: "stopped" }); return { ok: true }; }
        }
        const r = await dive.executor.executeBatch(batch, {
          onAction: (a) => {
            if (a.type === "annotate") sendDive({ type: "annotate", x: a.x, y: a.y, w: a.w, h: a.h, label: a.label });
            else if (a.type !== "done") sendDive({ type: "status", text: describeAction(a), state: "working" });
          },
        });
        if (!r.ok) {
          if (r.interrupted || generation !== dive.generation) break; // redirect: re-look, do not error
          if (r.stopped || dive.stopFlag) sendDive({ type: "stopped" });
          else sendDive({ type: "error", text: r.error || "That step failed.", permission: r.permission || null });
          return { ok: true };
        }
      }
      if (parsed.done && generation === dive.generation) { sendDive({ type: "done", text: parsed.summary || "Done." }); return { ok: true }; }
      if (profile.intervalMs) await diveSleep(profile.intervalMs);
    }
    sendDive({ type: "error", text: "Venus Dive reached its step limit for one command. Give it the next command to continue." });
    return { ok: true };
  } catch (err) {
    sendDive({ type: "error", text: (err && err.message) || "Venus Dive hit a problem. Try again." });
    return { ok: true };
  } finally {
    captureAlive = false;
    dive.running = false;
    void endDiveSessionServer();
    if (dive.stopFlag) diveSummaryToChat("stopped");
    dive.executor = null;
    dive.abortCtrl = null;
    void captureLoop.catch(() => {});
  }
  // (one run at a time is enforced by dive.running + the IPC guard below)
}

// Ctrl+Space on Windows; Cmd+Space on Mac (that clashes with Spotlight, so if macOS refuses it
// we fall back to Ctrl+Alt+Space and the overlay shows whichever shortcut actually registered).
function registerDiveShortcut() {
  const toggle = () => { if (diveWin && !diveWin.isDestroyed() && diveWin.isVisible()) closeDive(); else openDive(); };
  const primary = process.platform === "darwin" ? "Command+Space" : "Control+Space";
  let ok = false;
  try { ok = globalShortcut.register(primary, toggle) && globalShortcut.isRegistered(primary); } catch { ok = false; }
  if (ok) { dive.shortcut = process.platform === "darwin" ? "Cmd+Space" : "Ctrl+Space"; return; }
  try { ok = globalShortcut.register("Control+Alt+Space", toggle) && globalShortcut.isRegistered("Control+Alt+Space"); } catch { ok = false; }
  dive.shortcut = ok ? "Ctrl+Alt+Space" : null;
}

// ---- login (browser, one-time code, verifier) ----
function startLogin(provider) {
  const p = ["google", "apple", "github"].includes(provider) ? provider : "google";
  pending = pkce();
  void shell.openExternal(`${APP_URL}/native-login?challenge=${pending.challenge}&provider=${p}`);
}
async function handleAuthUrl(url) {
  if (!url.startsWith(SCHEME + "://auth") || !pending) return;
  const code = new URL(url).searchParams.get("code");
  const { verifier } = pending;
  pending = null;
  if (!code) return;
  const custom = await redeem(APP_URL, code, verifier);
  sess.set(await signIn(API_KEY, custom));
  await afterLogin(custom);
}
async function afterLogin(customToken) {
  await ensureServices();
  loginToken = customToken || null;
  // Paint the chat first; relay registration happens behind it, never
  // in front of the first screen.
  openMain(customToken ? APP_URL + "/desktop-login" : CHAT_URL);
  await relay.register(require("os").hostname()).catch(() => {});
  relay.start();
  push();
  if (vm.isSetUp && host && host.ready) void vm.start({ info: host.info, headless: false }).catch(() => {});
}

async function ensureServices() {
  if (vm) return;
  host = inspect(dir());
  const agentScript = fs.readFileSync(path.join(__dirname, "vm-agent", "venus-agent.py"), "utf8");
  vm = new Vm(dir(), agentScript, push);
  relay = new RelayClient({ appUrl: APP_URL, session: sess, vm, hostInfo: host.info, state, onChange: push });
}

// ---- messages from the website window (only from our own website) and from the panel ----
const fromApp = (e) => isApp(e.senderFrame ? e.senderFrame.url : "");
ipcMain.on("venus:localKey", (e) => { e.returnValue = fromApp(e) && relay ? relay.localKey : (fromApp(e) && state.get().deviceId ? "venus-local:" + state.get().deviceId : null); });
ipcMain.handle("venus:startLogin", async (e, provider) => { if (!fromApp(e)) return; await ensureServices(); startLogin(provider); });
ipcMain.handle("venus:takeLoginToken", (e) => { if (!fromApp(e)) return null; const t = loginToken; loginToken = null; return t; });
// "Sign in with ChatGPT": the website gives us OpenAI's sign-in address, we open it in the real browser and catch the
// redirect on 127.0.0.1:1455 ourselves, so the person never has to copy an address. The website then finishes the sign-in.
// Always answers { ok, callback } or { ok:false, error, fallback } so the page can fall back to the paste step.
ipcMain.handle("venus:chatgptSignIn", async (e, rawUrl) => {
  if (!fromApp(e)) return { ok: false, error: "Not allowed.", fallback: false };
  let checked;
  try { checked = loopback.checkAuthUrl(rawUrl); } catch (err) { return { ok: false, error: err.message, fallback: true }; }
  const wait = loopback.waitForCallback({ state: checked.state });
  let early = null;
  wait.then(() => {}, (err) => { early = err; }); // also stops an early failure from being reported as unhandled
  const fail = (err) => ({ ok: false, error: err && err.message ? err.message : "Sign-in failed.", fallback: Boolean(err && err.code === "PORT_IN_USE") });
  await new Promise((r) => setImmediate(r)); // let the listener start: a busy port fails right here, before any browser opens
  if (early) return fail(early);
  try {
    await shell.openExternal(checked.url);
    return { ok: true, callback: await wait };
  } catch (err) {
    loopback.cancel("closed");
    return fail(err);
  }
});
ipcMain.handle("venus:chatgptCancel", (e) => { if (fromApp(e)) loopback.cancel(); });
// ---- coding agents: only the local agents window may call these ----
const fromAgents = (e) => Boolean(agentsWin && !agentsWin.isDestroyed() && e.sender === agentsWin.webContents);
const sendAgent = (ev) => { if (agentsWin && !agentsWin.isDestroyed()) agentsWin.webContents.send("agents:event", ev); };
const picked = () => new Set(Array.isArray(state.get().agentDirs) ? state.get().agentDirs : []);
const okId = (id) => (id === "claude" || id === "codex" || id === "opencode" ? id : null);
ipcMain.handle("agents:status", async (e) => { if (!fromAgents(e)) return null; return { claude: await agents.status("claude"), codex: await agents.status("codex"), opencode: await agents.status("opencode"), folder: (state.get().agentDirs || [])[0] || null, busy: Boolean(agentRun) }; });
ipcMain.handle("agents:signIn", async (e, id) => {
  if (!fromAgents(e) || !okId(id)) return { ok: false, error: "Not allowed." };
  if (id === "codex" && loopback.isActive()) return { ok: false, error: "Finish the ChatGPT sign-in in AgenticVenus first (both use the same local port), then try again." };
  try { await agents.signIn(id); return { ok: true }; }
  catch (err) { return { ok: false, error: (err && err.message ? err.message : "Sign-in did not finish.") + (id === "claude" ? " If it does not work, open a terminal, run claude, and type /login." : id === "opencode" ? " If it does not work, open a terminal and run: opencode auth login" : " If it does not work, open a terminal and run: codex login") }; }
});
ipcMain.handle("agents:signOut", async (e, id) => { if (!fromAgents(e) || !okId(id)) return false; await agents.signOut(id); return true; });
ipcMain.handle("agents:pickFolder", async (e) => {
  if (!fromAgents(e)) return null;
  const r = await dialog.showOpenDialog(agentsWin, { title: "Choose the folder the agent may work in", properties: ["openDirectory"] });
  if (r.canceled || !r.filePaths[0]) return null;
  const dirs = [r.filePaths[0], ...(state.get().agentDirs || []).filter((d) => d !== r.filePaths[0])].slice(0, 5);
  state.set({ agentDirs: dirs });
  return r.filePaths[0];
});
ipcMain.handle("agents:run", async (e, o) => {
  if (!fromAgents(e)) return { ok: false, error: "Not allowed." };
  if (agentRun) return { ok: false, error: "A task is already running. Stop it first." };
  if (!o || !okId(o.agent) || typeof o.cwd !== "string" || !picked().has(o.cwd)) return { ok: false, error: "Choose the folder with the Choose folder button first." };
  try {
    agentRun = agents.startRun({ agent: o.agent, cwd: o.cwd, prompt: o.prompt, mode: o.mode === "edit" ? "edit" : "read", onEvent: sendAgent });
  } catch (err) { return { ok: false, error: err.message }; }
  const run = agentRun;
  void run.done.then((r) => { if (agentRun === run) agentRun = null; sendAgent({ type: "end", ok: r.ok }); });
  return { ok: true };
});
ipcMain.handle("agents:cancel", (e) => { if (fromAgents(e) && agentRun) agentRun.cancel(); });
ipcMain.handle("agents:help", (e, id) => { if (fromAgents(e) && okId(id)) void shell.openExternal(agents.AGENTS[id].help); });
ipcMain.handle("venus:openAgents", (e) => { if (fromApp(e)) openAgents(); });
// Venus Dive: the website sidebar button (preload startDive) may only OPEN the overlay — it
// cannot send commands. Commands/confirm/stop are accepted only from the local overlay window.
ipcMain.handle("venus:startDive", (e, ctx) => { if (!fromApp(e)) return { ok: false, error: "Not allowed." }; return openDive(ctx && typeof ctx === "object" ? ctx : null); });
const fromDive = (e) => Boolean(diveWin && !diveWin.isDestroyed() && e.sender === diveWin.webContents);
ipcMain.handle("dive:command", (e, o) => {
  if (!fromDive(e)) return { ok: false, error: "Not allowed." };
  if (dive.running) return { ok: false, error: "Venus Dive is still working or stopping. Press STOP, wait a moment, then dive again." };
  void runDive({ ...(o || {}), prepHistory: takePrepHistory() });
  return { ok: true };
});
// Streaming prep: interim speech from the overlay only, never from the website window.
ipcMain.handle("dive:prep", (e, text) => (fromDive(e) ? prepDive(text) : { ok: false, error: "Not allowed." }));
ipcMain.handle("dive:prepClear", (e) => { if (fromDive(e) && !dive.running) clearPrep(); return { ok: true }; });
ipcMain.handle("dive:stop", (e) => { if (fromDive(e)) stopDive(); return { ok: true }; });
ipcMain.handle("dive:redirect", (e, text) => (fromDive(e) ? redirectDive(text) : { ok: false }));
ipcMain.handle("dive:close", (e) => { if (fromDive(e)) closeDive(); return { ok: true }; });
ipcMain.handle("dive:confirm", (e, approved) => {
  if (fromDive(e) && dive.confirmResolve) { const resolve = dive.confirmResolve; dive.confirmResolve = null; resolve(Boolean(approved)); }
  return { ok: true };
});
ipcMain.handle("dive:state", (e) => (fromDive(e) ? { shortcut: dive.shortcut, running: dive.running, permission: divePermissionNote() } : null));
ipcMain.handle("panel:state", () => snapshot());
ipcMain.handle("panel:act", async (_e, name) => {
  await ensureServices();
  if (name === "login") startLogin();
  else if (name === "start") { host = inspect(dir()); if (host.ready) void vm.start({ info: host.info, headless: false }).catch(() => {}); }
  else if (name === "stop") await vm.stop();
  else if (name === "reset") await vm.reset();
  else if (name === "open") openMain();
  else if (name === "agents") openAgents();
  else if (name === "logout") { relay && relay.stop(); await vm.stop(); sess.clear(); state.set({ deviceId: null }); openMain(LOGIN_URL); }
  push();
});

app.on("open-url", (e, url) => { e.preventDefault(); void handleAuthUrl(url).catch(() => {}); });
app.on("second-instance", (_e, argv) => {
  const u = argv.find((a) => a.startsWith(SCHEME + "://"));
  if (u) void handleAuthUrl(u).catch(() => {});
  else openMain();
});

app.whenReady().then(async () => {
  const APP_PERMISSIONS = new Set(["notifications", "media", "clipboard-sanitized-write", "fullscreen"]);
  session.defaultSession.setPermissionRequestHandler((wc, perm, cb) => cb(isApp(wc.getURL()) && APP_PERMISSIONS.has(perm)));
  session.defaultSession.setPermissionCheckHandler((wc, perm, origin) => Boolean(wc && isApp(origin || wc.getURL()) && APP_PERMISSIONS.has(perm)));
  // No browser menu bar (Alt must not reveal one). macOS keeps a minimal
  // native menu so copy/paste/quit shortcuts stay standard.
  if (process.platform === "darwin") {
    Menu.setApplicationMenu(Menu.buildFromTemplate([
      { label: "AgenticVenus", submenu: [{ role: "about" }, { type: "separator" }, { role: "hide" }, { role: "hideOthers" }, { type: "separator" }, { label: "Quit AgenticVenus", accelerator: "Command+Q", click: () => { quitting = true; app.quit(); } }] },
      { label: "Edit", submenu: [{ role: "undo" }, { role: "redo" }, { type: "separator" }, { role: "cut" }, { role: "copy" }, { role: "paste" }, { role: "selectAll" }] },
      { label: "Window", submenu: [{ role: "minimize" }, { role: "zoom" }, { role: "close" }] },
    ]));
  } else Menu.setApplicationMenu(null);
  const icon = nativeImage.createFromDataURL("data:image/png;base64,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");
  tray = new Tray(icon);
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: "Open AgenticVenus", click: () => openMain() },
    { label: "My computer…", click: () => openPanel() },
    { label: "Coding agents (Claude Code, Codex, OpenCode)…", click: () => openAgents() },
    { label: "Venus Dive", click: () => openDive() },
    { label: "Sign in again", click: () => startLogin() },
    { type: "separator" },
    { label: "Quit", click: async () => { quitting = true; relay && relay.stop(); if (agentRun) agentRun.cancel(); agents.cancelSignIn(); if (vm) await vm.stop().catch(() => {}); app.exit(0); } },
  ]));
  registerDiveShortcut();
  restoreSession();
  await ensureServices();
  // Instant chat on open (Prince, 25 Dec): signed in -> straight to the
  // chat; signed out -> the login card first. The computer panel is a tray
  // extra now, never the first screen.
  if (sess.signedIn) await afterLogin(null).catch(() => openMain(CHAT_URL));
  else openMain(LOGIN_URL);
});
app.on("window-all-closed", (e) => e.preventDefault()); // stays in the tray so the computer keeps working
app.on("activate", () => openMain()); // macOS dock click: back to the same chat, no reload
app.on("will-quit", () => { stopDive(); globalShortcut.unregisterAll(); });