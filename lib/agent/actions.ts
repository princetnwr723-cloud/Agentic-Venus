// The decisions behind the agent routes, as pure functions (so they are tested without a server):
//   replyFor  - what the owner's tap on a card means for the run
//   planTick  - what the scheduler has to do with one run that is due
import type { Latch, Pending, Reply, RunStatus } from "./types.ts";
import { END_TEXT, endedBecause, handBack, nextCheck, takeoverSeconds, type Takeover } from "./takeover.ts";
import { latchActive } from "./budget.ts";
import { cleanedLoginValues, loginSiteKey, normalizeLoginFields, validateLoginCard, type LoginValues } from "../login-card-core.ts";
import { redactSecretsInText } from "../form-field-core.ts";

export class ActionError extends Error {
  readonly status: number;
  constructor(message: string, status = 400) { super(message); this.name = "ActionError"; this.status = status; }
}
// Free-text answers/notes are stored on the run and read by the model: a secret declared
// in one ("password is X") is hidden before it is stored, like everywhere else.
const cut = (v: unknown, n: number) => redactSecretsInText(String(v ?? "")).slice(0, n);

export type CardBody = { reply?: unknown; text?: unknown; value?: unknown; note?: unknown; values?: unknown; remember?: unknown };
export type CardAnswer = {
  reply: Reply;
  /** a secret to put into the vault (never into the run, the chat or the model) */
  secret?: { name: string; value: string };
  /** a filled secure login card: values go to the vault only, never into the run/chat/model */
  login?: { site: string; values: LoginValues; remember: boolean };
  /** the owner said no to a takeover */
  declineTakeover?: boolean;
};

/** The vault name a secret asked for by a run is saved under. Letters and digits of the chat id keep it inside the vault's name rules. */
export const secretVaultName = (chatId: string, wanted: string | undefined): string =>
  `agent.${chatId.toLowerCase().replace(/[^a-z0-9]/g, "")}.${wanted || "secret"}`.slice(0, 90);

export function replyFor(card: Pending, body: CardBody, chatId: string): CardAnswer {
  const act = String(body.reply ?? "");
  switch (card.kind) {
    case "request_secret": {
      if (act !== "secret") return { reply: { action: "deny" } };
      const value = typeof body.value === "string" ? body.value : "";
      if (!value.trim() || value.length > 8000) throw new ActionError("Enter the value.", 400);
      const name = secretVaultName(chatId, card.secretName);
      return { reply: { action: "secret", name }, secret: { name, value } };
    }
    case "request_login": {
      if (act !== "login") return { reply: { action: "deny" } };
      const fields = normalizeLoginFields(card.loginFields);
      const raw = (body.values && typeof body.values === "object" ? body.values : {}) as LoginValues;
      const values = cleanedLoginValues(fields, raw);
      const errors = validateLoginCard(fields, values);
      if (Object.keys(errors).length) throw new ActionError(Object.values(errors)[0] || "Check the login details.", 400);
      const site = loginSiteKey(card.loginSite || "");
      if (site.length < 1) throw new ActionError("Which site is this login for?", 400);
      // Save only on an explicit tick: a missing/unknown remember flag must not save for next time.
      return { reply: { action: "login", site: card.loginSite || site, fields }, login: { site, values, remember: body.remember === true } };
    }
    case "ask_user":
      return act === "answer" ? { reply: { action: "answer", text: cut(body.text, 4000) } } : { reply: { action: "deny" } };
    case "request_takeover":
      return { reply: { action: "deny" }, declineTakeover: true };
    default: // approve_tool, request_approval
      return act === "approve" ? { reply: { action: "approve" } } : { reply: { action: "deny", note: cut(body.note, 300) } };
  }
}

export type TickPlan =
  | { do: "clear" }
  | { do: "resume" }
  | { do: "wait"; kind: "run" | "takeover" | "expire"; at: number }
  | { do: "requeue" }
  | { do: "answer"; reply: Reply; takeover?: Takeover; counted: "handedBack" | "timedOut" };

export type TickRun = { status: RunStatus; pending: Pending | null; takeover?: Takeover | null; reply?: Reply | null };

export function planTick(run: TickRun | null, latch: Latch | null, now: number): TickPlan {
  if (!run || run.status === "done" || run.status === "error" || run.status === "stopped") return { do: "clear" };
  if (run.status === "queued" || run.status === "running") return { do: "resume" };
  if (run.status === "budget") return latchActive(latch, now) ? { do: "wait", kind: "run", at: latch!.until } : { do: "requeue" };
  // the owner already answered the card: wake the run, never overwrite their answer with a timeout
  if (run.status === "paused" && run.reply) return { do: "resume" };
  if (run.status === "paused" && run.pending) {
    const t = run.takeover;
    if (t?.status === "active") {
      const why = endedBecause(t, now);
      if (!why) return { do: "wait", kind: "takeover", at: nextCheck(t) };
      const ended = handBack(t, now, why);
      return {
        do: "answer", counted: "handedBack", takeover: ended,
        reply: { action: "takeover_done", seconds: takeoverSeconds(ended), note: `The screen was handed back because ${END_TEXT[why]}.`, reason: run.pending.summary.slice(0, 80) },
      };
    }
    if (run.pending.expiresAt <= now) return { do: "answer", reply: { action: "timeout" }, counted: "timedOut" };
    return { do: "wait", kind: "expire", at: run.pending.expiresAt };
  }
  return { do: "clear" };
}
