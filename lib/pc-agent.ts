import { deleteField, doc, getDoc, setDoc } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { contractPrompt, extractContract, NO_CONTRACT, type Contract } from "@/lib/contract";
import type { Recipe, RecipeStep } from "@/lib/recipes";
import type { ProviderId } from "@/lib/providers";
import { stepBudgetForTask } from "@/lib/browser-stability-core";
import { localeFor } from "@/lib/handoff-core";
import { progressRecord } from "@/lib/always-on-core";

export type PcEnv = { uid: string; token: () => Promise<string>; e2bKey: string };
export type HealCtx = { recipe: Recipe; keep: RecipeStep[]; session: unknown; snapshot: string; url: string };
export type PcOutcome = {
  status: string; summary: string; recipe: RecipeStep[] | null; proof: string | null;
  /** What the run actually saw: page text / observations / URLs / tool output lines, for the verifier.
   *  Without this the verifier only had step-log lines and failed correct browser work. */
  evidence: string[];
};
export type PcPending = { id: string; kind: string; site?: string; question?: string; options?: string[]; message?: string; title?: string; instructions?: string; subkind?: string;
  /** secure login card: exactly the boxes the site asks for, why, the site's refusal on a retry, and when it was asked */
  fields?: string[]; reason?: string; error?: string; at?: number };
/** Long-task checkpoint written by the runner into its state (notes, completed steps, current URL). */
export type PcCheckpoint = { v?: number; at?: number; actions?: number; url?: string; notes?: string[]; completed?: string[]; lastObservation?: string };
/** Per-step timings from the runner's state (see RunnerState.speed in lib/runner-server.ts). */
export type PcSpeed = { captureMs?: number; modelMs?: number; stepMs?: number; unchanged?: boolean };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** jobKey = the chat id for the chat's own computer; team members use "<chatId>_w_<memberId>" so parallel jobs never overwrite each other. */
export const pcJobRef = (uid: string, jobKey: string) => doc(db, "users", uid, "pcJobs", jobKey);

async function post(env: PcEnv, url: string, body: Record<string, unknown>) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + (await env.token()) },
    body: JSON.stringify({ uid: env.uid, e2bKey: env.e2bKey, ...body }),
  });
  const text = await res.text();
  let data: any;
  try { data = JSON.parse(text); } catch { data = { error: `Server returned ${res.status}: ${text.slice(0, 160) || "(empty)"}` }; }
  if (!res.ok) throw new Error(data?.error || "Request failed.");
  return data;
}

/** The background agent needs Node + git etc. on the computer: same one-time setup the workspace uses. */
export async function ensureNode(env: PcEnv, sandboxId: string, onLine: (l: string) => void) {
  const s = await post(env, "/api/computer-setup", { action: "status", sandboxId, light: true });
  if (s.state === "ready") return;
  if (s.state !== "installing") await post(env, "/api/computer-setup", { action: "setup", sandboxId });
  const t0 = Date.now();
  let told = "";
  for (let i = 0; i < 400; i++) {
    await sleep(600); // poll fast: the fast core lands in seconds, a 1.5s poll added dead time
    const t = await post(env, "/api/computer-setup", { action: "status", sandboxId, light: true });
    // Honest English phase from the server (only a slow first start says anything).
    const phase = typeof t.phase === "string" && t.phase ? t.phase : "Preparing your browser (first time only)…";
    if (Date.now() - t0 > 3000 && phase !== told) { told = phase; onLine(phase); }
    if (t.state === "ready") return;
    if (t.state === "failed") throw new Error("Browser setup failed:\n" + String(t.log).slice(-400));
  }
  throw new Error("Browser setup timed out.");
}

/** "100 leads" becomes a contract the runner enforces: only independently verified items count. */
/** Only tasks that ask for a counted list ("100 leads", "find 50 companies") need a contract. Everything else starts at once. */
const LIST_TASK = /\b\d{2,4}\b[^.\n]{0,60}\b(leads?|companies|businesses|emails?|contacts|prospects|listings|profiles|products|jobs|people|names|addresses|numbers|results|links|urls|items|rows|restaurants|shops|stores)\b|\b(leads?|prospects|scrape|collect|list of)\b[^.\n]{0,60}\b\d{2,4}\b/i;

async function contractFor(env: PcEnv, a: { provider: ProviderId; model: string; apiKey: string; task: string }): Promise<Contract> {
  if (!LIST_TASK.test(a.task)) return NO_CONTRACT;
  return Promise.race([contractForSlow(env, a), new Promise<Contract>((r) => setTimeout(() => r(NO_CONTRACT), 10_000))]);
}

async function contractForSlow(env: PcEnv, a: { provider: ProviderId; model: string; apiKey: string; task: string }): Promise<Contract> {
  const llm = async (system: string, prompt: string) => {
    const res = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + (await env.token()) },
      body: JSON.stringify({ provider: a.provider, apiKey: a.apiKey, model: a.model, systemPrompt: system, messages: [{ role: "user", content: prompt }] }),
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(d?.error || "contract step failed");
    return String(d.reply ?? "");
  };
  return extractContract(llm, a.task);
}

export async function startPcJob(env: PcEnv, a: {
  sandboxId: string; chatId: string; jobKey?: string; task: string; provider: ProviderId; model: string; apiKey: string; context?: string; heal?: HealCtx;
  /** Resume an interrupted long task from its checkpoint. Omit to reuse the stored checkpoint for this exact task. */
  checkpoint?: PcCheckpoint | null;
  /** work that must finish before the agent starts (the browser's setup); it runs at the same time as the contract step */
  before?: Promise<unknown>;
}): Promise<string> {
  const contractP = a.heal ? Promise.resolve(NO_CONTRACT) : contractFor(env, a).catch(() => NO_CONTRACT);
  // Resume: an explicit checkpoint wins; otherwise reuse the one followPcJob stored for this
  // exact task (same stored task text, under a day old), so an interrupted run continues.
  const storedCpP = a.checkpoint !== undefined || a.heal ? Promise.resolve(a.checkpoint ?? null)
    : getDoc(pcJobRef(env.uid, a.jobKey ?? a.chatId)).then((d) => {
        const v = d.exists() ? (d.data() as { task?: string; checkpoint?: PcCheckpoint }) : null;
        const cp = v?.checkpoint;
        return cp && v?.task === a.task.slice(0, 300) && Date.now() - (cp.at ?? 0) < 24 * 3600_000 ? cp : null;
      }).catch(() => null);
  const [contract, checkpoint] = await Promise.all([contractP, a.before ?? Promise.resolve(), storedCpP]).then(([c, , cp]) => [c, cp] as const);
  const instruction = a.heal ? a.task : a.task + contractPrompt(contract);
  const r = await post(env, "/api/runner", {
    action: "pcstart", sandboxId: a.sandboxId, chatId: a.chatId, task: instruction, provider: a.provider, model: a.model, apiKey: a.apiKey,
    context: a.context, appUrl: window.location.origin, proof: false,
    checkpoint: checkpoint ?? undefined,
    contract: contract.kind === "list" ? contract : undefined,
    // A real step budget (flights 16, shopping 20, research 60, contracts by quota):
    // the old practical-unlimited budget is how a flight search looped for 38 steps.
    maxSteps: stepBudgetForTask(a.task, contract.kind === "list" ? contract.quota || 0 : 0),
    locale: localeFor({ locale: typeof navigator !== "undefined" ? navigator.language : undefined, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }),
    ...(a.heal ? { session: a.heal.session, healSnapshot: a.heal.snapshot, startUrl: a.heal.url } : {}),
  });
  const jobId = String(r.jobId);
  const maxSteps = stepBudgetForTask(a.task, contract.kind === "list" ? contract.quota || 0 : 0);
  await setDoc(pcJobRef(env.uid, a.jobKey ?? a.chatId), {
    running: true, task: a.task.slice(0, 300), startedAt: Date.now(), maxSteps,
    // Always-on progress record: any device that opens the app sees the live state.
    progress: progressRecord({ status: "running", step: 0, maxSteps, label: "Working on it", startedAt: Date.now() }),
    job: { id: jobId, sandboxId: a.sandboxId, offset: 0, hb: Date.now() }, ...(checkpoint ? { checkpoint } : {}),
  });
  return jobId;
}

// ---------------- fact check: the code (not the model) checks cited claims against their source pages ----------------

const SKIP_LINE = /(replay|download|watch the|\.csv\b|switched off|computer was|link works for)/i;

/**
 * Every result line that cites a URL is checked by verify.facts (the server fetches the page and looks for the key
 * numbers and names). Lines that fail get an UNVERIFIED mark, lines whose page could not be read get UNCHECKED,
 * and a FACT CHECK footer says how many held up. Lead lists already carry a code-built "VERIFIED:" line: skipped.
 */
async function factCheck(env: PcEnv, chatId: string, summary: string): Promise<string> {
  if (/^VERIFIED:/m.test(summary) || summary.length < 120) return summary;
  const lines = summary.split("\n");
  const claims: Array<{ line: number; claim: string; source_url: string }> = [];
  lines.forEach((l, i) => {
    if (SKIP_LINE.test(l)) return;
    const m = /https?:\/\/[^\s)\]>"']+/.exec(l);
    if (!m) return;
    const url = m[0].replace(/[.,;:!?]+$/, "");
    const claim = l
      .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/https?:\/\/\S+/g, " ")
      .replace(/[*_`>#|•]+/g, " ")
      .replace(/^\s*[-\d.)]+\s+/, "")
      .replace(/\s+/g, " ")
      .trim();
    if (claim.length < 25 || !/\d|[A-Z][a-z]{2,}/.test(claim)) return;
    if (claims.length < 10) claims.push({ line: i, claim: claim.slice(0, 380), source_url: url });
  });

  if (!claims.length) {
    const numbers = (summary.match(/\d[\d,.]*/g) ?? []).length;
    return numbers >= 3 && !/https?:\/\//.test(summary)
      ? summary + "\n\n⚠️ NOT FACT-CHECKED: this result cites no source links, so its figures could not be verified. Treat them as unverified."
      : summary;
  }

  try {
    const res = await fetch("/api/tools", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + (await env.token()) },
      body: JSON.stringify({ action: "call", uid: env.uid, chatId, name: "verify.facts", args: { claims: claims.map((c) => ({ claim: c.claim, source_url: c.source_url })) }, approved: false, force: false }),
      signal: AbortSignal.timeout(58_000),
    });
    const d = await res.json().catch(() => ({}));
    const items: Array<{ i: number; verdict: string; reason?: string }> = JSON.parse(String(d.text ?? "{}")).items ?? [];
    if (!items.length) return summary + "\n\nℹ️ Fact check could not run this time.";
    let ok = 0, bad = 0, unread = 0;
    const out = [...lines];
    for (const it of items) {
      const c = claims[it.i];
      if (!c) continue;
      if (it.verdict === "verified") { ok++; continue; }
      if (/could not be read/i.test(String(it.reason))) { unread++; out[c.line] = `⚠️ UNCHECKED (source page could not be read): ${lines[c.line]}`; }
      else if (it.verdict === "rejected") { bad++; out[c.line] = `⚠️ UNVERIFIED (${String(it.reason).slice(0, 90)}): ${lines[c.line]}`; }
      else { unread++; out[c.line] = `⚠️ UNCHECKED (ran out of time): ${lines[c.line]}`; }
    }
    return `${out.join("\n")}\n\n🔎 FACT CHECK (done by code, not by the model): ${ok} of ${claims.length} cited claims confirmed on their source page${bad ? `, ${bad} NOT found on the source (marked UNVERIFIED)` : ""}${unread ? `, ${unread} source(s) could not be read (marked UNCHECKED)` : ""}.`;
  } catch {
    return summary + "\n\nℹ️ Fact check could not run this time.";
  }
}


/** Pull every evidence-shaped string out of a runner event/state value (page text, observations, URLs, tool output). */
function evidenceStrings(v: unknown, out: string[], depth = 0): void {
  if (depth > 3 || out.length > 400) return;
  if (typeof v === "string") { const t = v.trim(); if (t && !out.includes(t)) out.push(t); return; } // state is polled: never let repeats fill the cap
  if (Array.isArray(v)) { for (const x of v) evidenceStrings(x, out, depth + 1); return; }
  if (v && typeof v === "object") {
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      if (/^(evidence|observations?|page_?text|tool_?outputs?|outputs?|notes?|history|memories|last_?output|url|text|lines?)$/i.test(k)) evidenceStrings(x, out, depth + 1);
    }
  }
}

/** Follows a running job while this tab is open. If the tab closes, the job keeps going and /api/runner/tick finishes it. */
export async function followPcJob(a: {
  env: PcEnv; chatId: string; jobKey?: string; sandboxId: string; jobId: string;
  onStep: (line: string) => void; onAsk: (p: PcPending) => Promise<Record<string, unknown>>; cancelled: () => boolean;
  onSpeed?: (speed: PcSpeed | undefined, step?: number) => void;
}): Promise<PcOutcome> {
  const { env, sandboxId, jobId } = a;
  const key = a.jobKey ?? a.chatId;
  let offset = 0, fails = 0, lastAsk = "", stopSent = false, lastCpActions = -1;
  const beat = () => void setDoc(pcJobRef(env.uid, key), { running: true, job: { id: jobId, sandboxId, offset, hb: Date.now() } }, { merge: true }).catch(() => {});
  const hb = setInterval(beat, 8000);
  // Everything the runner reports is potential verifier evidence, not just the step lines shown to the user:
  // observations, page text, URLs visited and tool outputs ride along in event/state fields when present.
  const seenEvidence: string[] = [];
  const pump = (events: Array<{ k: string; text: string }>) => {
    for (const e of events) {
      evidenceStrings(e, seenEvidence);
      if (e.k === "step" || e.k === "info" || e.k === "error") a.onStep(e.text);
    }
  };

  try {
    for (;;) {
      await sleep(1200);
      if (a.cancelled() && !stopSent) { stopSent = true; await post(env, "/api/runner", { action: "stop", sandboxId, jobId }).catch(() => {}); }
      let st: any;
      try { st = await post(env, "/api/runner", { action: "status", sandboxId, jobId, offset }); fails = 0; }
      catch (e) { if (++fails >= 25) throw e; continue; }
      pump(st.events ?? []);
      evidenceStrings(st.state, seenEvidence);
      offset = st.next ?? offset;
      a.onSpeed?.(st.state?.speed as PcSpeed | undefined, typeof st.state?.step === "number" ? st.state.step : undefined);
      // Persist the runner checkpoint so a later start of the same task can resume from it.
      const cp = st.state?.checkpoint as PcCheckpoint | undefined;
      if (cp && typeof cp.actions === "number" && cp.actions !== lastCpActions) {
        lastCpActions = cp.actions;
        void setDoc(pcJobRef(env.uid, key), { checkpoint: cp }, { merge: true }).catch(() => {});
      }

      const p = st.state?.pending as PcPending | undefined;
      if (p && p.id !== lastAsk) {
        lastAsk = p.id;
        // human_check rides the existing handoff card (Take control + "I'm done, continue");
        // the structured kind/title/instructions stay on the object for newer UIs.
        const askReq: PcPending = p.kind === "human_check"
          ? { ...p, kind: "handoff", message: p.message || p.instructions || p.question || "" }
          : p;
        const reply = await a.onAsk(askReq);
        await post(env, "/api/runner", { action: "answer", sandboxId, jobId, qid: p.id, reply }).catch(() => {});
        continue;
      }
      const s = st.state;
      if (s?.status && s.status !== "running") {
        for (let i = 0; i < 4; i++) {
          const m = await post(env, "/api/runner", { action: "status", sandboxId, jobId, offset });
          pump(m.events ?? []);
          evidenceStrings(m.state, seenEvidence);
          offset = m.next ?? offset;
          a.onSpeed?.(m.state?.speed as PcSpeed | undefined, typeof m.state?.step === "number" ? m.state.step : undefined);
          if ((m.events ?? []).length < 300) break;
        }
        // A finished task clears its checkpoint; an error/stop keeps it so the same task can resume.
        await setDoc(pcJobRef(env.uid, key), { running: false, job: deleteField(), ...(String(s.status) === "done" ? { checkpoint: deleteField() } : {}) }, { merge: true }).catch(() => {});
        let summary = String(s.summary || "");
        if (String(s.status) === "done" && summary) {
          a.onStep("🔎 Checking the cited claims against their sources…");
          summary = await factCheck(env, a.chatId, summary);
        }
        evidenceStrings(s, seenEvidence);
        return { status: String(s.status), summary, recipe: (s.recipe as RecipeStep[] | null) ?? null, proof: (s.proof as string | null) ?? null, evidence: Array.from(new Set(seenEvidence)) };
      }
    }
  } finally {
    clearInterval(hb);
  }
}

/** Sends a mid-task redirect to a running PC job; the agent picks it up between steps. */
export async function redirectPcJob(env: PcEnv, sandboxId: string, jobId: string, text: string): Promise<void> {
  await post(env, "/api/runner", { action: "redirect", sandboxId, jobId, text: text.trim().slice(0, 2000) });
}

export async function proofUrl(env: PcEnv, path: string): Promise<string> {
  const d = await post(env, "/api/media", { action: "url", path });
  return String(d.url ?? "");
}