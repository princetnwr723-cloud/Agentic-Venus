// Transcript stuck bug (20 Dec): panel sat on "Meeting ended / Getting the transcript" forever,
// chat said "writing notes" and nothing came. Every fetch state must end: retry, fallback, or real notes.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  classifyTranscriptFetch, txBackoffMs, txDeadlinePassed, txFallbackSummary, txProgressLabel, TX_DEADLINE_MS,
} from "../../lib/meetings-core.ts";

const read = (f) => readFileSync(new URL("../../" + f, import.meta.url), "utf8");

test("ready: rows win over everything", () => {
  assert.equal(classifyTranscriptFetch({ code: "transcribing", rows: 12 }).state, "ready");
  assert.equal(classifyTranscriptFetch({ rows: 1, error: "boom" }).state, "ready");
});

test("processing: still transcribing is not no-speech", () => {
  for (const code of ["transcribing", "recording_succeeded", "call_ended", "bot_left", ""]) {
    assert.equal(classifyTranscriptFetch({ code }).state, "processing", code);
  }
  assert.match(classifyTranscriptFetch({ code: "transcribing" }).reason, /still preparing/);
});

test("error: API failure and transcription_failed are errors, never silence", () => {
  assert.equal(classifyTranscriptFetch({ error: "MeetingBaaS answered 500" }).state, "error");
  assert.equal(classifyTranscriptFetch({ code: "transcription_failed" }).state, "error");
  assert.equal(classifyTranscriptFetch({ code: "completed", hasFile: true, error: "download answered 403" }).state, "error");
});

test("no_speech: finished file with no rows, or completed with no file", () => {
  assert.equal(classifyTranscriptFetch({ code: "completed", hasFile: true, rows: 0 }).state, "no_speech");
  assert.equal(classifyTranscriptFetch({ code: "completed" }).state, "no_speech");
  assert.match(classifyTranscriptFetch({ code: "completed", hasFile: true, rows: 0 }).reason, /muted|recording/);
});

test("backoff grows and the deadline guarantees an end", () => {
  assert.ok(txBackoffMs(1) < txBackoffMs(2) && txBackoffMs(2) < txBackoffMs(4));
  assert.equal(txBackoffMs(99), txBackoffMs(6));
  const t0 = 1_000_000;
  assert.equal(txDeadlinePassed(t0, t0 + TX_DEADLINE_MS - 1), false);
  assert.equal(txDeadlinePassed(t0, t0 + TX_DEADLINE_MS), true);
  // attempts at 0/5/15/35/65/110s all fit inside the window, then the fallback fires
  let at = 0; const times = [0];
  for (let a = 1; a <= 6; a++) { at += txBackoffMs(a); times.push(at); }
  assert.ok(times[4] < TX_DEADLINE_MS);
});

test("progress label shows elapsed, attempt and the guaranteed end", () => {
  const now = 1_000_000 + 42_000;
  const label = txProgressLabel({ startedAt: 1_000_000, attempts: 3 }, now);
  assert.match(label, /Getting the transcript · 0:42 · try 3 · summary in at most \d+s/);
});

test("fallback summary: reason, notes and retry are all in it", () => {
  const timeout = txFallbackSummary({ state: "timeout", reason: "MeetingBaaS is still preparing the transcript.", todos: ["Send the invoice"], escalations: ["Price?"] });
  assert.match(timeout, /still being prepared after 2\.5 minutes/);
  assert.match(timeout, /updated summary/);
  assert.match(timeout, /Send the invoice/);
  assert.match(timeout, /Retry transcript/);
  const err = txFallbackSummary({ state: "error", reason: "MeetingBaaS could not be reached." });
  assert.match(err, /could not be fetched/);
  const quiet = txFallbackSummary({ state: "no_speech", reason: "no speech" });
  assert.match(quiet, /no speech was transcribed/);
});

test("server: poll drives retries, late transcript updates, panel has Retry", () => {
  const server = read("lib/meetings-server.ts");
  assert.match(server, /poll drives the transcript state machine/);
  assert.match(server, /txDeadlinePassed\(startedAt/);
  assert.match(server, /postFallbackSummary/);
  assert.match(server, /Updated summary/);
  assert.match(server, /export async function retryTranscript/);
  assert.match(server, /processingUntil/); // crashed processing lease is reclaimable
  assert.doesNotMatch(server, /one retry/); // the old two-tries-then-silence path is gone
  const panel = read("components/dashboard/MeetingIsland.tsx");
  assert.match(panel, /Retry transcript/);
  assert.match(panel, /txProgress/);
  assert.match(panel, /summary in at most 2\.5 min/);
  const route = read("app/api/meetings/route.ts");
  assert.match(route, /retry_transcript/);
  const baas = read("lib/meetingbaas.ts");
  assert.match(baas, /fetchTranscriptResult/); // download errors are reported, not swallowed as silence
});

test("self-heal: old stuck ended meeting (even without endedAt) is stale and finishes", async () => {
  const { isStaleEndedMeeting, staleEndedAnchor } = await import("../../lib/meetings-core.ts");
  const now = 10_000_000;
  assert.equal(isStaleEndedMeeting({ status: "ended", endedAt: now - TX_DEADLINE_MS }, now), true);
  assert.equal(isStaleEndedMeeting({ status: "processing", updatedAt: now - TX_DEADLINE_MS - 1 }, now), true, "old record without endedAt heals via updatedAt");
  assert.equal(isStaleEndedMeeting({ status: "ended", endedAt: now - 1000 }, now), false);
  assert.equal(isStaleEndedMeeting({ status: "in_call", endedAt: now - 999999 }, now), false);
  assert.equal(staleEndedAnchor({ status: "done", endedAt: 5 }), 0);
  const server = read("lib/meetings-server.ts");
  assert.match(server, /isStaleEndedMeeting\(m, now\)/, "poll heals stale records");
  assert.match(server, /processNotes\(m\.botId, healSite, \{ force: true \}\)/, "heal finishes in this poll, not background");
  assert.doesNotMatch(server, /Leaving the meeting now\. I will write the notes/, "no duplicate leaving bubble");
});

test("placing: panel docks below buddy/header, close + dismiss + auto-close exist", () => {
  const island = read("components/dashboard/MeetingIsland.tsx");
  assert.match(island, /top-\[calc\(var\(--sat,0px\)\+150px\)\]/, "below header zone (142px), not over buddy");
  assert.doesNotMatch(island, /fixed inset-x-0 top-14/, "old overlapping placement gone");
  assert.match(island, /md:justify-end/, "docked right on tablet/PC");
  assert.match(island, /aria-label="Dismiss meeting card"/, "close X always visible");
  assert.match(island, /Dismiss/, "Dismiss button in expanded panel");
  assert.match(island, /10_000/, "finished panel auto-closes");
  assert.match(read("app/globals.css"), /meeting-panel-open \.vw-scroll/, "chat content pushed below panel");
});
