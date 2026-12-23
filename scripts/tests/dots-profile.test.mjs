import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const read = (p) => fs.readFileSync(new URL('../../' + p, import.meta.url), 'utf8');

// Prince, 23 Dec 2026, from his reference video + profile photos:
// working = a small dark pill with 3 grey dots pulsing in sequence, bottom-left in the
// chat, and a blue circle with a white square in the composer to stop. The profile opens
// on its task list (scheduled row, Today rows, tap opens a bottom sheet), and the buddy
// stands alone with no circle frame.

test('dots pill: dark 64x36 pill, three grey dots in sequence, nothing else', () => {
  const bar = read('components/dashboard/RunBar.tsx');
  assert.match(bar, /\.rb-pill \{[^}]*width: 64px; height: 36px/);
  assert.match(bar, /\.rb-pill \{[^}]*border-radius: 9999px; background: #26262b/);
  assert.match(bar, /\.rb-dot \{[^}]*background: #b9b9c2; animation: rb-dot/);
  assert.equal((bar.match(/className="rb-dot"/g) || []).length, 3);
  assert.match(bar, /animationDelay: "180ms"/);
  assert.match(bar, /animationDelay: "360ms"/);
  assert.match(bar, /aria-label="Working"/);
  assert.doesNotMatch(bar, /fmtDur|ChevronDown|aria-expanded|setInterval/);
  // the working look for avatars and the scroll-into-view stay
  assert.match(bar, /beginActivity\(\)/);
  assert.match(bar, /scrollIntoView/);
  assert.match(bar, /if \(agentShown\) return null/);
});

test('AgentDock: same dots pill while working, no head/clock/worded stop; cards and live text stay', () => {
  const dock = read('components/agent/AgentDock.tsx');
  assert.match(dock, /import \{ DotsPill \} from "@\/components\/dashboard\/RunBar"/);
  assert.match(dock, /\{showPill && <DotsPill \/>\}/);
  assert.doesNotMatch(dock, />Stop<|Thinking|Waiting for you"|fmtDur|ChevronDown|aria-expanded|watchEvents/);
  // kept: pending cards, live answer text, budget + error messages, nudge + takeover heartbeat
  assert.match(dock, /<PendingCard run=\{r\}/);
  assert.match(dock, /live\?\.text/);
  assert.match(dock, /r\.status === "budget"/);
  assert.match(dock, /r\.status === "error"/);
  assert.match(dock, /action: "nudge"/);
  assert.match(dock, /takeover_beat/);
  // the composer's square button stops the server run through this registration
  assert.match(dock, /onWorkingChange\?\.\(true|onWorkingChange\(true/);
  assert.match(dock, /action: "stop", runId: fid/);
});

test('composer: blue circle with a white square while working; typing brings send back', () => {
  const c = read('components/dashboard/ChatComposer.tsx');
  assert.match(c, /function StopButton/);
  assert.match(c, /bg-\[#2f6bff\]/);
  assert.match(c, /h-\[13px\] w-\[13px\] rounded-\[3px\] bg-white/);
  assert.match(c, /const showStop = Boolean\(working && onStop && !canSend && !uploading\)/);
  assert.match(c, /\{showStop && onStop \? \(/);
  const page = read('app/dashboard/page.tsx');
  assert.match(page, /const composerWorking = sending \|\| Boolean\(activeWork\) \|\| serverWorking/);
  assert.match(page, /if \(activeWork \|\| sending\) handleStop\(activeChat\.id\)/);
  assert.match(page, /serverStopRef\.current\?\.\(\)/);
  assert.equal((page.match(/working=\{composerWorking\} onStop=\{handleComposerStop\}/g) || []).length, 2);
  assert.match(page, /onWorkingChange=\{handleServerWorking\}/);
});

test('profile: opens on the task list, scheduled row, Today/Earlier rows, bottom sheet', () => {
  const ip = read('components/dashboard/IdentityPanel.tsx');
  assert.match(ip, /useState<"activity"[^>]*>\("activity"\)/);
  assert.match(ip, /setTab\("activity"\)/);
  assert.match(ip, /watchChatRuns\(owner, chatId, setRuns\)/);
  assert.match(ip, /scheduled task/);
  assert.match(ip, /\{ title: "Today", rows: runs\.filter/);
  assert.match(ip, /\{ title: "Earlier", rows: runs\.filter/);
  assert.match(ip, /label: "Complete", pill: "bg-\[#1fdc63\]/);
  assert.match(ip, /sub: "Working on it"/);
  assert.match(ip, /onClick=\{\(\) => setOpenRun\(r\)\}/);
  assert.match(ip, /aria-label="Task details"/);
  assert.match(ip, /rounded-t-\[28px\]/);
  assert.match(ip, /onClick=\{\(\) => setOpenRun\(null\)\}/);
  // email log rows are kept below the tasks
  assert.match(ip, /Email activity/);
  const page = read('app/dashboard/page.tsx');
  assert.match(page, /uid=\{user\.uid\}/);
  assert.match(page, /scheduledCount=\{routines\.filter\(\(r\) => r\.enabled\)\.length\}/);
});

test('profile buddy stands alone: no circle frame on the avatar disc, pencil stays', () => {
  const css = read('app/globals.css');
  const disc = css.match(/\.ip-avatar-disc \{([^}]*)\}/)[1];
  assert.doesNotMatch(disc, /border|background|border-radius|overflow/);
  assert.doesNotMatch(css, /html\[data-theme="light"\] \.ip-avatar-disc/);
  const ip = read('components/dashboard/IdentityPanel.tsx');
  assert.match(ip, /className="ip-pencil press"/);
  assert.match(ip, /aria-label="Edit avatar"/);
});
