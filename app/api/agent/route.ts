import { NextResponse } from "next/server";
import { readBody, requestStatus, RequestError } from "@/lib/request";
import { isPlaceholder, vaultDelete, vaultPut } from "@/lib/vault";
import { PROVIDERS, type ProviderId } from "@/lib/providers";
import { appBaseUrl } from "@/lib/voice-server";
import { touchPresence } from "@/lib/presence";
import { kick, runIdForRequest, startRun, store } from "@/lib/agent/worker";
import { latchReason } from "@/lib/agent/latch-server";
import { isOwner } from "@/lib/owner";
import { assertTools } from "@/lib/coworker-gate-server";
import { summarizeRuns } from "@/lib/agent/budget";
import { autoDecision } from "@/lib/agent/autopilot";
import { beat, handBack, nextCheck, startTakeover, takeoverSeconds, decline } from "@/lib/agent/takeover";
import { replyFor } from "@/lib/agent/actions";
import { mergeSavedLogin, VAULT_SUFFIX, type LoginFieldKind } from "@/lib/login-card-core";
import { getAdminDb } from "@/lib/firebase-admin";
import type { Reply } from "@/lib/agent/types";
import type { RunDoc } from "@/lib/agent/store";

export const runtime = "nodejs";
export const maxDuration = 30;

const MAX_ACTIVE = 3;
const MAX_ACTIVE_OWNER = 12; // the owner of the deployment is not held to the normal task count (lib/owner.ts)
const PROVIDER_IDS = new Set<string>(PROVIDERS.map((p) => p.id));
const str = (v: unknown, n: number) => String(v ?? "").slice(0, n);

/** What the browser may see of a run: no key references, no internal bookkeeping. */
const view = (r: RunDoc) => ({
  id: r.id, chatId: r.chatId, task: r.task, status: r.status, round: r.round, createdAt: r.createdAt, updatedAt: r.updatedAt, endedAt: r.endedAt ?? null,
  pending: r.pending, takeover: r.takeover ?? null, usage: r.usage, costMicros: r.costMicros, calls: r.calls, compactions: r.compactions, tainted: r.tainted,
  result: r.result ?? null, error: r.error ?? null, model: r.model, provider: r.provider, autoApprove: Boolean(r.autoApprove), resumeAt: r.resumeAt ?? null, readOnly: Boolean(r.readOnly), source: r.source ?? "owner",
});

const origin = (req: Request) => { try { return appBaseUrl(req); } catch { return new URL(req.url).origin; } };

export async function POST(req: Request) {
  try {
    const rawReq = req.clone();
    const body = await readBody(req);
    const uid = String(body.uid);
    const S = store();
    const action = String(body.action || "");

    // ---------- start ----------
    if (action === "start") {
      const raw = (await rawReq.json().catch(() => ({}))) as { apiKey?: unknown; fallbacks?: unknown };
      const chatId = str(body.chatId, 200), task = str(body.task, 24000).trim(), model = str(body.model, 120);
      const provider = str(body.provider, 40);
      const clientRequestId = /^[A-Za-z0-9_-]{8,80}$/.test(str(body.clientRequestId, 80)) ? str(body.clientRequestId, 80) : "";
      if (!chatId || !task) throw new RequestError("chatId and task are required.", 400);
      // the same request again (double-click, second tab, retry after a dropped connection):
      // hand back the run that already exists instead of starting the same work twice
      if (clientRequestId) {
        const existing = await S.getRun(uid, runIdForRequest(uid, clientRequestId));
        if (existing) {
          if (existing.status === "queued" || existing.status === "running") kick(uid, existing.id, existing.chatId, existing.origin || origin(req));
          return NextResponse.json({ ok: true, runId: existing.id, duplicate: true });
        }
      }
      if (!PROVIDER_IDS.has(provider) || !model) throw new RequestError("Pick a provider and a model for this chat.", 400);
      await assertTools(uid, chatId); // a Marketplace coworker starts only after the apps it is trained on are connected
      await touchPresence(uid); // the owner just wrote in the chat: they are around
      // Owner locale for prices/dates (India = en-IN/INR): saved once, used by every server path.
      const locIn = str(body.locale, 20), tzIn = str(body.timezone, 60);
      if (locIn || tzIn) {
        const { localeFor } = await import("@/lib/handoff-core");
        const li = localeFor({ locale: locIn || undefined, timeZone: tzIn || undefined });
        await getAdminDb().collection("users").doc(uid).set({ locale: li.locale, timezone: li.timeZone, currency: li.currency, country: li.gl }, { merge: true }).catch(() => {});
      }
      const l = await latchReason(uid);
      if (l) return NextResponse.json({ ok: false, latched: true, until: l.until, error: l.text }, { status: 429 });
      const ownerUser = await isOwner(uid);
      const cap = ownerUser ? MAX_ACTIVE_OWNER : MAX_ACTIVE;
      const active = (await S.listRuns(uid, 30)).filter((r) => r.status === "queued" || r.status === "running").length;
      if (active >= cap) throw new RequestError(`You already have ${cap} tasks running. Wait for one to finish or stop one.`, 429);

      // Only a reference to the key is stored. A plain key (not yet in the vault) gets a private vault slot that is deleted when the run ends.
      let keyRef = typeof raw.apiKey === "string" ? raw.apiKey : "";
      let tempKey: string | undefined;
      if (!isPlaceholder(keyRef)) {
        if (!body.apiKey) throw new RequestError("No API key for this provider. Add it in Settings.", 400);
        tempKey = `agent.tmp.${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
        keyRef = await vaultPut(uid, tempKey, String(body.apiKey));
      }
      const fallbacks = (Array.isArray(raw.fallbacks) ? (raw.fallbacks as Array<Record<string, unknown>>) : [])
        .filter((f) => PROVIDER_IDS.has(String(f?.provider)) && isPlaceholder(f?.apiKey) && typeof f?.model === "string")
        .slice(0, 3).map((f) => ({ provider: String(f.provider), model: str(f.model, 120), keyRef: String(f.apiKey) }));
      const runId = await startRun(uid, { chatId, task, provider: provider as ProviderId, model, keyRef, fallbacks, tempKey, origin: origin(req), maxRounds: Math.min(ownerUser ? 300 : 80, Math.max(5, Number(body.maxRounds) || 40)), autoApprove: body.autoApprove === true, ...(clientRequestId ? { clientRequestId } : {}) });
      return NextResponse.json({ ok: true, runId });
    }

    if (action === "list") return NextResponse.json({ ok: true, runs: (await S.listRuns(uid, 30)).map(view), latch: await latchReason(uid) });
    if (action === "report") {
      const rows = (await S.listRuns(uid, 200)).map((r) => ({ id: r.id, status: r.status, model: r.model, createdAt: r.createdAt, endedAt: r.endedAt, costMicros: r.costMicros, usage: r.usage, calls: r.calls, rounds: r.round }));
      return NextResponse.json({ ok: true, report: summarizeRuns(rows, Date.now(), Math.min(60, Math.max(1, Number(body.days) || 7))), note: "Costs are estimates from list prices, not a bill." });
    }
    if (action === "latch_clear") { await S.clearLatch(uid); return NextResponse.json({ ok: true }); }

    // Automatic / Manual switch for every running task of a chat. Turning Automatic on also answers a card that is waiting
    // right now, when the action is an ordinary one (autopilot.ts decides).
    if (action === "set_mode") {
      const chatId = str(body.chatId, 200), on = body.autoApprove === true;
      if (!chatId) throw new RequestError("chatId is required.", 400);
      let changed = 0;
      for (const r of await S.listRuns(uid, 20)) {
        if (r.chatId !== chatId || ["done", "error", "stopped"].includes(r.status)) continue;
        await S.patchRun(uid, r.id, { autoApprove: on }); changed++;
        const p = r.pending;
        if (on && r.status === "paused" && p && (p.kind === "approve_tool" || p.kind === "request_approval") && !p.locked && autoDecision(p.name, p.summary, Boolean(p.tainted), p.args) === "approve") {
          if (await S.claimReply(uid, r.id, p.id, { action: "approve" })) kick(uid, r.id, r.chatId, r.origin || origin(req));
        }
      }
      return NextResponse.json({ ok: true, changed });
    }

    // ---------- everything below is about one run ----------
    const runId = str(body.runId, 40);
    const run = await S.getRun(uid, runId);
    if (!run) throw new RequestError("Run not found.", 404);
    const go = () => kick(uid, runId, run.chatId, run.origin || origin(req));
    const resume = async (reply: Reply, extra: Record<string, unknown> = {}) => {
      const pendingId = run.pending?.id ?? "";
      if (!pendingId || !(await S.claimReply(uid, runId, pendingId, reply, extra))) {
        throw new RequestError("This card was already answered or has expired.", 409);
      }
      go();
    };

    if (action === "status") return NextResponse.json({ ok: true, run: view(run) });

    // The open chat calls this when a run looks stuck (nothing happened for a while). It wakes the run again, so a reply never
    // depends on the scheduler alone. Safe to call often: a slice that is really working holds a lease and is left alone.
    if (action === "nudge") {
      const now = Date.now();
      if (run.status === "queued" || run.status === "running") {
        const working = Boolean(run.lease && run.lease.until > now);
        if (working || now - run.updatedAt < 20_000) return NextResponse.json({ ok: true, nudged: false });
        await S.setQueue(uid, runId, "run", now + 90_000);
        go();
        return NextResponse.json({ ok: true, nudged: true });
      }
      if (run.status === "budget") {
        const capped = run.error?.code === "cost";
        if (capped && !(await isOwner(uid))) return NextResponse.json({ ok: true, nudged: false }); // a per-task cost stop waits for the owner's "Continue"
        if (await latchReason(uid)) return NextResponse.json({ ok: true, nudged: false }); // still held (the reset time has not come)
        if (!(await S.continueBudget(uid, runId, capped))) return NextResponse.json({ ok: true, nudged: false });
        go();
        return NextResponse.json({ ok: true, nudged: true });
      }
      return NextResponse.json({ ok: true, nudged: false });
    }

    // The Activity view: a new instruction for a task that is running. The loop takes it at the start of its next step.
    // A task that waits for an approval card is redirected by refusing that card with the new instruction (so nothing old runs).
    if (action === "steer") {
      const text = str(body.text, 1500).trim();
      if (!text) throw new RequestError("Write what the task should do instead.", 400);
      if (run.status === "queued" || run.status === "running") {
        if (!(await S.appendSteer(uid, runId, text))) throw new RequestError("This task is not running right now. Start a new one or answer its question first.", 409);
        return NextResponse.json({ ok: true, note: "The task will read this at its next step." });
      }
      const w = run.pending;
      if (run.status === "paused" && w && (w.kind === "approve_tool" || w.kind === "request_approval")) {
        await S.appendSteer(uid, runId, text);
        await resume({ action: "deny", note: "The owner redirected this task, see the new instruction." });
        return NextResponse.json({ ok: true, note: "The waiting action was refused and the task got your new instruction." });
      }
      throw new RequestError("This task is not running right now. Start a new one or answer its question first.", 409);
    }

    if (action === "stop") {
      const stopped = await S.stopRun(uid, runId);
      if (stopped?.ended && stopped.tempKey) await vaultDelete(uid, stopped.tempKey).catch(() => {});
      return NextResponse.json({ ok: true, ...(stopped && !stopped.ended && stopped.status === "running" ? { note: "Stopping after the current step." } : {}) });
    }

    if (action === "continue") {
      if (run.status !== "budget") throw new RequestError("Only a run that was paused by a limit can be continued.", 409);
      const l = await latchReason(uid);
      if (l) return NextResponse.json({ ok: false, latched: true, until: l.until, error: l.text }, { status: 429 });
      // a run stopped by its own cost cap would hit the same cap again at once: every "Continue" grants one more allowance
      const capped = run.error?.code === "cost";
      if (!(await S.continueBudget(uid, runId, capped))) throw new RequestError("Only a run that was paused by a limit can be continued.", 409);
      go();
      return NextResponse.json({ ok: true });
    }

    // ---------- answering a card ----------
    const p = run.pending;
    // Already-answered counts too: after a reply the run is still "paused" with the same
    // pending card until a worker picks it up, so a second submit (double tap, or cancel
    // then submit) used to overwrite the first answer. An expired card is refused too:
    // a stale one-time code must not be accepted hours later.
    const needCard = () => {
      if (run.status !== "paused" || !p || p.id !== str(body.pendingId, 60) || run.reply || p.expiresAt <= Date.now())
        throw new RequestError("This card was already answered or has expired.", 409);
      return p;
    };

    if (action === "reply") {
      const card = needCard();
      const ans = replyFor(card, body, run.chatId);
      if (ans.secret) await vaultPut(uid, ans.secret.name, ans.secret.value); // straight into the encrypted vault: never written to the run, the chat or the model
      if (ans.login) {
        // Secure login card: each value into its own encrypted vault slot; only placeholders
        // are stored. Unticked "Save for next time" = one-time, deleted after the browser
        // reads it. A one-time code is separate: it is read once, only while fresh, and it
        // never turns a ticked save into a one-time login or wipes a permanent one.
        const site = ans.login.site;
        const userRef = getAdminDb().collection("users").doc(uid);
        const savable = Object.entries(ans.login.values).filter(([f, v]) => f !== "otp" && v);
        const otp = ans.login.values.otp;
        if (savable.length) {
          // Step saves merge, complete saves replace (mergeSavedLogin): username card then
          // password card keeps both; a password taken early survives the username card.
          const existing = ((await userRef.get()).data() as { pcCredentials?: Record<string, Record<string, unknown>> } | undefined)?.pcCredentials?.[site];
          const merge = mergeSavedLogin(
            existing ? { fields: (["email", "username", "phone", "password"] as const).filter((f) => typeof existing[f] === "string" && existing[f]), once: existing.once === true, onceFields: (Array.isArray(existing.onceFields) ? existing.onceFields : []) as LoginFieldKind[] } : null,
            savable.map(([f]) => f as LoginFieldKind), !ans.login.remember);
          const saved: Record<string, string | boolean | number | string[]> = {};
          for (const f of merge.keep) saved[f] = existing![f] as string;
          for (const [field, value] of savable) {
            saved[field] = await vaultPut(uid, `cred.${site}.${VAULT_SUFFIX[field as LoginFieldKind]}`, value);
          }
          saved.once = merge.once;
          saved.onceFields = merge.onceFields;
          if (otp) { saved.otp = await vaultPut(uid, `cred.${site}.otp`, otp); saved.otpAt = Date.now(); }
          else if (existing && typeof existing.otp === "string" && existing.otp) { saved.otp = existing.otp; saved.otpAt = existing.otpAt as number; }
          await userRef.set({ pcCredentials: { [site]: saved } }, { mergeFields: [`pcCredentials.${site}`] });
          for (const f of ["email", "username", "phone", "password"] as const) {
            if (!merge.keep.includes(f) && !savable.some(([x]) => x === f)) await vaultDelete(uid, `cred.${site}.${VAULT_SUFFIX[f]}`).catch(() => {});
          }
        } else if (otp) {
          // Code-only card: park the code beside any permanent login, do not replace it.
          const ph = await vaultPut(uid, `cred.${site}.otp`, otp);
          await userRef.set(
            { pcCredentials: { [site]: { otp: ph, otpAt: Date.now() } } },
            { mergeFields: [`pcCredentials.${site}.otp`, `pcCredentials.${site}.otpAt`] },
          );
        }
      }
      await resume(ans.reply, ans.declineTakeover ? { takeover: decline(run.takeover ?? undefined, Date.now()) } : {});
      return NextResponse.json({ ok: true });
    }

    // ---------- takeover handshake ----------
    if (action.startsWith("takeover_")) {
      const card = needCard();
      if (card.kind !== "request_takeover" || !run.takeover) throw new RequestError("No takeover is waiting.", 409);
      const now = Date.now();
      if (action === "takeover_start") {
        const t = startTakeover(run.takeover, now);
        await S.patchRun(uid, runId, { takeover: t });
        await S.setQueue(uid, runId, "takeover", nextCheck(t));
        return NextResponse.json({ ok: true, takeover: t });
      }
      if (action === "takeover_beat") {
        const t = beat(run.takeover, now);
        await S.patchRun(uid, runId, { takeover: t });
        await S.setQueue(uid, runId, "takeover", nextCheck(t));
        return NextResponse.json({ ok: true, takeover: t });
      }
      if (action === "takeover_handback") {
        const t = handBack(run.takeover, now, "owner");
        await resume({ action: "takeover_done", seconds: takeoverSeconds(t), note: str(body.note, 300), reason: card.summary.slice(0, 80) }, { takeover: t });
        return NextResponse.json({ ok: true });
      }
    }
    throw new RequestError("Unknown action.", 400);
  } catch (err) {
    return NextResponse.json({ ok: false, error: err instanceof Error ? err.message : "Agent request failed." }, { status: requestStatus(err) });
  }
}
