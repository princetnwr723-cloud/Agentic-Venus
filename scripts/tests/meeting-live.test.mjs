import test from "node:test";
import assert from "node:assert/strict";
import { autoJoinFor, cleanAutoSettings, cleanMeetingUrl, consentNotice, followUpProposalText, liveNotesFromLines, reminderDue } from "../../lib/meetings-core.ts";

test("meeting links: Meet, Zoom, Teams parse; junk rejected", () => {
  assert.equal(cleanMeetingUrl("https://meet.google.com/abc-defg-hij")?.platform, "meet");
  assert.equal(cleanMeetingUrl("https://us02web.zoom.us/j/123456789?pwd=x")?.platform, "zoom");
  assert.equal(cleanMeetingUrl("https://teams.microsoft.com/l/meetup-join/19%3ameeting_x")?.platform, "teams");
  assert.equal(cleanMeetingUrl("https://example.com/j/123"), null);
  assert.equal(cleanMeetingUrl("http://meet.google.com/abc-defg-hij"), null);
});

test("per-coworker auto-join toggle wins over global", () => {
  const s = cleanAutoSettings({ enabled: true, coworkers: { chatA: false, chatB: true }, reminderMin: 15 });
  assert.equal(autoJoinFor(s, "chatA"), false);
  assert.equal(autoJoinFor(s, "chatB"), true);
  assert.equal(autoJoinFor(s, "chatC"), true);
  assert.equal(s.reminderMin, 15);
  assert.equal(cleanAutoSettings({ reminderMin: 7 }).reminderMin, 10);
});

test("reminder fires once in the window before start", () => {
  const start = 1_000_000_000_000;
  assert.equal(reminderDue(start, start - 10 * 60_000, 10), true);
  assert.equal(reminderDue(start, start - 20 * 60_000, 10), false);
  assert.equal(reminderDue(start, start + 1000, 10), false);
});

test("live notes spot decisions, actions, questions (EN + Hinglish)", () => {
  const n = liveNotesFromLines([
    { speaker: "Rahul", text: "We decided the demo will be on Friday, final hai." },
    { speaker: "Priya", text: "I will send the invoice today, bhej dunga." },
    { speaker: "Aman", text: "What about the pricing for the second phase?" },
    { speaker: "Aman", text: "ok" },
  ]);
  assert.equal(n.decisions.length, 1);
  assert.equal(n.actions.length, 1);
  assert.equal(n.questions.length, 1);
});

test("consent notice and follow-up draft are explicit, never secret", () => {
  assert.match(consentNotice("Venus", "Rahul"), /transcribed/);
  assert.match(consentNotice("Venus", "Rahul"), /do not agree/);
  const txt = followUpProposalText("Sales call", {
    summary: "Demo agreed.", decisions: [], items: [{ task: "Send proposal", owner: "Rahul", due: "Friday", priority: "high" }],
    followUp: { subject: "Next steps", body: "Thanks for the call." },
  });
  assert.match(txt, /Send proposal/);
  assert.match(txt, /Thanks for the call/);
});
