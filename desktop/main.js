"use strict";
// AgenticVenus desktop app. The window shows the real website, so plans, limits and payments work exactly as on the web
// (they are decided on the server). This process adds only: login, and the "hands" for a Linux computer on this PC.
const { app, BrowserWindow, Tray, Menu, ipcMain, shell, safeStorage, nativeImage, session, dialog } = require("electron");
const path = require("path");
const fs = require("fs");
const cfg = require("./config.json");
const { pkce, redeem, signIn, Session } = require("./lib/auth");
const { Vm } = require("./lib/vm");
const { RelayClient } = require("./lib/relay-client");
const { inspect } = require("./lib/host");
const loopback = require("./lib/loopback");
const agents = require("./lib/cli-agents");

const APP_URL = String(process.env.VENUS_APP_URL || cfg.appUrl).replace(/\/+$/, "");
const API_KEY = process.env.VENUS_FIREBASE_API_KEY || cfg.firebaseApiKey;
const APP_ORIGIN = new URL(APP_URL).origin;
const SCHEME = "agenticvenus";
const isApp = (u) => { try { return new URL(u).origin === APP_ORIGIN; } catch { return false; } };

if (!app.requestSingleInstanceLock()) app.quit();
if (process.defaultApp && process.argv[1]) app.setAsDefaultProtocolClient(SCHEME, process.execPath, [path.resolve(process.argv[1])]);
else app.setAsDefaultProtocolClient(SCHEME);

let win = null, panel = null, agentsWin = null, agentRun = null, tray = null, pending = null, loginToken = null, relay = null, vm = null, host = null;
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
function openMain(url) {
  if (!win || win.isDestroyed()) {
    win = new BrowserWindow({
      width: 1280, height: 860, title: "AgenticVenus", backgroundColor: "#0f1115",
      webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    // Only the AgenticVenus website may load here. Everything else (Google, links) opens in the real browser.
    win.webContents.setWindowOpenHandler(({ url: u }) => { if (/^https:\/\//i.test(u) && !isApp(u)) void shell.openExternal(u); else if (isApp(u)) return { action: "allow" }; return { action: "deny" }; });
    win.webContents.on("will-navigate", (e, u) => { if (!isApp(u)) { e.preventDefault(); if (/^https:\/\//i.test(u)) void shell.openExternal(u); } });
  }
  void win.loadURL(url || APP_URL);
  win.show();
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
  await relay.register(require("os").hostname()).catch(() => {});
  loginToken = customToken || null;
  openMain(customToken ? APP_URL + "/desktop-login" : APP_URL);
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
ipcMain.handle("panel:state", () => snapshot());
ipcMain.handle("panel:act", async (_e, name) => {
  await ensureServices();
  if (name === "login") startLogin();
  else if (name === "start") { host = inspect(dir()); if (host.ready) void vm.start({ info: host.info, headless: false }).catch(() => {}); }
  else if (name === "stop") await vm.stop();
  else if (name === "reset") await vm.reset();
  else if (name === "open") openMain();
  else if (name === "agents") openAgents();
  else if (name === "logout") { relay && relay.stop(); await vm.stop(); sess.clear(); state.set({ deviceId: null }); if (win && !win.isDestroyed()) win.close(); }
  push();
});

app.on("open-url", (e, url) => { e.preventDefault(); void handleAuthUrl(url).catch(() => {}); });
app.on("second-instance", (_e, argv) => {
  const u = argv.find((a) => a.startsWith(SCHEME + "://"));
  if (u) void handleAuthUrl(u).catch(() => {});
  openPanel();
});

app.whenReady().then(async () => {
  session.defaultSession.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
  const icon = nativeImage.createFromDataURL("data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAFklEQVR4nGPojvlGEmIY1TCqYfhqAAAq1t0QMabSpAAAAABJRU5ErkJggg==");
  tray = new Tray(icon);
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: "Open AgenticVenus", click: () => openMain() },
    { label: "My computer…", click: () => openPanel() },
    { label: "Coding agents (Claude Code, Codex, OpenCode)…", click: () => openAgents() },
    { label: "Sign in again", click: () => startLogin() },
    { type: "separator" },
    { label: "Quit", click: async () => { relay && relay.stop(); if (agentRun) agentRun.cancel(); agents.cancelSignIn(); if (vm) await vm.stop().catch(() => {}); app.exit(0); } },
  ]));
  restoreSession();
  await ensureServices();
  if (sess.signedIn) { await afterLogin(null).catch(() => {}); openPanel(); }
  else openPanel();
});
app.on("window-all-closed", (e) => e.preventDefault()); // stays in the tray so the computer keeps working