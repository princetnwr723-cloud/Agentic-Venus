// The meeting bot that runs on the agent's own cloud computer (E2B). One process = one meeting.
// It opens the meeting in a real Chrome, joins like a guest, reads the live captions (or listens to the audio when there are none),
// speaks with a virtual microphone or writes in the meeting chat, and reports everything to /api/meetings/bot. It has no secrets of its own:
// only a key that works for this one meeting. The text below is written to the cloud computer as a file, so it must not contain a backtick
// or a dollar-brace pair (lib/meeting-bot test checks that).
export const RUNNER_VERSION = "3";

export const RUNNER_JS = String.raw`
import fs from "node:fs";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";

const CFG_PATH = process.argv[2];
const CFG = JSON.parse(fs.readFileSync(CFG_PATH, "utf8"));
const WORK = path.join(path.dirname(CFG_PATH), CFG.botId);
fs.mkdirSync(WORK, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const now = () => Date.now();

// ---------------------------------------------------------------- log + talking to the app
const logLines = [];
function log(m) {
  const line = new Date().toISOString().slice(11, 19) + " " + String(m).slice(0, 300);
  logLines.push(line);
  if (logLines.length > 80) logLines.shift();
  try { fs.appendFileSync(path.join(WORK, "runner.log"), line + "\n"); } catch (e) { /* the log is only a help */ }
}
const queue = [];
const cmds = [];
let lastOk = now();
let stopping = false;
const emit = (e) => { queue.push(e); };
async function flush() {
  const events = queue.splice(0, 60);
  try {
    const res = await fetch(CFG.endpoint, {
      method: "POST",
      headers: { "content-type": "application/json", "x-venus-meeting": CFG.token },
      body: JSON.stringify({ botId: CFG.botId, v: CFG.version, events: events }),
      signal: AbortSignal.timeout(25000),
    });
    if (!res.ok) throw new Error("http " + res.status);
    const j = await res.json();
    lastOk = now();
    for (const c of Array.isArray(j.commands) ? j.commands : []) cmds.push(c);
    if (j.stop) stopping = true;
  } catch (e) {
    // keep what must not get lost (status changes and what was said); captions are sent again as the next snapshot
    queue.unshift(...events.filter((x) => x.type === "status" || x.type === "spoke"));
    log("post failed: " + (e && e.message));
  }
}
let flushing = false;
const flusher = setInterval(async () => {
  if (flushing) return;
  flushing = true;
  try { await flush(); } finally { flushing = false; }
}, 1500);
async function drain() {
  for (let i = 0; i < 4 && queue.length; i++) { while (flushing) await sleep(100); flushing = true; try { await flush(); } finally { flushing = false; } }
}

// ---------------------------------------------------------------- display and audio
const sh = (cmd, ms) => spawnSync("bash", ["-lc", cmd], { encoding: "utf8", timeout: ms || 15000 });
let audioOk = false;
function xRunning(n) {
  // [X]vfb: the pattern must not match the command line of the shell that runs it (the old check matched itself, always said "running", so the screen was never started)
  return fs.existsSync("/tmp/.X11-unix/X" + n) && (sh("pgrep -x Xvfb >/dev/null && echo y").stdout || "").includes("y");
}
function setupDisplay() {
  const n = CFG.display || 90;
  process.env.DISPLAY = ":" + n;
  for (let k = 0; k < 3 && !xRunning(n); k++) {
    sh("pkill -x Xvfb 2>/dev/null; rm -f /tmp/.X" + n + "-lock /tmp/.X11-unix/X" + n + "; true", 8000);
    try { spawn("Xvfb", [":" + n, "-screen", "0", "1280x800x24", "-nolisten", "tcp", "-ac"], { detached: true, stdio: "ignore" }).unref(); }
    catch (e) { log("could not start the virtual screen: " + e); }
    sh("for i in $(seq 1 50); do [ -S /tmp/.X11-unix/X" + n + " ] && exit 0; sleep 0.2; done; exit 1", 12000);
  }
  log("virtual screen " + (xRunning(n) ? "is running" : "did NOT start (will use headless Chrome)"));
  return xRunning(n);
}
function setupAudio() {
  const script = [
    "pulseaudio --check 2>/dev/null || pulseaudio --start --exit-idle-time=-1 2>/dev/null || pulseaudio -D --exit-idle-time=-1 2>/dev/null",
    "sleep 1",
    "pactl list short sinks | grep -q meet_out || pactl load-module module-null-sink sink_name=meet_out sink_properties=device.description=MeetOut >/dev/null",
    "pactl list short sinks | grep -q bot_mic || pactl load-module module-null-sink sink_name=bot_mic sink_properties=device.description=BotMic >/dev/null",
    "pactl list short sources | grep -q bot_mic_src || pactl load-module module-remap-source master=bot_mic.monitor source_name=bot_mic_src source_properties=device.description=BotMicSrc >/dev/null",
    "pactl set-default-sink meet_out",
    "pactl set-default-source bot_mic_src",
    "pactl list short sinks | grep -q meet_out && pactl list short sources | grep -q bot_mic_src && echo AUDIO_OK",
  ].join("; ");
  const r = sh(script, 30000);
  audioOk = (r.stdout || "").includes("AUDIO_OK");
  if (audioOk) {
    const s = (sh("pactl info | sed -n 's/^Server String: //p'").stdout || "").trim();
    if (s) process.env.PULSE_SERVER = s.startsWith("/") ? "unix:" + s : s;
  } else log("audio devices are not available: " + String(r.stderr || "").slice(0, 200));
}

// ---------------------------------------------------------------- small page helpers
let page = null;
let ctx = null;
async function vis(sel) { try { return await page.locator(sel).first().isVisible(); } catch (e) { return false; } }
async function clickFirst(sels) {
  for (const s of sels) {
    try {
      const l = page.locator(s).first();
      if (await l.isVisible()) { await l.click({ timeout: 3000 }); return s; }
    } catch (e) { /* the next selector */ }
  }
  return "";
}
async function bodyText() { try { return await page.evaluate(() => (document.body ? document.body.innerText : "")); } catch (e) { return ""; } }
async function fillFirst(sel, value) {
  try { const l = page.locator(sel).first(); if (await l.isVisible()) { await l.fill(value); return true; } } catch (e) { /* not there */ }
  return false;
}
function splitChat(text) {
  const out = [];
  let rest = String(text || "").replace(/\s+/g, " ").trim();
  while (rest.length > 450) {
    let cut = Math.max(rest.lastIndexOf(". ", 450), rest.lastIndexOf("? ", 450), rest.lastIndexOf("! ", 450));
    if (cut < 180) cut = rest.lastIndexOf(" ", 450);
    if (cut < 1) cut = 450;
    out.push(rest.slice(0, cut + 1).trim());
    rest = rest.slice(cut + 1).trim();
  }
  if (rest) out.push(rest);
  return out.slice(0, 6);
}

// ---------------------------------------------------------------- Google Meet
// Read inside the page: every caption block has the avatar picture of the speaker, the name, then the words. Class names change often, so the
// blocks are found by that structure (the nearest parent of a picture that holds the name and the words).
function readMeetCaptions() {
  const region = document.querySelector('[role="region"][aria-label*="aption" i]') || document.querySelector('div[jsname="dsyhDe"]');
  if (!region) return null;
  const rows = [];
  const used = new Set();
  for (const img of Array.from(region.querySelectorAll("img"))) {
    let el = img.parentElement;
    let block = null;
    while (el && el !== region) {
      const lines = (el.innerText || "").split("\n").map((s) => s.trim()).filter(Boolean);
      if (lines.length >= 2 && el.querySelectorAll("img").length === 1) { block = el; break; }
      el = el.parentElement;
    }
    if (!block || used.has(block)) continue;
    used.add(block);
    const lines = (block.innerText || "").split("\n").map((s) => s.trim()).filter(Boolean);
    rows.push({ speaker: lines[0], text: lines.slice(1).join(" ") });
  }
  if (!rows.length) {
    const lines = (region.innerText || "").split("\n").map((s) => s.trim()).filter(Boolean);
    if (lines.length >= 2) rows.push({ speaker: lines[0], text: lines.slice(1).join(" ") });
  }
  return rows;
}
const meet = {
  async open() { await page.goto(CFG.url, { waitUntil: "domcontentloaded", timeout: 45000 }); },
  async prejoin() {
    for (let i = 0; i < 40; i++) {
      const t = await bodyText();
      if (/can.t join this video call|check your meeting code|invalid video call name|meeting code is not valid/i.test(t)) return "fail:Google Meet says this meeting link cannot be joined. Check the link.";
      if (/not allowed to join this video call|sign in to join|only people from|you need to sign in/i.test(t)) return "fail:This meeting only lets in people from the host's organisation, so a guest bot cannot join.";
      if (await vis('input[aria-label="Your name"], input[placeholder="Your name"]')) return "ok";
      if (await vis('button:has-text("Join now"), button:has-text("Ask to join")')) return "ok";
      await sleep(1000);
    }
    return "ok";
  },
  async join() {
    await clickFirst(['button:has-text("Got it")', 'button:has-text("Dismiss")', 'button:has-text("Continue without microphone and camera")']);
    await fillFirst('input[aria-label="Your name"], input[placeholder="Your name"]', CFG.botName);
    await clickFirst(['[aria-label*="Turn off camera" i]']);
    await clickFirst(['[aria-label*="Turn off microphone" i]']);
    const c = await clickFirst(['button:has-text("Ask to join")', 'button:has-text("Join now")', 'button:has-text("Switch here")']);
    return c ? "ok" : "fail:I could not find the join button on the Google Meet page.";
  },
  async state() {
    const t = await bodyText();
    if (await vis('[aria-label*="Leave call" i]')) return "in_call";
    if (/denied your request|request to join was denied|no one responded to your request|you can.t join this call/i.test(t)) return "denied";
    if (/you.ve been removed|removed from the meeting|the meeting has ended|you left the meeting|call ended|return to home screen/i.test(t)) return "ended";
    if (/asking to be let in|someone will let you in|waiting for the host|let you in soon/i.test(t)) return "waiting";
    return "unknown";
  },
  async captions() {
    for (let i = 0; i < 3; i++) {
      if ((await vis('[aria-label*="Turn off captions" i]')) || (await vis('[role="region"][aria-label*="aption" i]'))) return true;
      const c = await clickFirst(['[aria-label*="Turn on captions" i]']);
      if (!c) { try { await page.keyboard.press("c"); } catch (e) { /* no keyboard focus */ } }
      await sleep(1500);
    }
    return (await vis('[aria-label*="Turn off captions" i]')) || (await vis('[role="region"][aria-label*="aption" i]'));
  },
  async read() { try { return await page.evaluate(readMeetCaptions); } catch (e) { return null; } },
  async chat(text) {
    const box = 'textarea[aria-label*="Send a message" i], textarea[placeholder*="Send a message" i]';
    if (!(await vis(box))) { await clickFirst(['[aria-label*="Chat with everyone" i]', 'button[aria-label*="chat" i]']); await sleep(900); }
    if (!(await vis(box))) return false;
    const l = page.locator(box).first();
    await l.click();
    await l.fill(text);
    await page.keyboard.press("Enter");
    await sleep(400);
    return true;
  },
  async mic(on) {
    const l = page.locator('[aria-label^="Turn on microphone" i], [aria-label^="Turn off microphone" i]').first();
    if (!(await l.isVisible().catch(() => false))) return false;
    const label = (await l.getAttribute("aria-label").catch(() => "")) || "";
    const muted = /^turn on/i.test(label);
    if (muted === on) { await l.click(); await sleep(300); }
    return true;
  },
  async people() {
    try {
      const btn = page.locator('button[aria-label*="People" i], button[aria-label*="Show everyone" i]').first();
      if (!(await btn.isVisible())) return null;
      const label = ((await btn.innerText().catch(() => "")) + " " + ((await btn.getAttribute("aria-label").catch(() => "")) || "")).trim();
      const m = label.match(/(\d{1,3})/);
      const count = m ? Number(m[1]) : 0;
      let names = [];
      if (CFG.readNames) {
        await btn.click();
        await sleep(900);
        names = await page.evaluate(() => Array.from(document.querySelectorAll('[role="listitem"]')).map((e) => (e.innerText || "").split("\n")[0].trim()).filter(Boolean).slice(0, 60));
      }
      return { count: count, names: names };
    } catch (e) { return null; }
  },
  async leave() { await clickFirst(['[aria-label*="Leave call" i]']); },
};

// ---------------------------------------------------------------- Zoom (web client). Best effort: Zoom changes its page often.
const zoom = {
  async open() {
    const u = new URL(CFG.url);
    const m = u.pathname.match(/\/(?:j|w|wc\/join)\/(\d{8,12})/);
    const target = m ? "https://app.zoom.us/wc/" + m[1] + "/join" + u.search : CFG.url;
    await page.goto(target, { waitUntil: "domcontentloaded", timeout: 45000 });
    await sleep(2500);
    await clickFirst(['text=/Join from your browser/i', 'a:has-text("Join from Your Browser")']);
  },
  async prejoin() {
    for (let i = 0; i < 30; i++) {
      const t = await bodyText();
      if (/invalid meeting id|meeting id is not valid|this meeting link is invalid/i.test(t)) return "fail:Zoom says this meeting link is not valid.";
      if (await vis("#input-for-name")) return "ok";
      await sleep(1000);
    }
    return "ok";
  },
  async join() {
    await fillFirst("#input-for-name", CFG.botName);
    const pwd = new URL(CFG.url).searchParams.get("pwd");
    if (pwd) await fillFirst("#input-for-pwd", pwd);
    const c = await clickFirst(["button.preview-join-button", 'button:has-text("Join")']);
    return c ? "ok" : "fail:I could not find the join button on the Zoom page.";
  },
  async state() {
    const t = await bodyText();
    await clickFirst(['button:has-text("Join Audio by Computer")', 'button:has-text("Computer Audio")', 'button:has-text("Got it")']);
    if (/the host has removed you|you have been removed|this meeting has been ended|meeting has ended|you left the meeting/i.test(t)) return "ended";
    if (/host has denied|request to join was denied|unable to join/i.test(t)) return "denied";
    if (/meeting host will let you in|please wait, the meeting host|waiting room/i.test(t)) return "waiting";
    if (await vis('button[aria-label*="Leave" i], button:has-text("Leave")')) return "in_call";
    return "unknown";
  },
  async captions() {
    await clickFirst(['button[aria-label*="Show Captions" i]', 'button[aria-label*="Captions" i]']);
    await sleep(1200);
    return await vis(".live-transcription-subtitle__box, .live-transcription-subtitle");
  },
  async read() {
    try {
      return await page.evaluate(() => {
        const el = document.querySelector(".live-transcription-subtitle__box, .live-transcription-subtitle");
        if (!el) return null;
        const t = (el.innerText || "").trim();
        return t ? [{ speaker: "Speaker", text: t.replace(/\s+/g, " ") }] : [];
      });
    } catch (e) { return null; }
  },
  async chat(text) {
    const box = 'textarea.chat-box__chat-textarea, textarea[aria-label*="message" i], div[contenteditable="true"][aria-label*="message" i]';
    if (!(await vis(box))) { await clickFirst(['button[aria-label*="chat" i]', 'button:has-text("Chat")']); await sleep(900); }
    if (!(await vis(box))) return false;
    const l = page.locator(box).first();
    await l.click();
    await page.keyboard.type(text);
    await page.keyboard.press("Enter");
    await sleep(400);
    return true;
  },
  async mic(on) {
    const l = page.locator('button[aria-label*="mute my microphone" i], button[aria-label*="unmute my microphone" i], button[aria-label^="Mute" i], button[aria-label^="Unmute" i]').first();
    if (!(await l.isVisible().catch(() => false))) return false;
    const label = (await l.getAttribute("aria-label").catch(() => "")) || "";
    const muted = /unmute/i.test(label);
    if (muted === on) { await l.click(); await sleep(300); }
    return true;
  },
  async people() {
    try {
      const btn = page.locator('button[aria-label*="participants" i]').first();
      if (!(await btn.isVisible())) return null;
      const m = (((await btn.innerText().catch(() => "")) + " " + ((await btn.getAttribute("aria-label").catch(() => "")) || ""))).match(/(\d{1,3})/);
      return { count: m ? Number(m[1]) : 0, names: [] };
    } catch (e) { return null; }
  },
  async leave() {
    await clickFirst(['button:has-text("Leave")', 'button[aria-label*="Leave" i]']);
    await sleep(500);
    await clickFirst(['button:has-text("Leave Meeting")', 'button:has-text("Leave meeting")']);
  },
};

// ---------------------------------------------------------------- Microsoft Teams (web). Best effort: Teams changes its page often.
const teams = {
  async open() {
    await page.goto(CFG.url, { waitUntil: "domcontentloaded", timeout: 45000 });
    await sleep(2500);
    await clickFirst(['button[data-tid="joinOnWeb"]', 'button:has-text("Continue on this browser")', 'a:has-text("Continue on this browser")', 'a:has-text("Join on the web instead")']);
  },
  async prejoin() {
    for (let i = 0; i < 40; i++) {
      if (await vis('input[data-tid="prejoin-display-name-input"], input[placeholder*="name" i]')) return "ok";
      if (await vis('button[data-tid="prejoin-join-button"]')) return "ok";
      await sleep(1000);
    }
    return "ok";
  },
  async join() {
    await fillFirst('input[data-tid="prejoin-display-name-input"], input[placeholder*="name" i]', CFG.botName);
    await clickFirst(['[data-tid="toggle-video"][aria-checked="true"]', 'button[aria-label*="Turn camera off" i]']);
    await clickFirst(['[data-tid="toggle-mute"][aria-checked="false"]', 'button[aria-label*="Mute mic" i]']);
    const c = await clickFirst(['button[data-tid="prejoin-join-button"]', 'button:has-text("Join now")']);
    return c ? "ok" : "fail:I could not find the join button on the Teams page.";
  },
  async state() {
    const t = await bodyText();
    if (await vis('#hangup-button, button[data-tid="hangup-main-btn"], button[aria-label^="Leave" i]')) return "in_call";
    if (/your request to join was declined|couldn.t let you in|declined your request/i.test(t)) return "denied";
    if (/you.ve left the meeting|the meeting has ended|you were removed|meeting ended/i.test(t)) return "ended";
    if (/someone in the meeting should let you in|waiting for someone to let you in|lobby/i.test(t)) return "waiting";
    return "unknown";
  },
  async captions() {
    if (await vis('[data-tid="closed-caption-text"]')) return true;
    try { await page.keyboard.press("Control+Shift+U"); } catch (e) { /* no keyboard focus */ }
    await sleep(1500);
    return await vis('[data-tid="closed-caption-text"], [data-tid="closed-captions-renderer"]');
  },
  async read() {
    try {
      return await page.evaluate(() => {
        const els = Array.from(document.querySelectorAll('[data-tid="closed-caption-text"]'));
        if (!els.length) return null;
        return els.slice(-6).map((el) => {
          const item = el.closest(".ui-chat__item, [data-tid='closed-caption-v2-virtual-list-content'] > div") || el.parentElement;
          const who = item ? item.querySelector('[data-tid="author"]') : null;
          return { speaker: who ? (who.innerText || "").trim() : "Speaker", text: (el.innerText || "").replace(/\s+/g, " ").trim() };
        });
      });
    } catch (e) { return null; }
  },
  async chat(text) {
    const box = 'div[role="textbox"][aria-label*="message" i], [data-tid="ckeditor"]';
    if (!(await vis(box))) { await clickFirst(["#chat-button", 'button[data-tid="chat-button"]', 'button[aria-label^="Chat" i]']); await sleep(900); }
    if (!(await vis(box))) return false;
    const l = page.locator(box).first();
    await l.click();
    await page.keyboard.type(text);
    await page.keyboard.press("Enter");
    await sleep(400);
    return true;
  },
  async mic(on) {
    const l = page.locator('button#microphone-button, button[aria-label^="Mute" i], button[aria-label^="Unmute" i]').first();
    if (!(await l.isVisible().catch(() => false))) return false;
    const label = (await l.getAttribute("aria-label").catch(() => "")) || "";
    const muted = /unmute/i.test(label);
    if (muted === on) { await l.click(); await sleep(300); }
    return true;
  },
  async people() {
    try {
      const btn = page.locator('button#roster-button, button[data-tid="roster-button"], button[aria-label^="People" i]').first();
      if (!(await btn.isVisible())) return null;
      const m = (((await btn.innerText().catch(() => "")) + " " + ((await btn.getAttribute("aria-label").catch(() => "")) || ""))).match(/(\d{1,3})/);
      return { count: m ? Number(m[1]) : 0, names: [] };
    } catch (e) { return null; }
  },
  async leave() { await clickFirst(["#hangup-button", 'button[data-tid="hangup-main-btn"]', 'button[aria-label^="Leave" i]']); },
};

// ---------------------------------------------------------------- a pretend meeting, only for the automatic tests
function fakeAdapter() {
  const script = CFG.fake || {};
  const t0 = now();
  return {
    async open() {},
    async prejoin() { return "ok"; },
    async join() { return script.joinFails ? "fail:" + script.joinFails : "ok"; },
    async state() {
      const el = now() - t0;
      if (script.endAfterMs && el > script.endAfterMs) return "ended";
      return el > (script.admitMs || 200) ? "in_call" : "waiting";
    },
    async captions() { return script.captionsOff ? false : true; },
    async read() {
      const el = now() - t0;
      return (script.captions || []).filter((c) => el >= c.at && el < c.at + (c.dur || 4000)).map((c) => ({ speaker: c.speaker, text: c.text }));
    },
    async chat() { return true; },
    async mic() { return true; },
    async people() { return { count: script.people || 2, names: script.names || [] }; },
    async leave() {},
  };
}

// ---------------------------------------------------------------- speaking
async function speak(c) {
  let via = "chat";
  let ok = false;
  let err = "";
  try {
    if (c.audio && c.audio.b64 && audioOk) {
      const inp = path.join(WORK, "say." + (c.audio.ext === "wav" ? "wav" : "mp3"));
      const out = path.join(WORK, "say.wav");
      fs.writeFileSync(inp, Buffer.from(c.audio.b64, "base64"));
      const r = spawnSync("ffmpeg", ["-loglevel", "error", "-y", "-i", inp, "-ar", "48000", "-ac", "1", out], { timeout: 20000 });
      if (r.status === 0) {
        if (!(await A.mic(true))) throw new Error("no microphone button");
        await sleep(300);
        await new Promise((res) => {
          const p = spawn("paplay", ["--device=bot_mic", out], { stdio: "ignore" });
          p.on("close", res);
          p.on("error", res);
          setTimeout(res, 60000);
        });
        await sleep(300);
        await A.mic(false);
        via = "voice";
        ok = true;
      }
    }
  } catch (e) {
    err = String((e && e.message) || e).slice(0, 150);
    try { await A.mic(false); } catch (e2) { /* ignore */ }
  }
  if (!ok) {
    try {
      for (const part of splitChat(c.text)) { ok = (await A.chat(part)) || ok; await sleep(500); }
      via = "chat";
    } catch (e) { err = String((e && e.message) || e).slice(0, 150); }
  }
  emit({ type: "spoke", id: c.id, ok: ok, via: via, ...(err ? { error: err } : {}) });
}

// ---------------------------------------------------------------- listening to the audio (when the call has no captions)
let sttOn = false;
let sttSeq = 0;
let sttProc = null;
function startStt() {
  if (sttOn || !audioOk) return;
  sttOn = true;
  log("listening to the audio (speech to text)");
  (async () => {
    while (sttOn && !stopping) {
      const f = path.join(WORK, "chunk" + (sttSeq++) + ".ogg");
      const t0 = now();
      await new Promise((res) => {
        const p = spawn("ffmpeg", ["-loglevel", "error", "-y", "-f", "pulse", "-i", "meet_out.monitor", "-t", "20", "-ac", "1", "-ar", "16000", "-c:a", "libopus", "-b:a", "24k", f], { stdio: "ignore" });
        sttProc = p;
        p.on("close", res);
        p.on("error", res);
      });
      try {
        const b = fs.readFileSync(f);
        fs.unlinkSync(f);
        if (b.length > 5000) emit({ type: "audio", seq: sttSeq, mime: "audio/ogg", b64: b.toString("base64"), at: t0 });
      } catch (e) { /* the chunk was empty */ }
    }
  })();
}
function stopStt() { sttOn = false; try { if (sttProc) sttProc.kill("SIGINT"); } catch (e) { /* gone */ } }

// ---------------------------------------------------------------- the meeting
let A = null;
async function handle(c) {
  if (!c || typeof c !== "object") return;
  if (c.type === "speak" || c.type === "chat") { await speak(c); return; }
  if (c.type === "leave") { log("asked to leave: " + (c.why || "")); stopping = true; return; }
  if (c.type === "stt") { if (c.on) startStt(); else stopStt(); return; }
  if (c.type === "caps") { const on = await A.captions(); emit({ type: "caps", on: on }); }
}
async function closeBrowser() {
  try { if (ctx) await Promise.race([ctx.close(), sleep(8000)]); } catch (e) { /* already gone */ }
  ctx = null; page = null;
  sh("pkill -f '[u]ser-data-dir=" + path.join(WORK, "profile") + "' 2>/dev/null; true", 8000);
}
async function launch() {
  const { chromium } = await import("playwright-core");
  const exe = ["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/opt/google/chrome/chrome"].find((p) => fs.existsSync(p));
  if (!exe) throw new Error("Google Chrome is not installed on the computer.");
  const profile = path.join(WORK, "profile");
  const base = ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage", "--disable-gpu", "--use-fake-ui-for-media-stream", "--autoplay-policy=no-user-gesture-required",
    "--disable-blink-features=AutomationControlled", "--no-first-run", "--no-default-browser-check", "--disable-infobars", "--window-size=1280,800", "--lang=en-US"];
  // three ways to start Chrome, from the best to the safest: on the virtual screen, again on a fresh profile, and finally without any screen (headless)
  const modes = [
    { name: "screen", args: base },
    { name: "screen, fresh profile", args: base.concat(["--disable-software-rasterizer"]) },
    { name: "headless", args: base.concat(["--headless=new"]) },
  ];
  let lastErr = null;
  for (let k = 0; k < modes.length; k++) {
    const m = modes[k];
    try {
      sh("pkill -f '[u]ser-data-dir=" + profile + "' 2>/dev/null; true", 8000);
      if (k > 0) {
        log("starting Chrome again (" + m.name + "): " + String((lastErr && lastErr.message) || lastErr).slice(0, 120));
        fs.rmSync(profile, { recursive: true, force: true });
        if (k === 1 && CFG.driver !== "fake") setupDisplay();
        await sleep(1500);
      }
      for (const f of ["SingletonLock", "SingletonSocket", "SingletonCookie"]) { try { fs.rmSync(path.join(profile, f), { force: true }); } catch (e) { /* none */ } }
      ctx = await chromium.launchPersistentContext(profile, {
        executablePath: exe,
        headless: false,
        viewport: { width: 1280, height: 720 },
        args: m.args,
        ignoreDefaultArgs: ["--enable-automation", "--mute-audio"],
        locale: "en-US",
        permissions: ["microphone", "camera"],
        env: process.env,
        timeout: 60000,
      });
      page = ctx.pages()[0] || (await ctx.newPage());
      await page.addInitScript(() => { try { Object.defineProperty(navigator, "webdriver", { get: () => undefined }); } catch (e) { /* ignore */ } });
      log("Chrome started (" + m.name + ")");
      return CFG.platform === "zoom" ? zoom : CFG.platform === "teams" ? teams : meet;
    } catch (e) {
      lastErr = e;
      try { if (ctx) await ctx.close(); } catch (e2) { /* ignore */ }
      ctx = null; page = null;
    }
  }
  throw lastErr || new Error("Chrome did not start");
}
async function shot() { try { if (page) await page.screenshot({ path: path.join(WORK, "last.png") }); } catch (e) { /* ignore */ } }
async function finish(status, note) {
  const debug = logLines.slice(-30).join("\n");
  emit({ type: "status", status: status, note: note || "", debug: status === "failed" ? debug : "" });
  stopStt();
  if (status === "failed") await shot();
  try { if (A && status === "ended") await A.leave(); } catch (e) { /* the call may be gone already */ }
  await drain();
  await sleep(500);
  clearInterval(flusher);
  try { if (ctx) await ctx.close(); } catch (e) { /* ignore */ }
  process.exit(0);
}
process.on("uncaughtException", (e) => { log("crash: " + (e && e.stack)); void finish("failed", "The meeting bot crashed: " + String((e && e.message) || e).slice(0, 160)); });
process.on("unhandledRejection", (e) => { log("rejection: " + e); });

async function run() {
  setTimeout(() => { log("hard time limit"); process.exit(0); }, ((CFG.maxMin || 240) + 5) * 60000);
  emit({ type: "status", status: "joining" });
  if (CFG.driver !== "fake") { setupDisplay(); setupAudio(); }
  emit({ type: "audioDev", ok: audioOk });
  // The bot must get in every time: when Chrome, the page or the join click fails, it closes everything and tries again from the start (up to 3 times).
  const tries = CFG.driver === "fake" ? 1 : 3;
  let failNote = "";
  for (let k = 1; k <= tries; k++) {
    if (k > 1) { log("trying again, attempt " + k + " of " + tries + ": " + failNote); await closeBrowser(); await sleep(3000); if (CFG.driver !== "fake") setupDisplay(); }
    failNote = "";
    try { A = CFG.driver === "fake" ? fakeAdapter() : await launch(); }
    catch (e) { failNote = "Could not start the browser: " + String((e && e.message) || e).slice(0, 200); continue; }
    try { await A.open(); } catch (e) { failNote = "Could not open the meeting page: " + String((e && e.message) || e).slice(0, 160); continue; }
    let r = await A.prejoin();
    if (String(r).startsWith("fail:")) { failNote = String(r).slice(5); continue; }
    r = await A.join();
    if (String(r).startsWith("fail:")) { failNote = String(r).slice(5); continue; }
    break;
  }
  if (failNote) return finish("failed", failNote);

  // waiting for somebody to let the bot in
  const deadline = now() + (CFG.waitMin || 12) * 60000;
  let last = "";
  let inCall = false;
  while (now() < deadline && !stopping) {
    const st = await A.state();
    if (st !== last) { last = st; if (st === "waiting") emit({ type: "status", status: "waiting" }); log("state: " + st); }
    if (st === "in_call") { inCall = true; break; }
    if (st === "denied") return finish("failed", "The host did not let the bot in (the request was denied or nobody answered).");
    if (st === "ended") return finish("failed", "The meeting was already over.");
    while (cmds.length) await handle(cmds.shift());
    await sleep(1500);
  }
  if (stopping && !inCall) return finish("ended", "The bot was told to leave before it got in.");
  if (!inCall) return finish("failed", "Nobody let the bot in within " + (CFG.waitMin || 12) + " minutes.");
  const joinedAt = now();
  emit({ type: "status", status: "in_call" });
  try { await A.mic(false); } catch (e) { /* the microphone starts muted anyway */ }
  let capsOn = await A.captions();
  emit({ type: "caps", on: capsOn });
  if (!capsOn || CFG.transcribe === "audio") startStt();
  log("in the call; captions " + (capsOn ? "on" : "off"));

  let lastCaps = 0, lastSent = 0, lastSig = "", lastState = now(), lastPeople = now() - 12000, lastCapRetry = now();
  let aloneSince = 0, seenText = 0;
  while (!stopping) {
    while (cmds.length) await handle(cmds.shift());
    const t = now();
    if (capsOn && t - lastCaps > 1200) {
      lastCaps = t;
      const rows = (await A.read()) || [];
      const sig = JSON.stringify(rows);
      if (rows.length) seenText++;
      if (sig !== lastSig || t - lastSent > 2000) { lastSig = sig; lastSent = t; emit({ type: "captions", rows: rows }); }
    }
    if (!capsOn && t - lastCapRetry > 60000) {
      lastCapRetry = t;
      capsOn = await A.captions();
      if (capsOn) { emit({ type: "caps", on: true }); if (CFG.transcribe !== "audio") stopStt(); }
    }
    if (!sttOn && audioOk && seenText === 0 && t - joinedAt > 180000) startStt();
    if (t - lastState > 4000) {
      lastState = t;
      const st = await A.state();
      if (st === "ended" || st === "denied") { log("the call is over: " + st); break; }
    }
    if (t - lastPeople > 20000) {
      lastPeople = t;
      const p = await A.people();
      if (p) {
        emit({ type: "people", count: p.count, names: p.names });
        if (p.count > 0 && p.count <= 1) { if (!aloneSince) aloneSince = t; } else aloneSince = 0;
        if (aloneSince && t - aloneSince > (CFG.aloneMin || 3) * 60000) { log("alone in the call"); break; }
      }
    }
    if (t - joinedAt > (CFG.maxMin || 240) * 60000) { log("time limit"); break; }
    if (t - lastOk > 4 * 60000) { log("the app is not answering any more"); break; }
    await sleep(600);
  }
  return finish("ended", "");
}
run().catch((e) => { log("fatal: " + (e && e.stack)); return finish("failed", "The meeting bot failed: " + String((e && e.message) || e).slice(0, 160)); });
`;

/**
 * Run once per meeting on the cloud computer: installs what is missing (Chrome, audio, ffmpeg, Node, the browser driver), then starts the bot. Safe to run again.
 * It reports every step to the app itself (type "setup"), because until the bot program runs nobody else can: a failed install used to leave the meeting on
 * "joining" for ever. On any failure it sends the tail of its own log, so the owner reads the real reason ("could not download Google Chrome ...").
 * Written to the computer as a file: no backtick and no dollar-brace pair in this text (lib/meeting-bot test checks that).
 */
export const SETUP_SH = String.raw`#!/bin/bash
# usage: setup.sh <botId>
H="$HOME/.venus-meet"
mkdir -p "$H"
cd "$H" || exit 1
BOT="$1"
LOG="$H/$BOT.setup.log"
exec >>"$LOG" 2>&1
export DEBIAN_FRONTEND=noninteractive
SUDO="sudo"
SUDOE="sudo -E"
if [ "$(id -u)" = "0" ]; then SUDO=""; SUDOE=""; fi
CFGF="$H/$BOT.json"
EP=$(sed -n 's/.*"endpoint":"\([^"]*\)".*/\1/p' "$CFGF" | head -1)
TK=$(sed -n 's/.*"token":"\([^"]*\)".*/\1/p' "$CFGF" | head -1)

# post <step> [true|false]: tell the app what the setup is doing (a failure also sends the end of the log)
post() {
  local okpart="" tailpart="" t=""
  if [ "$2" = "false" ]; then
    okpart=',"ok":false'
    t=$(tail -n 14 "$LOG" 2>/dev/null | tr -d '"\\\r\t' | tr '\n' '|' | cut -c1-1400)
    tailpart=",\"tail\":\"$t\""
  fi
  [ -n "$EP" ] && curl -sS -m 15 -X POST -H "content-type: application/json" -H "x-venus-meeting: $TK" \
    --data "$(printf '{"botId":"%s","v":"2","events":[{"type":"setup","step":"%s"%s%s}]}' "$BOT" "$1" "$okpart" "$tailpart")" "$EP" >/dev/null 2>&1
  return 0
}
step() { echo "$1" > "$H/$BOT.step"; echo "== $1"; post "$1"; }
HB=""
fail() { echo "FAILED: $1"; [ -n "$HB" ] && kill "$HB" 2>/dev/null; post "$1" false; exit 1; }

step "starting the setup"
# while a long install runs, say every 20 s that the script is alive
( while true; do sleep 20; post "$(cat "$H/$BOT.step" 2>/dev/null)"; done ) &
HB=$!

need=""
command -v google-chrome >/dev/null 2>&1 || need="$need chrome"
{ command -v pactl >/dev/null 2>&1 && command -v paplay >/dev/null 2>&1; } || need="$need pulse"
command -v ffmpeg >/dev/null 2>&1 || need="$need ffmpeg"
command -v Xvfb >/dev/null 2>&1 || need="$need xvfb"
command -v node >/dev/null 2>&1 || need="$need node"
if [ -n "$need" ]; then
  step "installing:$need (first time only, 2-4 minutes)"
  echo 'DPkg::Lock::Timeout "900";' | $SUDO tee /etc/apt/apt.conf.d/99locktimeout >/dev/null
  $SUDO apt-get update -y || echo "apt-get update had errors, going on"
  case "$need" in *chrome*)
    step "downloading Google Chrome"
    curl -fsSL --retry 3 -o /tmp/chrome.deb https://dl.google.com/linux/direct/google-chrome-stable_current_amd64.deb || fail "could not download Google Chrome (no internet to dl.google.com?)"
    step "installing Google Chrome"
    $SUDO apt-get install -y /tmp/chrome.deb || $SUDO apt-get -f install -y
    command -v google-chrome >/dev/null 2>&1 || fail "Google Chrome did not install"
  ;; esac
  case "$need" in *xvfb*)
    step "installing the virtual screen"
    $SUDO apt-get install -y xvfb
    command -v Xvfb >/dev/null 2>&1 || fail "the virtual screen (xvfb) did not install"
  ;; esac
  case "$need" in *node*)
    step "installing Node"
    curl -fsSL https://deb.nodesource.com/setup_22.x | $SUDOE bash - && $SUDO apt-get install -y nodejs
    command -v node >/dev/null 2>&1 || fail "Node did not install"
  ;; esac
  # audio is optional: without it the bot still joins, reads the captions and writes in the meeting chat
  case "$need" in *pulse*) step "installing audio"; $SUDO apt-get install -y pulseaudio pulseaudio-utils || echo "audio did not install (continuing without voice)" ;; esac
  case "$need" in *ffmpeg*) step "installing ffmpeg"; $SUDO apt-get install -y ffmpeg || echo "ffmpeg did not install (continuing)" ;; esac
fi
if [ ! -d "$H/node_modules/playwright-core" ]; then
  if [ -d /home/user/runner/node_modules/playwright-core ]; then
    ln -sfn /home/user/runner/node_modules "$H/node_modules"
  else
    step "installing the browser driver"
    [ -f package.json ] || echo '{"name":"venus-meet","private":true,"type":"module"}' > package.json
    npm i playwright-core@1.49.1 --no-audit --no-fund --silent || fail "could not install the browser driver (npm)"
  fi
fi
[ -d "$H/node_modules/playwright-core" ] || fail "the browser driver (playwright-core) is missing"

step "starting the bot program"
nohup node "$H/runner.mjs" "$H/$BOT.json" >>"$H/$BOT.runner.log" 2>&1 &
RP=$!
sleep 10
if ! kill -0 "$RP" 2>/dev/null; then
  echo "--- the bot program ended within 10 seconds, its log:"
  tail -n 12 "$H/$BOT.runner.log" 2>/dev/null
  fail "the bot program stopped right after it started"
fi
kill "$HB" 2>/dev/null
echo "setup done"
`;
