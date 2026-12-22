// In-chat Venus Dive: pure state machine + summary (testable, no I/O).
// Tap the dive button in an agent chat -> the chat minimises, the same agent
// appears as a pill on the live screen with the same task/context/memory ->
// Finish/STOP returns to the chat and posts a short English summary.
// No tool connection is needed: the dive uses the agent's own identity and
// recent transcript, passed in as context.

export type InChatDivePhase =
  | "idle"        // in chat, button visible
  | "checking"    // device + minutes check
  | "needs-computer" // phone / small screen / no screen capture
  | "exhausted"   // dive minutes used up -> $1 trial upsell
  | "diving"      // pill on screen, chat minimised
  | "approval"    // paused before send/delete/pay
  | "returning"   // finishing: summary being posted back to chat
  | "done";

export type InChatDiveEvent =
  | "tap" | "computer-ok" | "phone" | "minutes-exhausted" | "minutes-ok"
  | "needs-approval" | "approved" | "rejected" | "finish" | "stop" | "summary-posted" | "reset";

const NEXT: Record<InChatDivePhase, Partial<Record<InChatDiveEvent, InChatDivePhase>>> = {
  idle: { tap: "checking" },
  checking: { phone: "needs-computer", "minutes-exhausted": "exhausted", "minutes-ok": "diving", stop: "idle", reset: "idle" },
  "needs-computer": { reset: "idle", stop: "idle" },
  exhausted: { reset: "idle", stop: "idle" },
  diving: { "needs-approval": "approval", finish: "returning", stop: "returning" },
  approval: { approved: "diving", rejected: "returning", stop: "returning" },
  returning: { "summary-posted": "done" },
  done: { reset: "idle", tap: "checking" },
};

export function inChatDiveTransition(phase: InChatDivePhase, event: InChatDiveEvent): InChatDivePhase {
  return NEXT[phase]?.[event] ?? phase;
}

/** Phone / small-screen rule: dive needs a computer screen to watch and work on. */
export function diveDeviceCheck(o: { width: number; hasDisplayMedia: boolean; isDesktopApp?: boolean }):
  { ok: boolean; message: string } {
  if (o.isDesktopApp) return { ok: true, message: "" };
  if (o.width < 768 || !o.hasDisplayMedia) {
    return { ok: false, message: "Venus Dive works on your computer screen. Open AgenticVenus on your computer and tap Venus Dive there." };
  }
  return { ok: true, message: "" };
}

export const diveUpsellMessage = (): string =>
  "Your free Venus Dive minutes for this month are used up. Start Pro for $1 for 3 days to keep diving.";

/** Recent transcript as dive context: same agent, same task, same memory. */
export function diveContextFromChat(o: {
  agentName: string;
  messages: Array<{ role: string; content: string }>;
  draft?: string;
  maxMessages?: number;
}): string {
  const recent = o.messages.slice(-(o.maxMessages ?? 8))
    .map((m) => `${m.role === "user" ? "Owner" : o.agentName}: ${String(m.content ?? "").replace(/\s+/g, " ").trim().slice(0, 400)}`)
    .filter((l) => l.length > 8);
  const parts = [`You are ${o.agentName}, the same agent from this chat. Keep the same task and context.`];
  if (recent.length) parts.push(`Recent chat:\n${recent.join("\n")}`);
  if (o.draft?.trim()) parts.push(`The owner typed this in the chat: ${o.draft.trim().slice(0, 500)}`);
  return parts.join("\n\n").slice(0, 3000);
}

/** The short English summary posted back into the chat when the dive ends. */
export function diveSummaryMessage(o: {
  agentName: string;
  outcome: "done" | "stopped" | "blocked" | "error";
  detail?: string;
  minutesUsed?: number;
}): string {
  const detail = String(o.detail ?? "").replace(/\s+/g, " ").trim().slice(0, 400);
  const mins = o.minutesUsed !== undefined && o.minutesUsed > 0
    ? ` (${Math.max(1, Math.round(o.minutesUsed))} dive minute${Math.round(o.minutesUsed) === 1 ? "" : "s"} used)` : "";
  switch (o.outcome) {
    case "done": return `Venus Dive finished${mins}. ${detail || "Done."}`;
    case "stopped": return `Venus Dive stopped${mins}. ${detail || "Nothing else was changed."} Tell me here if you want me to continue.`;
    case "blocked": return `Venus Dive paused${mins}. ${detail || "It needs you for the next step."}`;
    default: return `Venus Dive could not finish${mins}. ${detail || "Try again, or tell me here and I will do it another way."}`;
  }
}
