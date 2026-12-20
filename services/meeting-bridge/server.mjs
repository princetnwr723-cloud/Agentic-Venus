// The meeting bridge. MeetingBaaS keeps the bot in the call; while the call runs the bot opens two WebSockets to this server:
//
//   /out/<botId>/<key>  the bot sends the live transcript here (streaming_config.mode "transcription", output_url).
//   /in/<botId>/<key>   the bot reads audio from here and plays it into the call (streaming_config.input_url): raw 16-bit PCM, mono, 24 kHz.
//
// The bridge has no secrets of the agent. It forwards the finished lines of the transcript to the app (POST <APP_URL>/api/meetings/bot) every second or two
// and gets back what the agent says next (an mp3 or wav). It turns that into PCM with ffmpeg and plays it in real time. The key in the address is the key of
// that one meeting (an HMAC of the meeting id with MEETING_BOT_SECRET), so a stranger cannot open a stream for a meeting.
//
// Needs: Node 20+, ffmpeg on the PATH, a public wss:// address (any host that can run a Node process: Fly, Railway, Render, a VPS behind Caddy).
// Env: APP_URL (https address of the app), MEETING_BOT_SECRET (the same value as in the app, or ROUTINE_RUNNER_SECRET), PORT.
import http from "node:http";
import { createHmac, timingSafeEqual } from "node:crypto";
import { spawn } from "node:child_process";
import { pathToFileURL } from "node:url";
import { WebSocketServer } from "ws";

export const HZ = 24_000;                        // must be the same as AUDIO_HZ in lib/meetingbaas.ts
const CHUNK_MS = 100;                            // MeetingBaaS wants steady 20-100 ms pieces
const CHUNK_BYTES = (HZ / 1000) * CHUNK_MS * 2;  // 16-bit mono
const MAX_QUEUE_BYTES = HZ * 2 * 90;             // never more than 90 seconds of speech waiting

/** Same key as botToken() in lib/meetings-core.ts. */
export function botToken(secret, botId) {
  if (!secret || !botId) return "";
  return createHmac("sha256", secret).update("agentic-venus-meeting-bot-v2:" + botId).digest("hex").slice(0, 48);
}
function keyOk(secret, botId, token) {
  const a = Buffer.from(botToken(secret, botId)), b = Buffer.from(String(token ?? ""));
  return a.length > 0 && a.length === b.length && timingSafeEqual(a, b);
}

/** mp3 / wav bytes -> raw 16-bit mono PCM at HZ. */
export function toPcm(bytes, ffmpeg = "ffmpeg", hz = HZ) {
  return new Promise((resolve, reject) => {
    const p = spawn(ffmpeg, ["-hide_banner", "-loglevel", "error", "-i", "pipe:0", "-f", "s16le", "-ar", String(hz), "-ac", "1", "pipe:1"], { stdio: ["pipe", "pipe", "pipe"] });
    const out = [], err = [];
    const timer = setTimeout(() => { p.kill("SIGKILL"); reject(new Error("ffmpeg took too long")); }, 30_000);
    p.stdout.on("data", (d) => out.push(d));
    p.stderr.on("data", (d) => err.push(d));
    p.on("error", (e) => { clearTimeout(timer); reject(e); });
    p.on("close", (code) => { clearTimeout(timer); const buf = Buffer.concat(out); code === 0 && buf.length ? resolve(buf) : reject(new Error(`ffmpeg failed (${code}): ${Buffer.concat(err).toString().slice(0, 160)}`)); });
    p.stdin.on("error", () => {});
    p.stdin.end(bytes);
  });
}

const PATH_RE = /^\/(out|in)\/(m_[A-Za-z0-9_]{4,40})\/([a-f0-9]{48})$/;

export function createBridge({ appUrl, secret, pollMs = 1500, lingerMs = 60_000, ffmpeg = "ffmpeg", log = () => {} }) {
  const sessions = new Map();
  const wssOut = new WebSocketServer({ noServer: true, maxPayload: 1 << 20 });
  const wssIn = new WebSocketServer({ noServer: true, maxPayload: 1 << 16 });

  function session(botId, token) {
    let s = sessions.get(botId);
    if (s) return s;
    s = { botId, token, out: null, inn: null, lines: [], extra: [], startMs: 0, pcm: Buffer.alloc(0), queue: [], seenLines: new Set(), decodeChain: Promise.resolve(), sentStream: "", goneAt: 0, ended: false, stopping: false, busy: false, poll: null, play: null };
    s.poll = setInterval(() => tick(s).catch(() => {}), pollMs);
    s.play = setInterval(() => pump(s), CHUNK_MS);
    sessions.set(botId, s);
    log("session", botId);
    return s;
  }
  function end(s, why) {
    if (s.ended) return;
    s.ended = true;
    clearInterval(s.poll); clearInterval(s.play);
    for (const w of [s.out, s.inn]) { try { w?.close(1000, why); } catch { /* already closed */ } }
    sessions.delete(s.botId);
    log("end", s.botId, why);
  }
  /** one 100 ms piece of the queued voice, in real time. "spoke ok" is reported only
   *  after the last piece was actually sent into the call, never at decode time. */
  function pump(s) {
    if (!s.queue.length || !s.inn || s.inn.readyState !== 1) return;
    const seg = s.queue[0];
    const n = Math.min(CHUNK_BYTES, seg.pcm.length);
    const piece = seg.pcm.subarray(0, n);
    try { s.inn.send(piece); } catch { return; /* keep the segment; the bot may reconnect */ }
    seg.pcm = seg.pcm.subarray(n);
    s.pcm = s.pcm.subarray(Math.min(n, s.pcm.length));
    if (!seg.pcm.length) {
      s.queue.shift();
      s.extra.push({ type: "spoke", id: seg.id, ok: true });
    }
    if (s.stopping && !s.queue.length) setTimeout(() => end(s, "meeting over"), 500); // the last sentence is played to the end before the streams close
  }
  function speak(s, cmd) {
    const audio = cmd?.audio;
    if (!audio || typeof audio.b64 !== "string") return;
    const id = String(cmd.id ?? "");
    s.decodeChain = s.decodeChain.then(async () => {
      try {
        if (s.ended) throw new Error("the meeting stream is closed");
        if (!s.inn || s.inn.readyState !== 1) throw new Error("the voice stream into the call is not connected");
        const pcm = await toPcm(Buffer.from(audio.b64, "base64"), ffmpeg);
        if (s.pcm.length + pcm.length > MAX_QUEUE_BYTES) throw new Error("too much speech is already queued");
        s.pcm = Buffer.concat([s.pcm, pcm]);
        s.queue.push({ id, pcm });
        // ok is pushed by pump() once the audio has really been sent
      } catch (e) { s.extra.push({ type: "spoke", id, ok: false, error: String(e?.message ?? e).slice(0, 180) }); }
    });
  }
  async function tick(s) {
    if (s.ended || s.busy) return;
    if (s.stopping && !s.lines.length && !s.extra.length) return; // still flush late lines / spoke reports
    if (!s.out && !s.inn) { if (!s.goneAt) s.goneAt = Date.now(); if (Date.now() - s.goneAt > lingerMs && !s.lines.length) return end(s, "streams closed"); } else s.goneAt = 0;
    s.busy = true;
    const lines = s.lines.splice(0, 40), extra = s.extra.splice(0);
    try {
      const events = [];
      if (lines.length) events.push({ type: "lines", rows: lines });
      const st = `${Boolean(s.out)}/${Boolean(s.inn && s.inn.readyState === 1)}`;
      if (st !== s.sentStream) { events.push({ type: "stream", out: Boolean(s.out), in: Boolean(s.inn && s.inn.readyState === 1) }); }
      events.push(...extra);
      const r = await fetch(`${appUrl}/api/meetings/bot`, {
        method: "POST", headers: { "content-type": "application/json", "x-venus-meeting": s.token },
        body: JSON.stringify({ botId: s.botId, events }), signal: AbortSignal.timeout(10_000),
      });
      if (r.status === 403 || r.status === 404) return end(s, "app says stop");
      if (!r.ok) throw new Error(`app answered ${r.status}`);
      s.sentStream = st;
      const j = await r.json().catch(() => ({}));
      for (const c of Array.isArray(j.commands) ? j.commands : []) if (c?.type === "speak") speak(s, c);
      if (j.stop) { await s.decodeChain.catch(() => {}); s.stopping = true; if (!s.lines.length && !s.extra.length && (!s.queue.length || !s.inn)) end(s, "meeting over"); }
    } catch (e) {
      // the app was not reachable: keep what was said and try again with the next tick
      s.lines.unshift(...lines); s.extra.unshift(...extra);
      if (s.lines.length > 2000) s.lines.splice(0, s.lines.length - 2000);
      log("post failed", s.botId, String(e?.message ?? e));
    } finally { s.busy = false; }
  }

  function onOut(s, ws) {
    s.out?.close(1000, "replaced"); s.out = ws;
    ws.on("message", (data, isBinary) => {
      if (isBinary) return;
      let j; try { j = JSON.parse(String(data)); } catch { return; }
      if (j && typeof j === "object" && !Array.isArray(j) && Number(j.start_time) > 1e12) s.startMs = Number(j.start_time); // the handshake
      if (j?.event === "transcript.segment" && j.data?.isFinal === true) {
        const text = String(j.data.text ?? "").replace(/\s+/g, " ").trim();
        if (!text) return;
        const u = Number(j.data.utteranceStart);
        let at = Date.now();
        if (s.startMs && Number.isFinite(u) && u >= 0) { const guess = s.startMs + (u < 1e6 ? u * 1000 : u); if (guess > at - 10 * 60_000 && guess <= at + 5000) at = Math.round(guess); }
        const row = { speaker: String(j.data.speaker?.name ?? "Speaker").slice(0, 80) || "Speaker", text: text.slice(0, 2000), at };
        const key = JSON.stringify([row.speaker, row.text, row.at]);
        if (!s.seenLines.has(key)) { // a reconnect can resend the same final segment
          s.seenLines.add(key);
          if (s.seenLines.size > 2000) s.seenLines.delete(s.seenLines.values().next().value);
          s.lines.push(row);
        }
      }
    });
    ws.on("close", () => { if (s.out === ws) s.out = null; });
    ws.on("error", () => {});
  }
  function onIn(s, ws) {
    s.inn?.close(1000, "replaced"); s.inn = ws;
    ws.on("close", () => { if (s.inn === ws) s.inn = null; });
    ws.on("error", () => {});
    ws.on("message", () => {});
  }

  const server = http.createServer((req, res) => {
    if (req.url === "/" || req.url === "/health") { res.writeHead(200, { "content-type": "text/plain" }); res.end("ok"); return; }
    res.writeHead(404); res.end();
  });
  server.on("upgrade", (req, socket, head) => {
    const m = PATH_RE.exec(String(req.url ?? "").split("?")[0]);
    if (!m || !keyOk(secret, m[2], m[3])) { socket.write("HTTP/1.1 403 Forbidden\r\n\r\n"); socket.destroy(); return; }
    if (!sessions.has(m[2]) && sessions.size >= 200) { socket.write("HTTP/1.1 503 Busy\r\n\r\n"); socket.destroy(); return; }
    const kind = m[1];
    (kind === "out" ? wssOut : wssIn).handleUpgrade(req, socket, head, (ws) => {
      const s = session(m[2], m[3]);
      kind === "out" ? onOut(s, ws) : onIn(s, ws);
    });
  });
  return {
    server, sessions,
    close: () => new Promise((resolve) => { for (const s of [...sessions.values()]) end(s, "shutdown"); wssOut.close(); wssIn.close(); server.close(() => resolve()); }),
  };
}

// ---------------------------------------------------------------- run it
if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const appUrl = String(process.env.APP_URL ?? "").replace(/\/+$/, "");
  const secret = String(process.env.MEETING_BOT_SECRET || process.env.ROUTINE_RUNNER_SECRET || "").trim();
  if (!/^https:\/\//.test(appUrl)) { console.error("Set APP_URL to the https address of the app."); process.exit(1); }
  if (secret.length < 16) { console.error("Set MEETING_BOT_SECRET (the same value as in the app, at least 16 characters)."); process.exit(1); }
  const bridge = createBridge({ appUrl, secret, log: (...a) => console.log(new Date().toISOString(), ...a) });
  const port = Number(process.env.PORT) || 8080;
  bridge.server.listen(port, () => console.log(`meeting bridge listening on :${port}, app ${appUrl}`));
  for (const sig of ["SIGTERM", "SIGINT"]) process.on(sig, () => bridge.close().then(() => process.exit(0)));
}
