// Routing (Prince, 24 Dec): simple chat -> model only, cloud PC stays asleep.
// Tool work (email/calendar/Slack/Notion/GitHub/Sheets) -> Composio, PC asleep.
// Browser/click/file work -> wake cloud PC only after the model decides hands
// are needed; this classifier is the machine-side first pass, the executor
// (agent engine) makes the final call and can escalate chat->tool->browser.
const TOOL = /\b(email|inbox|gmail|calendar|meeting|slack|notion|github|sheet|drive|doc|message|reply to|send (a|an|the)? ?(mail|message))\b/i;
const BROWSER = /\b(book|flight|hotel|buy|order|website|site|browser|click|form|download|upload|file|search the web|price of|ticket)\b/i;

export function classify(prompt) {
  const text = String(prompt ?? "").trim();
  if (!text) return "chat";
  if (BROWSER.test(text)) return "browser";
  if (TOOL.test(text)) return "tool";
  return "chat";
}

/**
 * Run one claimed job through the right lane. Executors are injected by the
 * machine boot (agent engine + Composio + E2B hands); each returns
 * { result, tokensUsed?, cloudSecondsUsed? }. Chat/tool lanes must not wake
 * the cloud PC — only the browser lane receives wakeCloudPc.
 */
export async function runJob(job, executors, env) {
  const lane = classify(job.prompt);
  const exec = executors[lane];
  if (!exec) {
    return { state: "failed", lane,
      error: "Your agent is not fully set up on the cloud machine yet. Please try again soon." };
  }
  let out;
  try {
    out = await exec(job, { env, wakeCloudPc: lane === "browser" });
  } catch (e) {
    // Calm executor errors are the user-facing message; anything else is
    // hidden behind one calm line. Metering that really burned is kept.
    return { state: "failed", lane,
      error: e?.calm ? String(e.message)
        : "Your agent could not finish this. Please send it again.",
      tokensUsed: e?.tokensUsed ?? 0,
      cloudSecondsUsed: lane === "browser" ? (e?.cloudSecondsUsed ?? 0) : 0,
      ...(e?.sandboxId ? { sandboxId: e.sandboxId } : {}) };
  }
  if (!String(out?.result ?? "").trim()) {
    // No fake success: an empty result is a failure, said calmly.
    return { state: "failed", lane,
      error: "Your agent could not finish this. Please send it again.",
      tokensUsed: out?.tokensUsed ?? 0,
      cloudSecondsUsed: lane === "browser" ? (out?.cloudSecondsUsed ?? 0) : 0 };
  }
  return { state: "done", lane, result: String(out.result),
    tokensUsed: out?.tokensUsed ?? 0,
    cloudSecondsUsed: lane === "browser" ? (out?.cloudSecondsUsed ?? 0) : 0,
    ...(out?.sandboxId ? { sandboxId: out.sandboxId } : {}) };
}

/** Plan gate on the machine (app can never grant itself a plan). Accepts
 *  both the app plan-doc shape { status, accessUntil, trialing } and the
 *  machine webhook shape { state }. Full caps live in executors.mjs. */
export function planGate(planDoc, now = Date.now()) {
  const active = planDoc && ["pro", "plus", "max"].includes(planDoc.plan) &&
    !(planDoc.trial && !planDoc.trialing) &&
    (planDoc.state === "active" ||
      (planDoc.status === "active" && Number(planDoc.accessUntil || 0) > now));
  if (!active) {
    return { ok: false, message: "Start your trial to run your agent: $1 for 3 days, then $29/mo. Your chats and files still work." };
  }
  return { ok: true, plan: planDoc.plan };
}
