// MeetingBaaS: the request that sends the bot, the meaning of its states, the transcript file, and the bridge (run for real against a pretend app and a pretend bot).
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { spawnSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";
import { buildCreateBody, botNameFor, mapStatus, failureReason, safeFileUrl, bridgeBase, createBot, botStatus, leaveBot, AUDIO_HZ } from "../../lib/meetingbaas.ts";
import { botToken } from "../../lib/meetings-core.ts";

const read = (f) => readFileSync(new URL("../../" + f, import.meta.url), "utf8");
const args = { meetingUrl: "https://meet.google.com/abc-defg-hij", botName: "Venus (AI assistant of Rahul)", entryMessage: "Hi everyone, I am Venus.", botId: "m_abc123", token: "t".repeat(48), callbackUrl: "https://app.test/api/meetings/baas", live: true, bridge: "wss://bridge.test" };

test("the request: live stream to the bridge, one key per meeting, a callback that returns our meeting id", () => {
  const b = buildCreateBody(args);
  assert.equal(b.bot_name, args.botName);
  assert.equal(b.meeting_url, args.meetingUrl);
  assert.equal(b.entry_message, "Hi everyone, I am Venus.");
  assert.deepEqual(b.extra, { meeting: "m_abc123" });
  assert.equal(b.streaming_enabled, true);
  assert.equal(b.streaming_config.mode, "transcription");
  assert.equal(b.streaming_config.output_url, `wss://bridge.test/out/m_abc123/${"t".repeat(48)}`);
  assert.equal(b.streaming_config.input_url, `wss://bridge.test/in/m_abc123/${"t".repeat(48)}`);
  assert.equal(b.streaming_config.audio_frequency, AUDIO_HZ);
  assert.equal(b.callback_enabled, true);
  assert.deepEqual(b.callback_config, { url: args.callbackUrl, method: "POST", secret: "t".repeat(48) });
  assert.equal(b.transcription_enabled, false);
});
test("the request without the bridge: a recorder that is transcribed afterwards, no stream", () => {
  const b = buildCreateBody({ ...args, live: false, bridge: "" });
  assert.equal(b.streaming_enabled, undefined);
  assert.equal(b.transcription_enabled, true);
  assert.ok(b.transcription_config.provider);
  assert.equal(b.callback_enabled, true);
});
test("the request follows the MeetingBaaS limits: timeouts inside their ranges, anonymous guest fallback, Teams name of at most 50 plain characters", () => {
  const b = buildCreateBody(args);
  const t = b.timeout_config;
  assert.ok(t.waiting_room_timeout >= 120 && t.waiting_room_timeout <= 1800);
  assert.ok(t.no_one_joined_timeout >= 120 && t.no_one_joined_timeout <= 1800);
  assert.ok(t.silence_timeout >= 300 && t.silence_timeout <= 3600);
  assert.ok(t.everyone_left_timeout >= 10 && t.everyone_left_timeout <= 1800);
  assert.ok(t.max_recording_duration >= 7200 && t.max_recording_duration <= 43200);
  assert.ok(b.entry_message.length <= 4096);
  assert.deepEqual(b.meet_config, { fallback: "anonymous" });
  assert.deepEqual(b.teams_config, { fallback: "anonymous" });
  const long = "Venus (AI assistant of Rahul Kumar Sharma-Verma, Esq.) <b>";
  assert.equal(botNameFor("meet", long), long);
  const teams = botNameFor("teams", long);
  assert.ok(teams.length <= 50 && !/[()<>,]/.test(teams), teams);
  assert.equal(buildCreateBody({ ...args, platform: "teams", botName: long }).bot_name, teams);
  assert.equal(botNameFor("teams", "!!!"), "AI assistant");
});
test("no https address for the callback: the bot is still sent, without a callback", () => {
  for (const url of ["", "http://app.test/api/meetings/baas"]) {
    const b = buildCreateBody({ ...args, callbackUrl: url });
    assert.equal(b.callback_enabled, false);
    assert.equal(b.callback_config, undefined);
    assert.equal(b.meeting_url, args.meetingUrl);
  }
});

test("the bridge address must be a wss:// address", () => {
  const was = process.env.MEETING_BRIDGE_URL;
  try {
    process.env.MEETING_BRIDGE_URL = "wss://bridge.example.com/";
    assert.equal(bridgeBase(), "wss://bridge.example.com");
    for (const bad of ["ws://bridge.example.com", "https://bridge.example.com", "bridge.example.com", "wss://", ""]) { process.env.MEETING_BRIDGE_URL = bad; assert.equal(bridgeBase(), "", bad); }
  } finally { was === undefined ? delete process.env.MEETING_BRIDGE_URL : (process.env.MEETING_BRIDGE_URL = was); }
});

test("states: where the bot is, in our words; an unknown state is 'still on its way'", () => {
  for (const [c, s] of [["queued", "joining"], ["joining_call", "joining"], ["in_waiting_room", "waiting"], ["in_waiting_for_host", "waiting"], ["in_call_recording", "in_call"], ["in_call_not_recording", "in_call"],
    ["call_ended", "ended"], ["completed", "ended"], ["api_request_stop", "ended"], ["bot_removed", "ended"], ["transcribing", "ended"],
    ["bot_rejected", "failed"], ["waiting_room_timeout", "failed"], ["invalid_meeting_url", "failed"], ["meeting_error", "failed"], ["failed", "failed"], ["MEET_LOGIN_REQUIRED", "failed"],
    ["something_new", "joining"], ["", "joining"], [undefined, "joining"]]) assert.equal(mapStatus(c).status, s, String(c));
  assert.match(mapStatus("bot_rejected").note, /host did not let the bot in/);
  assert.match(mapStatus("MEET_LOGIN_REQUIRED").note, /sign in/);
  assert.equal(mapStatus("in_call_recording").note, undefined);
  assert.match(failureReason("INSUFFICIENT_TOKENS"), /no credits/);
  assert.equal(failureReason("WEIRD", "it broke"), "it broke");
});

test("the transcript file of MeetingBaaS is only fetched from a plain public https address", () => {
  assert.ok(safeFileUrl("https://bucket.s3.amazonaws.com/x/transcription.json?X-Amz-Signature=abc"));
  for (const bad of ["http://a.com/x", "https://localhost/x", "https://127.0.0.1/x", "https://10.0.0.5/x", "https://[::1]/x", "https://user:pw@a.com/x", "https://intranet/x", "https://svc.internal/x", "file:///etc/passwd", "", null]) assert.equal(safeFileUrl(bad), null, String(bad));
});

// ---------------------------------------------------------------- the API calls against a pretend MeetingBaaS
async function pretendBaas(handler) {
  const seen = [];
  const srv = http.createServer((req, res) => {
    let b = ""; req.on("data", (d) => (b += d));
    req.on("end", () => { const body = b ? JSON.parse(b) : null; seen.push({ method: req.method, url: req.url, key: req.headers["x-meeting-baas-api-key"], body }); const r = handler(req, body, seen.length); res.writeHead(r.status, { "content-type": "application/json" }); res.end(JSON.stringify(r.json)); });
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  process.env.MEETINGBAAS_API_URL = `http://127.0.0.1:${srv.address().port}`;
  process.env.MEETINGBAAS_API_KEY = "mb-test-key";
  return { seen, close: () => new Promise((r) => srv.close(r)) };
}
test("send, status and leave use the v2 endpoints with the API key", async () => {
  const mb = await pretendBaas((req) => req.url === "/v2/bots" ? { status: 200, json: { success: true, data: { bot_id: "baas-1" } } } : req.url.endsWith("/status") ? { status: 200, json: { success: true, data: { bot_id: "baas-1", status: "in_call_recording" } } } : { status: 200, json: { success: true, data: { message: "ok" } } });
  try {
    const made = await createBot({ ...args });
    assert.deepEqual(made, { baasBotId: "baas-1", live: true });
    assert.equal((await botStatus("baas-1")).status, "in_call");
    await leaveBot("baas-1");
    assert.deepEqual(mb.seen.map((x) => `${x.method} ${x.url}`), ["POST /v2/bots", "GET /v2/bots/baas-1/status", "POST /v2/bots/baas-1/leave"]);
    assert.ok(mb.seen.every((x) => x.key === "mb-test-key"));
  } finally { await mb.close(); }
});
test("if MeetingBaaS refuses the live stream settings, the bot is sent again as a recorder", async () => {
  const mb = await pretendBaas((_req, body, n) => n === 1 ? { status: 422, json: { message: "streaming_config invalid" } } : { status: 200, json: { success: true, data: { bot_id: "baas-2" } } });
  try {
    const made = await createBot({ ...args });
    assert.deepEqual(made, { baasBotId: "baas-2", live: false });
    assert.equal(mb.seen[0].body.streaming_enabled, true);
    assert.equal(mb.seen[1].body.streaming_enabled, undefined);
  } finally { await mb.close(); }
});
test("a refused key or a full account is said in plain words", async () => {
  let mb = await pretendBaas(() => ({ status: 401, json: { message: "bad key" } }));
  try { await assert.rejects(createBot({ ...args, live: false, bridge: "" }), /refused the API key/); } finally { await mb.close(); }
  mb = await pretendBaas(() => ({ status: 402, json: { message: "no credits left" } }));
  try { await assert.rejects(createBot({ ...args, live: false, bridge: "" }), /no credits left/); } finally { await mb.close(); }
});

// ---------------------------------------------------------------- the bridge, for real: a pretend bot opens both streams, a pretend app answers
const hasFfmpeg = spawnSync("ffmpeg", ["-version"]).status === 0;
const hasWs = existsSync(new URL("../../services/meeting-bridge/node_modules/ws", import.meta.url)) || existsSync(new URL("../../node_modules/ws", import.meta.url));
test("bridge: live lines go to the app, the voice from the app is played into the call as PCM", { skip: !hasFfmpeg || !hasWs ? "needs ffmpeg and the ws package (npm install in services/meeting-bridge)" : false }, async () => {
  const { createBridge, HZ } = await import("../../services/meeting-bridge/server.mjs");
  const { WebSocket } = await import("../../services/meeting-bridge/node_modules/ws/wrapper.mjs").catch(() => import("ws"));
  const secret = "s".repeat(32), botId = "m_bridge1", key = botToken(secret, botId);
  // one second of a 440 Hz tone as a wav file, made by ffmpeg
  const wav = spawnSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "sine=frequency=440:duration=1", "-ar", "16000", "-ac", "1", "-f", "wav", "pipe:1"], { maxBuffer: 10_000_000 }).stdout;
  assert.ok(wav.length > 1000);

  const posts = [];
  let sentSpeak = false;
  const app = http.createServer((req, res) => {
    let b = ""; req.on("data", (d) => (b += d));
    req.on("end", () => {
      const j = JSON.parse(b); posts.push({ token: req.headers["x-venus-meeting"], ...j });
      const out = { ok: true, commands: [] };
      if (j.events.some((e) => e.type === "lines") && !sentSpeak) { sentSpeak = true; out.commands.push({ id: "c1", type: "speak", text: "Sure.", audio: { b64: wav.toString("base64"), ext: "wav" } }); }
      if (j.events.some((e) => e.type === "spoke")) out.stop = true;
      res.setHeader("content-type", "application/json"); res.end(JSON.stringify(out));
    });
  });
  await new Promise((r) => app.listen(0, "127.0.0.1", r));
  const bridge = createBridge({ appUrl: `http://127.0.0.1:${app.address().port}`, secret, pollMs: 150 });
  await new Promise((r) => bridge.server.listen(0, "127.0.0.1", r));
  const base = `ws://127.0.0.1:${bridge.server.address().port}`;

  try {
    // a wrong key or a wrong path is refused
    for (const path of [`/out/${botId}/${"0".repeat(48)}`, `/out/${botId}/short`, `/other/${botId}/${key}`]) {
      const bad = new WebSocket(base + path);
      await new Promise((r) => { bad.on("error", r); bad.on("unexpected-response", r); bad.on("close", r); });
      assert.notEqual(bad.readyState, 1, path);
    }
    const inWs = new WebSocket(`${base}/in/${botId}/${key}`);
    const outWs = new WebSocket(`${base}/out/${botId}/${key}`);
    await Promise.all([inWs, outWs].map((w) => new Promise((r, e) => { w.on("open", r); w.on("error", e); })));
    const pcm = [];
    inWs.on("message", (d, isBinary) => { if (isBinary) pcm.push(Buffer.from(d)); });
    const t0 = Date.now();
    outWs.send(JSON.stringify({ protocol_version: 1, bot_id: "baas-1", offset: 0, sample_rate: 24000, start_time: t0 - 5000 }));
    outWs.send(JSON.stringify({ event: "session.started", bot_id: "baas-1", data: {} }));
    outWs.send(JSON.stringify({ event: "transcript.segment", bot_id: "baas-1", data: { text: "half a sentence", isFinal: false, speaker: { name: "Priya", id: "1" } } }));
    outWs.send(JSON.stringify({ event: "transcript.segment", bot_id: "baas-1", data: { text: "Venus, can you share the status?", isFinal: true, utteranceStart: 2.5, speaker: { name: "Priya", id: "1" } } }));
    outWs.send(Buffer.from([1, 2, 3])); // binary is ignored

    for (let i = 0; i < 80 && !posts.some((p) => p.events.some((e) => e.type === "spoke")); i++) await new Promise((r) => setTimeout(r, 100));
    // the lines reached the app (only the final one), with the speaker and a sensible time, and the right key
    const lines = posts.flatMap((p) => p.events).filter((e) => e.type === "lines").flatMap((e) => e.rows);
    assert.equal(lines.length, 1);
    assert.equal(lines[0].speaker, "Priya");
    assert.equal(lines[0].text, "Venus, can you share the status?");
    assert.ok(Math.abs(lines[0].at - (t0 - 5000 + 2500)) < 50, "time = start of the call + utterance start");
    assert.ok(posts.every((p) => p.token === key && p.botId === botId));
    assert.ok(posts.flatMap((p) => p.events).some((e) => e.type === "stream" && e.out === true && e.in === true), "the app is told that both streams are connected");
    // the voice came back as ~1 s of 24 kHz 16-bit mono, in pieces of 100 ms
    for (let i = 0; i < 40 && pcm.reduce((n, b) => n + b.length, 0) < HZ * 2 * 0.95; i++) await new Promise((r) => setTimeout(r, 100));
    const total = pcm.reduce((n, b) => n + b.length, 0);
    assert.ok(total > HZ * 2 * 0.9 && total < HZ * 2 * 1.2, `about one second of audio, got ${total} bytes`);
    assert.ok(pcm.every((b) => b.length <= (HZ / 1000) * 100 * 2), "pieces of at most 100 ms");
    const all = Buffer.concat(pcm);
    let peak = 0; for (let i = 0; i + 1 < all.length; i += 2) peak = Math.max(peak, Math.abs(all.readInt16LE(i)));
    assert.ok(peak > 3000, "it is a real tone, not silence");
    // the app said stop (after the voice was handed over): the bridge played everything first, and now closes the streams
    for (let i = 0; i < 30 && bridge.sessions.size; i++) await new Promise((r) => setTimeout(r, 100));
    assert.equal(bridge.sessions.size, 0);
  } finally { await bridge.close(); await new Promise((r) => app.close(r)); }
});

test("wiring: the app has no own bot any more, MeetingBaaS is the only platform", () => {
  const server = read("lib/meetings-server.ts");
  assert.match(server, /from "@\/lib\/meetingbaas"/);
  assert.ok(!existsSync(new URL("../../lib/meeting-runner.ts", import.meta.url)), "the own bot (Chrome on a cloud computer) is gone");
  assert.match(read("app/api/meetings/baas/route.ts"), /x-mb-secret/);
  assert.match(read(".env.example"), /MEETINGBAAS_API_KEY/);
  assert.match(read(".env.example"), /MEETING_BRIDGE_URL/);
});
