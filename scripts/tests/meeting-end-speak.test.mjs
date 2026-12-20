// Meeting end + speaking honesty: the 20 Dec bug (meeting cut, panel stuck LIVE, Summarise silent,
// "talk for me" claimed while the bridge was never set up).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { emptyCallReason, transcriptState, voiceReady, MSG } from "../../lib/meetings-core.ts";
import { buildCreateBody, mapStatus } from "../../lib/meetingbaas.ts";

const read = (f) => readFileSync(new URL("../../" + f, import.meta.url), "utf8");
const args = { meetingUrl: "https://meet.google.com/abc-defg-hij", botName: "Venus", entryMessage: "Hi", botId: "m_abc", token: "t".repeat(48), callbackUrl: "https://app.test/api/meetings/baas", live: false, bridge: "" };

test("empty-call watchdog: short meeting cut early ends, a heard meeting never does", () => {
  const joinedAt = 1_000_000_000_000;
  const base = { status: "in_call", joinedAt, segCount: 0 };
  assert.equal(emptyCallReason(base, joinedAt + 3 * 60_000), ""); // still in the call at 3:21, not yet proof
  assert.match(emptyCallReason(base, joinedAt + 6 * 60_000), /looks over/);
  assert.equal(emptyCallReason({ ...base, segCount: 3 }, joinedAt + 30 * 60_000), ""); // somebody was heard
  assert.equal(emptyCallReason({ ...base, peopleCount: 4 }, joinedAt + 30 * 60_000), ""); // people still there
  assert.equal(emptyCallReason({ ...base, status: "ended" }, joinedAt + 30 * 60_000), "");
});

test("speaking is only ready with the live bridge, and the setup message names the exact steps", () => {
  assert.equal(voiceReady({ live: true }), true);
  assert.equal(voiceReady({ live: false }), false);
  assert.equal(voiceReady({}), false);
  const msg = MSG.speakNotSetUp("Google Meet");
  assert.match(msg, /Speaking is not set up yet/);
  assert.match(msg, /MEETING_BRIDGE_URL/);
  assert.match(msg, /MEETING_BOT_SECRET/);
  assert.match(msg, /Settings > Voice/);
  assert.doesNotMatch(MSG.modeSpeak("x"), /baat karunga/); // product copy is English
});

test("transcript state is said plainly: live, after the call, or not receiving", () => {
  assert.equal(transcriptState({ live: false }).kind, "after_call");
  assert.match(transcriptState({ live: false }).label, /after the call/);
  assert.equal(transcriptState({ live: true, capsOn: true, segCount: 5 }).kind, "live");
  assert.equal(transcriptState({ live: true, capsOn: false }).kind, "not_receiving");
  assert.match(transcriptState({ live: true, capsOn: false }).label, /host allowed recording/);
});

test("bot leaves quickly after everyone goes; no hour of silence in an empty room", () => {
  const t = buildCreateBody(args).timeout_config;
  assert.equal(t.everyone_left_timeout, 15);
  assert.equal(t.silence_timeout, 600);
  for (const c of ["awaiting_reconciliation", "call_ended", "ALL_PARTICIPANTS_LEFT", "bot_left"]) assert.equal(mapStatus(c).status, "ended", c);
});

test("server: speak mode without the bridge never claims talking, chat fallback is real", () => {
  const s = read("lib/meetings-server.ts");
  assert.match(s, /mode === "speak" && !voiceReady\(m\)/);
  assert.match(s, /sendChatMessage\(m\.baasBotId/);
  assert.match(s, /Speaking is not set up yet, so I did not say it out loud/);
  assert.doesNotMatch(s, /return `Said in/); // never claim spoken before the bridge ack
  assert.match(s, /lastSpokeOkAt/);
});

test("server: summary always comes — transcript fetched directly, 0 lines still summarised", () => {
  const s = read("lib/meetings-server.ts");
  assert.match(s, /botArtifacts\(m\.baasBotId\)/);
  assert.match(s, /postFallbackSummary/); // 0 lines / late transcript still ends with a summary, never silence
  assert.doesNotMatch(s, /if \(opts\.defer\) return;/); // never wait forever for the callback
  assert.match(s, /emptyCallReason\(m\)/); // stuck-LIVE watchdog in the live poll
  assert.match(s, /never stuck LIVE after Leave/);
});

test("panel: no false 'talking for you', setup card and transcript state are shown", () => {
  const ui = read("components/dashboard/MeetingIsland.tsx");
  assert.match(ui, /m\.mode === "speak" && m\.voiceReady \? "talking for you/);
  assert.match(ui, /Speaking is not set up yet/);
  assert.match(ui, /transcriptLabel/);
  assert.match(ui, /Voice played in the meeting/);
});
