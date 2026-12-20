"use strict";
// Venus Dive executor: turns validated actions (desktop/lib/venus-dive.js) into real mouse and
// keyboard input on macOS and Windows.
//
// Injection safety (the whole point of this file's shape):
//  * Processes are spawned with a FIXED argv and shell:false. No string from the model or the
//    person is ever concatenated into a shell command.
//  * macOS: `osascript -e <fixed script> -- <args...>`. Coordinates/text arrive as AppleScript
//    argv items, never inside the script text, so quotes/backslashes in typed text are inert.
//  * Windows: PowerShell reads a fixed script from stdin. The only interpolated values are
//    integers we validated ourselves, and typed text travels base64-encoded (charset A-Za-z0-9+/=)
//    and is decoded inside PowerShell, then SendKeys-escaped. Nothing else is interpolated.
//  * Keys come from an allowlist (venus-dive.js); coordinates must be integers inside the screen.
//  * open_app only opens https URLs or a small map of well-known app names. No paths, no flags,
//    no shell metacharacters.
const { spawn } = require("child_process");
const { isSafeKey, normaliseKey, toScreenPoint } = require("./venus-dive");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Pause between actions in a batch so the app can react. 45ms is enough for focus/paint on
// modern Windows/Mac and halves the old 90ms dead time; model steps still re-check the screen.
const BATCH_GAP_MS = 45;

// Well-known apps by friendly name -> what each OS calls them. Anything not here (and not an
// https URL) is refused, so open_app can never launch an arbitrary binary or script.
const KNOWN_APPS = {
  chrome: { darwin: "Google Chrome", win32: "chrome" },
  "google chrome": { darwin: "Google Chrome", win32: "chrome" },
  safari: { darwin: "Safari", win32: null },
  edge: { darwin: "Microsoft Edge", win32: "msedge" },
  firefox: { darwin: "Firefox", win32: "firefox" },
  notepad: { darwin: "TextEdit", win32: "notepad" },
  textedit: { darwin: "TextEdit", win32: "notepad" },
  finder: { darwin: "Finder", win32: "explorer" },
  explorer: { darwin: "Finder", win32: "explorer" },
  calculator: { darwin: "Calculator", win32: "calc" },
  mail: { darwin: "Mail", win32: "outlook" },
  outlook: { darwin: "Microsoft Outlook", win32: "outlook" },
  word: { darwin: "Microsoft Word", win32: "winword" },
  excel: { darwin: "Microsoft Excel", win32: "excel" },
  vscode: { darwin: "Visual Studio Code", win32: "code" },
  "vs code": { darwin: "Visual Studio Code", win32: "code" },
  terminal: { darwin: "Terminal", win32: "wt" },
  spotify: { darwin: "Spotify", win32: "spotify" },
  whatsapp: { darwin: "WhatsApp", win32: "whatsapp" },
  slack: { darwin: "Slack", win32: "slack" },
  zoom: { darwin: "zoom.us", win32: "zoom" },
};

function validateOpenTarget(name, platform) {
  const raw = String(name || "").trim();
  if (!raw || raw.length > 200) return { ok: false, error: "Nothing to open." };
  if (/^https:\/\//i.test(raw)) {
    try {
      const u = new URL(raw);
      const h = u.hostname.toLowerCase();
      const local = h === "localhost" || /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.)/.test(h) || h === "::1";
      if (u.protocol === "https:" && !u.username && !u.password && !local) return { ok: true, kind: "url", url: u.toString() };
    } catch { /* fall through */ }
    return { ok: false, error: "That web address is not valid." };
  }
  // App names: letters, digits, spaces, dots, + and - only. This kills paths, flags and shell syntax.
  if (!/^[A-Za-z0-9][A-Za-z0-9 .+-]*$/.test(raw)) return { ok: false, error: "That app name is not allowed." };
  const known = KNOWN_APPS[raw.toLowerCase()];
  if (!known) return { ok: false, error: `Venus Dive does not know the app "${raw}" yet.` };
  const target = known[platform] || known.darwin || known.win32;
  if (!target) return { ok: false, error: `"${raw}" is not available on this computer.` };
  return { ok: true, kind: "app", app: target };
}

function validatePoint(point, bounds) {
  if (!point || !Number.isInteger(point.x) || !Number.isInteger(point.y)) return null;
  if (bounds) {
    if (point.x < bounds.x || point.y < bounds.y || point.x > bounds.x + bounds.width || point.y > bounds.y + bounds.height) return null;
  }
  return point;
}

// ---- macOS: fixed AppleScript, values via argv ----
const MAC_SCRIPTS = {
  click: 'on run argv\n set x to (item 1 of argv) as integer\n set y to (item 2 of argv) as integer\n tell application "System Events" to click at {x, y}\nend run',
  rightClick: 'on run argv\n set x to (item 1 of argv) as integer\n set y to (item 2 of argv) as integer\n tell application "System Events" to click at {x, y} with right click\nend run',
  doubleClick: 'on run argv\n set x to (item 1 of argv) as integer\n set y to (item 2 of argv) as integer\n tell application "System Events"\n  click at {x, y}\n  click at {x, y}\n end tell\nend run',
  type: 'on run argv\n tell application "System Events" to keystroke (item 1 of argv)\nend run',
  keyCode: 'on run argv\n tell application "System Events" to key code ((item 1 of argv) as integer)\nend run',
  keyCombo: 'on run argv\n set k to item 1 of argv\n set m to item 2 of argv\n tell application "System Events"\n  if m is "cmd" then keystroke k using command down\n  if m is "ctrl" then keystroke k using control down\n  if m is "alt" then keystroke k using option down\n  if m is "shift" then keystroke k using shift down\n end tell\nend run',
  // No click at the scroll point: clicking whatever is under it (a Send/Delete button)
  // would bypass the safety gate. Arrow keys scroll the focused area only.
  scroll: 'on run argv\n set n to (item 3 of argv) as integer\n tell application "System Events"\n  repeat (abs of n) times\n   if n > 0 then key code 125\n   if n < 0 then key code 126\n  end repeat\n end tell\nend run',
  openApp: 'on run argv\n tell application (item 1 of argv) to activate\nend run',
};
const MAC_KEY_CODES = { enter: 36, tab: 48, escape: 53, backspace: 51, delete: 117, space: 49, up: 126, down: 125, left: 123, right: 124, home: 115, end: 119, pageup: 116, pagedown: 121 };

function buildMacArgs(action, point) {
  if (action.type === "click") {
    const script = action.button === "right" ? MAC_SCRIPTS.rightClick : action.double ? MAC_SCRIPTS.doubleClick : MAC_SCRIPTS.click;
    return ["-e", script, "--", String(point.x), String(point.y)];
  }
  if (action.type === "type") return ["-e", MAC_SCRIPTS.type, "--", action.text];
  if (action.type === "scroll") return ["-e", MAC_SCRIPTS.scroll, "--", String(point.x), String(point.y), String(action.dy || 0)];
  if (action.type === "key") {
    const key = normaliseKey(action.key);
    if (MAC_KEY_CODES[key] != null) return ["-e", MAC_SCRIPTS.keyCode, "--", String(MAC_KEY_CODES[key])];
    const [mod, letter] = key.split("+");
    if (letter === "tab") return ["-e", MAC_SCRIPTS.keyCode, "--", "48"]; // alt/shift+tab approximated by tab on mac
    return ["-e", MAC_SCRIPTS.keyCombo, "--", letter, mod === "ctrl" ? "cmd" : mod]; // ctrl+c etc. mean cmd+c on a Mac
  }
  if (action.type === "open_app") return ["-e", MAC_SCRIPTS.openApp, "--", action.app];
  return null;
}

// ---- Windows: fixed PowerShell on stdin, validated ints + base64 text only ----
const escapeSendKeys = (text) => String(text).replace(/([+^%~(){}[\]])/g, "{$1}");
const WIN_KEY_MAP = {
  enter: "{ENTER}", tab: "{TAB}", escape: "{ESC}", backspace: "{BACKSPACE}", delete: "{DELETE}", space: " ",
  up: "{UP}", down: "{DOWN}", left: "{LEFT}", right: "{RIGHT}", home: "{HOME}", end: "{END}",
  pageup: "{PGUP}", pagedown: "{PGDN}", "alt+tab": "%{TAB}", "shift+tab": "+{TAB}",
};
function winSendKeysFor(key) {
  const k = normaliseKey(key);
  if (WIN_KEY_MAP[k]) return WIN_KEY_MAP[k];
  const m = k.match(/^(ctrl|cmd)\+([a-z])$/);
  if (m) return "^" + m[2]; // cmd+x on Windows means ctrl+x
  return null;
}
const WIN_MOUSE = [
  "Add-Type -Namespace V -Name M -MemberDefinition '[DllImport(\"user32.dll\")] public static extern bool SetCursorPos(int x,int y); [DllImport(\"user32.dll\")] public static extern void mouse_event(uint f,int dx,int dy,int d,System.IntPtr e);'",
].join("\n");

function buildWinScript(action, point) {
  const int = (n) => { if (!Number.isInteger(n)) throw new Error("coordinate is not an integer"); return String(n); };
  if (action.type === "click") {
    const down = action.button === "right" ? "0x0008" : "0x0002";
    const up = action.button === "right" ? "0x0010" : "0x0004";
    const once = `[V.M]::mouse_event(${down},0,0,0,[System.IntPtr]::Zero); Start-Sleep -Milliseconds 20; [V.M]::mouse_event(${up},0,0,0,[System.IntPtr]::Zero)`;
    return [WIN_MOUSE, `[V.M]::SetCursorPos(${int(point.x)},${int(point.y)}) | Out-Null; Start-Sleep -Milliseconds 25; ${once}${action.double ? "; Start-Sleep -Milliseconds 60; " + once : ""}`].join("\n");
  }
  if (action.type === "drag") {
    return [WIN_MOUSE,
      `[V.M]::SetCursorPos(${int(point.x)},${int(point.y)}) | Out-Null; Start-Sleep -Milliseconds 25; [V.M]::mouse_event(0x0002,0,0,0,[System.IntPtr]::Zero); Start-Sleep -Milliseconds 60; [V.M]::SetCursorPos(${int(action.x2px)},${int(action.y2px)}) | Out-Null; Start-Sleep -Milliseconds 60; [V.M]::mouse_event(0x0004,0,0,0,[System.IntPtr]::Zero)`,
    ].join("\n");
  }
  if (action.type === "scroll") {
    const delta = Math.max(-20, Math.min(20, Math.round(action.dy || 0))) * -120; // wheel down = negative
    return [WIN_MOUSE, `[V.M]::SetCursorPos(${int(point.x)},${int(point.y)}) | Out-Null; [V.M]::mouse_event(0x0800,0,0,${int(delta)},[System.IntPtr]::Zero)`].join("\n");
  }
  if (action.type === "type" || action.type === "key") {
    const raw = action.type === "type" ? escapeSendKeys(action.text) : winSendKeysFor(action.key);
    if (raw == null) return null;
    const b64 = Buffer.from(raw, "utf8").toString("base64"); // safe charset only
    return [
      "Add-Type -AssemblyName System.Windows.Forms",
      `$t=[System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${b64}'))`,
      "[System.Windows.Forms.SendKeys]::SendWait($t)",
    ].join("\n");
  }
  if (action.type === "open_app") {
    // action.app comes from KNOWN_APPS only (validateOpenTarget), never raw model text.
    if (!/^[A-Za-z0-9 .+-]+$/.test(action.app)) return null;
    return `Start-Process '${action.app}'`;
  }
  return null;
}

function runFixed(spawnImpl, file, args, stdinText, onSpawn) {
  return new Promise((resolve) => {
    let child;
    try { child = spawnImpl(file, args, { shell: false, windowsHide: true }); }
    catch (err) { return resolve({ ok: false, error: err.message }); }
    if (onSpawn) onSpawn(child);
    let errText = "";
    const timer = setTimeout(() => { try { child.kill(); } catch { /* gone */ } resolve({ ok: false, error: "That step took too long." }); }, 15000);
    if (child.stderr) child.stderr.on("data", (d) => { errText += d; });
    child.on("error", (err) => { clearTimeout(timer); resolve({ ok: false, error: err.message }); });
    child.on("close", (code) => { clearTimeout(timer); resolve(code === 0 ? { ok: true } : { ok: false, error: errText.trim().slice(0, 300) || "Step failed (" + code + ")." }); });
    if (stdinText != null && child.stdin) { child.stdin.write(stdinText); child.stdin.end(); }
  });
}

// createExecutor({ platform, bounds, shell, spawnImpl }) — bounds = primary display bounds in
// screen pixels; shell = Electron shell (openExternal). spawnImpl is injectable for tests.
function createExecutor({ platform = process.platform, bounds = null, shell = null, spawnImpl = spawn } = {}) {
  let stopped = false;
  let interrupted = false; // voice redirect: halt this batch, but the dive itself continues
  let activeChild = null;
  const haltResult = () => stopped ? { ok: false, error: "Stopped.", stopped: true } : interrupted ? { ok: false, error: "Redirected.", interrupted: true } : null;
  async function sleepUnlessHalted(ms) {
    const until = Date.now() + ms;
    while (Date.now() < until) {
      const h = haltResult();
      if (h) return h;
      await sleep(Math.min(25, until - Date.now()));
    }
    return haltResult();
  }
  function halt() {
    if (activeChild) { try { activeChild.kill(); } catch { /* already gone */ } }
  }
  async function execute(action) {
    if (stopped) return { ok: false, error: "Stopped.", stopped: true };
    if (interrupted) return { ok: false, error: "Redirected.", interrupted: true };
    if (!action || typeof action.type !== "string") return { ok: false, error: "Bad action." };
    if (action.type === "wait") { return (await sleepUnlessHalted(Math.min(5000, Math.max(0, action.ms || 0)))) || { ok: true }; }
    if (action.type === "annotate" || action.type === "done") return { ok: true }; // overlay-only
    if (action.type === "key" && !isSafeKey(action.key)) return { ok: false, error: "Key not allowed: " + action.key };
    if (action.type === "type" && (typeof action.text !== "string" || !action.text || action.text.length > 2000)) return { ok: false, error: "Text to type is missing or too long." };

    let point = null;
    if (["click", "scroll", "drag"].includes(action.type)) {
      point = validatePoint(toScreenPoint(action, bounds || { x: 0, y: 0, width: 1920, height: 1080 }), bounds);
      if (!point) return { ok: false, error: "That point is outside the screen." };
      if (action.type === "drag") {
        const end = validatePoint(toScreenPoint({ x: action.x2, y: action.y2 }, bounds || { x: 0, y: 0, width: 1920, height: 1080 }), bounds);
        if (!end) return { ok: false, error: "That point is outside the screen." };
        action = { ...action, x2px: end.x, y2px: end.y };
        if (platform === "darwin") return { ok: false, error: "Dragging is not supported on Mac yet. Venus Dive stopped before that step." };
      }
    }
    if (action.type === "open_app") {
      const target = validateOpenTarget(action.name, platform);
      if (!target.ok) return target;
      if (target.kind === "url") {
        if (!shell || !shell.openExternal) return { ok: false, error: "Cannot open web addresses here." };
        await shell.openExternal(target.url);
        return haltResult() || { ok: true };
      }
      action = { ...action, app: target.app };
    }

    if (platform === "darwin") {
      const args = buildMacArgs(action, point);
      if (!args) return { ok: false, error: "Unsupported action on macOS." };
      const r = await runFixed(spawnImpl, "osascript", args, null, (c) => { activeChild = c; });
      activeChild = null;
      if (!r.ok && haltResult()) return haltResult();
      if (!r.ok && /not allowed|assistive|1002|1743/i.test(r.error || "")) {
        return { ok: false, error: "macOS is blocking control. Allow AgenticVenus in System Settings > Privacy & Security > Accessibility, then try again.", permission: "accessibility" };
      }
      return r;
    }
    if (platform === "win32") {
      const script = buildWinScript(action, point);
      if (!script) return { ok: false, error: "Unsupported action on Windows." };
      const r = await runFixed(spawnImpl, "powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", "-"], script, (c) => { activeChild = c; });
      activeChild = null;
      if (!r.ok && haltResult()) return haltResult();
      return r;
    }
    return { ok: false, error: "Venus Dive works on Windows and Mac. This computer is not supported yet." };
  }

  async function executeBatch(actions, { gapMs = BATCH_GAP_MS, onAction } = {}) {
    for (const action of actions || []) {
      if (stopped) return { ok: false, error: "Stopped.", stopped: true };
      if (interrupted) return { ok: false, error: "Redirected.", interrupted: true };
      if (onAction) onAction(action);
      const r = await execute(action);
      if (!r.ok) return r;
      if (action.type !== "wait") { const h = await sleepUnlessHalted(gapMs); if (h) return h; } // let the app react; still fast
    }
    return { ok: true };
  }

  return {
    execute, executeBatch,
    stop: () => { stopped = true; halt(); },
    interrupt: () => { interrupted = true; halt(); },
    clearInterrupt: () => { interrupted = false; },
    get stopped() { return stopped; },
    get interrupted() { return interrupted; },
  };
}

module.exports = { BATCH_GAP_MS, createExecutor, validateOpenTarget, validatePoint, buildMacArgs, buildWinScript, escapeSendKeys, winSendKeysFor, KNOWN_APPS };
