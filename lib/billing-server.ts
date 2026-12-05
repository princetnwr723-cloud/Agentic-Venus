// Server-only. Plan state, usage metering and Gumroad helpers.
// Firestore layout (written ONLY by the server, never by the browser):
//   users/{uid}/billing/plan   -> which plan the user paid for
//   users/{uid}/billing/usage  -> tokens + computer time inside the current window
//   billingIndex/{subscriptionId | saleId} -> uid (so later Gumroad events find the user)
//   billingUnclaimed/{saleId}  -> paid sales we could not tie to a user (check by hand)
//   billingEvents/*            -> small audit log
// There is no free plan: access is "none" (must start the trial), "trial" (2 days of Pro, small limits, 2 chats, each tool once) or "paid".
import { createHmac, timingSafeEqual } from "crypto";
import { FieldValue } from "firebase-admin/firestore";
import { getAdminAuth, getAdminDb } from "@/lib/firebase-admin";
import { RequestError } from "@/lib/request";
import { PLANS, TRIAL, fmtDuration, nextPlan, planById, type PlanDef, type PlanId } from "@/lib/plans";
import { createStore, type DbLike } from "@/lib/agent/store";
import { envFailOpen, guarded, type Lost, type Mode } from "@/lib/billing-policy";
import { isOwner } from "@/lib/owner";

const db = () => getAdminDb();
const base = (uid: string) => db().collection("users").doc(uid).collection("billing");
const planRef = (uid: string) => base(uid).doc("plan");
const usageRef = (uid: string) => base(uid).doc("usage");

const DAY = 86_400_000;
const GRACE_MS = 3 * DAY; // late renewal payments do not cut access instantly
const MAX_JOB_MS = 130 * 60_000; // a computer job never runs longer than ~2h

/**
 * The OWNER of the deployment is never limited (tokens, computer time, daily videos / websites).
 * Who the owner is comes from lib/owner.ts (OWNER_EMAILS or OWNER_UIDS in the server environment).
 */
const unlimitedUser = (uid: string): Promise<boolean> => isOwner(uid);

export type PlanDoc = {
  plan?: PlanId;
  status?: "active" | "ended";
  cancelled?: boolean;
  renewsAt?: number;
  accessUntil?: number;
  subscriptionId?: string;
  saleId?: string;
  email?: string;
  updatedAt?: number;
  /** true while the free trial runs (the first charge happens at trialEndsAt, automatically, by Gumroad) */
  trial?: boolean;
  trialEndsAt?: number;
  /** set the first time a trial starts and never removed: one trial per account */
  trialUsedAt?: number;
};
export type Access = "none" | "trial" | "paid";
type Open = { sandboxId: string; since: number; seen: number };
type FeatDoc = { since?: number; count?: number; recent?: string[]; reuse?: Record<string, number> };
type UsageDoc = { windowStart?: number; tokens?: number; pcSeconds?: number; pcOpen?: Record<string, Open>; feat?: Record<string, FeatDoc> };
type Norm = { windowStart: number; tokens: number; pcSeconds: number; pcOpen: Record<string, Open> };
type Ctx = { plan: PlanDef; access: Access; n: Norm; now: number; patch: Record<string, unknown>; doc: PlanDoc | undefined; dirty: boolean; feat: Record<string, FeatDoc> | undefined };
type Sale = Record<string, any>;

export const estTokens = (chars: number) => Math.ceil(Math.max(0, chars) / 4);

// ---------------- which plan applies right now ----------------
export function effectivePlan(d?: PlanDoc | null, now = Date.now()): PlanId {
  if (!d || !d.plan || d.plan === "free") return "free";
  return d.status === "active" && Number(d.accessUntil || 0) > now ? d.plan : "free";
}

/** none = no plan and no trial (must start the free trial), trial = inside the trial, paid = a paid plan. */
export function accessOf(d?: PlanDoc | null, now = Date.now()): Access {
  if (effectivePlan(d, now) === "free") return "none";
  return d?.trial ? "trial" : "paid";
}

/** The limits of the trial: the small "1x" allowance (the same numbers the old Free plan had), named so messages say "Trial". */
const trialPlan = (): PlanDef => ({ ...planById("free"), name: "Trial" });
const limitsFor = (access: Access, doc: PlanDoc | undefined, now: number): PlanDef =>
  access === "trial" ? trialPlan() : planById(effectivePlan(doc, now));

export const TRIAL_MS = () => Math.max(1, Number(process.env.TRIAL_HOURS) || TRIAL.days * 24) * 3600_000;
const TRIAL_GRACE_MS = 6 * 3600_000; // the first charge arrives a little after the trial ends

export const NO_ACCESS_TEXT = "Start your free trial to use AgenticVenus. Open Start free trial and set up autopay.";
const noAccess = () => new RequestError(NO_ACCESS_TEXT, 402);

function norm(u: UsageDoc | undefined, p: PlanDef, now: number): Norm {
  const ms = p.windowHours * 3600_000;
  const ws = Number(u?.windowStart) || 0;
  if (!ws || now - ws >= ms) return { windowStart: now, tokens: 0, pcSeconds: 0, pcOpen: u?.pcOpen ?? {} };
  return { windowStart: ws, tokens: Number(u?.tokens) || 0, pcSeconds: Number(u?.pcSeconds) || 0, pcOpen: u?.pcOpen ?? {} };
}

function liveSeconds(open: Record<string, Open>, ws: number, now: number): number {
  let s = 0;
  for (const o of Object.values(open)) {
    const end = Math.min(now, o.since + MAX_JOB_MS);
    s += Math.max(0, (end - Math.max(o.since, ws)) / 1000);
  }
  return s;
}
const pcUsed = (c: Ctx) => c.n.pcSeconds + liveSeconds(c.n.pcOpen, c.n.windowStart, c.now);

/** Reads plan + usage in one transaction. It only WRITES when something really changed (faster, no write contention). */
async function tx<T>(uid: string, fn: (c: Ctx) => T): Promise<T> {
  return db().runTransaction(async (t) => {
    const [ps, us] = await Promise.all([t.get(planRef(uid)), t.get(usageRef(uid))]);
    const now = Date.now();
    const doc = ps.data() as PlanDoc | undefined;
    const access = accessOf(doc, now);
    const plan = limitsFor(access, doc, now);
    const stored = us.data() as UsageDoc | undefined;
    const n = norm(stored, plan, now);
    const c: Ctx = { plan, access, n, now, patch: {}, doc, dirty: false, feat: stored?.feat };
    const out = fn(c);
    const rolled = !stored || n.windowStart !== Number(stored.windowStart);
    if (rolled || c.dirty || Object.keys(c.patch).length > 0) {
      t.set(usageRef(uid), { windowStart: n.windowStart, tokens: n.tokens, pcSeconds: n.pcSeconds, ...c.patch }, { merge: true });
    }
    return out;
  });
}

/**
 * Limit errors (402) are shown to the user. A broken billing database is handled by lib/billing-policy.ts:
 * checks before work FAIL CLOSED (503, "try again"), writes after work are retried and, if they still fail, recorded in billingLost.
 */
const lost = (l: Lost) => db().collection("billingLost").add(l);
function guard<T>(mode: Mode, kind: string, uid: string, run: () => Promise<T>, fallback: T, detail?: unknown): Promise<T> {
  return guarded(run, { mode, kind, uid, fallback, detail, failOpen: envFailOpen(), onLost: lost, unavailable: () => new RequestError("Billing is temporarily unavailable, so this could not be started. Please try again in a moment.", 503) });
}

function limitError(what: string, c: Ctx) {
  const left = Math.max(60, (c.n.windowStart + c.plan.windowHours * 3600_000 - c.now) / 1000);
  const nx = nextPlan(c.plan.id);
  return new RequestError(
    `${what} limit reached on the ${c.plan.name} plan. It refreshes in ${fmtDuration(left)}.${nx ? ` Upgrade to ${nx.name} in Settings → Plans.` : ""}`,
    402
  );
}

// ---------------- tokens ----------------
export const assertTokens = async (uid: string): Promise<void> => {
  if (await unlimitedUser(uid)) return;
  await guard("gate", "assertTokens", uid, () =>
    tx(uid, (c) => {
      if (c.access === "none") throw noAccess();
      if (c.plan.tokens !== null && c.n.tokens >= c.plan.tokens) throw limitError("AI token", c);
    }),
    undefined
  );
};

export const addTokens = (uid: string, tokens: number) =>
  guard("meter", "addTokens", uid, () =>
    tx(uid, (c) => {
      c.n.tokens += Math.max(0, Math.round(tokens));
      c.dirty = true;
    }),
    undefined,
    { tokens: Math.max(0, Math.round(tokens)) }
  );

// ---------------- computer time ----------------
export const assertPcAllowed = async (uid: string): Promise<void> => {
  if (await unlimitedUser(uid)) return;
  await guard("gate", "assertPcAllowed", uid, () =>
    tx(uid, (c) => {
      if (c.access === "none") throw noAccess();
      if (c.plan.pcSeconds !== null && pcUsed(c) >= c.plan.pcSeconds) throw limitError("Computer agent time", c);
    }),
    undefined
  );
};

// "not used up yet" is remembered for 20 seconds, so a status poll does not hit the database every time
const notExhaustedAt = new Map<string, number>();
export const pcExhausted = async (uid: string): Promise<boolean> => {
  if (await unlimitedUser(uid)) return false;
  const hit = notExhaustedAt.get(uid);
  if (hit && Date.now() - hit < 20_000) return false;
  // a poll that can end a job that is already running: a database blip must not kill it (starting a job is gated by assertPcAllowed)
  const r = await guard("meter", "pcExhausted", uid, () => tx(uid, (c) => c.plan.pcSeconds !== null && pcUsed(c) >= c.plan.pcSeconds), false);
  if (!r) {
    if (notExhaustedAt.size > 500) notExhaustedAt.clear();
    notExhaustedAt.set(uid, Date.now());
  }
  return r;
};

export const openPcJob = (uid: string, jobId: string, sandboxId: string) => {
  notExhaustedAt.delete(uid);
  return guard("meter", "openPcJob", uid, () =>
    tx(uid, (c) => {
      c.patch.pcOpen = { [jobId]: { sandboxId, since: c.now, seen: c.now } };
    }),
    undefined,
    { jobId }
  );
};

// "I saw this job running" is written at most every 25 seconds per job
const lastTouch = new Map<string, number>();
export const touchPcSeen = async (uid: string, jobId: string): Promise<void> => {
  const k = `${uid}:${jobId}`;
  const now = Date.now();
  if (now - (lastTouch.get(k) ?? 0) < 25_000) return;
  if (lastTouch.size > 500) lastTouch.clear();
  lastTouch.set(k, now);
  await guard("meter", "touchPcSeen", uid, () =>
    tx(uid, (c) => {
      const o = c.n.pcOpen[jobId];
      if (o) c.patch.pcOpen = { [jobId]: { ...o, seen: c.now } };
    }),
    undefined,
    { jobId }
  );
};

/** Idempotent: closing a job twice adds its time only once. */
export const settlePcJob = (uid: string, jobId: string, endMs: number) => {
  notExhaustedAt.delete(uid);
  return guard("meter", "settlePcJob", uid, () =>
    tx(uid, (c) => {
      const o = c.n.pcOpen[jobId];
      if (!o) return;
      const end = Math.min(endMs || c.now, o.since + MAX_JOB_MS);
      c.n.pcSeconds += Math.max(0, (end - Math.max(o.since, c.n.windowStart)) / 1000);
      c.patch.pcOpen = { [jobId]: FieldValue.delete() };
      c.dirty = true;
    }),
    undefined,
    { jobId, endMs }
  );
};

export const listOpenPcJobs = async (uid: string): Promise<Record<string, Open>> => {
  try {
    return ((await usageRef(uid).get()).data() as UsageDoc | undefined)?.pcOpen ?? {};
  } catch {
    return {};
  }
};

// ---------------- daily features: Venus Pro videos and Venus Apps websites ----------------
export type Feature = "video" | "site";
const FEATURE_LABEL: Record<Feature, string> = { video: "Video", site: "Website" };
const featureLimitOf = (plan: PlanDef, kind: Feature) => (kind === "video" ? plan.videosPerDay : plan.sitesPerDay);

/**
 * Counts one video / website for today (a rolling 24 hours that starts with the first one).
 * The same key (a video project id, a code workspace id) is counted only once, so finishing or fixing the same thing is free,
 * BUT only for a few repeats: the key is chosen by the browser, so without a cap one id could be reused for unlimited videos.
 * After FREE_REPEATS repeats of one key inside the window, the next one counts as a new video / website.
 * Throws a 402 limit error when today's allowance is used up.
 */
const FREE_REPEATS = 3;

export async function consumeFeature(uid: string, kind: Feature, key: string): Promise<void> {
  if (!uid || (await unlimitedUser(uid))) return;
  const id = String(key || "default").slice(0, 120);
  await guard("gate", "consumeFeature:" + kind, uid, () =>
    db().runTransaction(async (t) => {
      const [ps, us] = await Promise.all([t.get(planRef(uid)), t.get(usageRef(uid))]);
      const now = Date.now();
      const pdoc = ps.data() as PlanDoc | undefined;
      const access = accessOf(pdoc, now);
      if (access === "none") throw noAccess();
      const plan = limitsFor(access, pdoc, now);
      const stored = ((us.data() as UsageDoc | undefined)?.feat ?? {})[kind];
      const live = Boolean(stored?.since) && now - Number(stored?.since) < DAY;
      const since = live ? Number(stored?.since) : now;
      const count = live ? Number(stored?.count) || 0 : 0;
      const recent = live ? stored?.recent ?? [] : [];
      const reuse: Record<string, number> = live ? { ...(stored?.reuse ?? {}) } : {};

      // same thing again: free, but only FREE_REPEATS times per window
      if (recent.includes(id)) {
        const used = Number(reuse[id]) || 0;
        if (used < FREE_REPEATS) {
          t.set(usageRef(uid), { feat: { [kind]: { since, count, recent, reuse: { ...reuse, [id]: used + 1 } } } }, { merge: true });
          return;
        }
      }

      const limit = featureLimitOf(plan, kind);
      if (count >= limit) {
        const nx = nextPlan(plan.id);
        throw new RequestError(
          `${FEATURE_LABEL[kind]} limit reached on the ${plan.name} plan (${limit.toLocaleString("en-US")} per day). It refreshes in ${fmtDuration(Math.max(60, (since + DAY - now) / 1000))}.${nx ? ` Upgrade to ${nx.name} in Settings → Plans.` : ""}`,
          402
        );
      }
      // counts as a new one: it gets a fresh repeat allowance
      const nextRecent = [...recent.filter((r) => r !== id), id].slice(-50);
      const nextReuse: Record<string, number> = { [id]: 0 };
      for (const r of nextRecent) if (r !== id && reuse[r]) nextReuse[r] = reuse[r];
      t.set(usageRef(uid), { feat: { [kind]: { since, count: count + 1, recent: nextRecent, reuse: nextReuse } } }, { merge: true });
    }),
    undefined
  );
}

const featureState = (c: Ctx, kind: Feature, unlimited: boolean) => {
  const f = c.feat?.[kind];
  const live = Boolean(f?.since) && c.now - Number(f?.since) < DAY;
  return {
    used: live ? Number(f?.count) || 0 : 0,
    limit: unlimited ? null : featureLimitOf(c.plan, kind),
    resetsAt: live ? Number(f?.since) + DAY : null,
  };
};

const pct = (used: number, limit: number | null) => (limit ? Math.min(100, Math.round((used / limit) * 100)) : 0);

// ---------------- what the UI shows ----------------
export async function billingSummary(uid: string) {
  const unlimited = await unlimitedUser(uid);
  const chatsUsed = unlimited ? 0 : await trialChatsUsed(uid);
  return tx(uid, (c) => {
    const tokenLimit = unlimited ? null : c.plan.tokens;
    const pcLimit = unlimited ? null : c.plan.pcSeconds;
    return {
      plan: c.access === "trial" ? (c.doc?.plan ?? TRIAL.plan) : c.plan.id,
      /** none = must start the free trial · trial = inside the free trial · paid = a paid plan (the owner is always paid) */
      access: (unlimited ? "paid" : c.access) as Access,
      trial: c.access === "trial" && !unlimited
        ? { endsAt: c.doc?.trialEndsAt ?? c.doc?.renewsAt ?? null, chatsMax: TRIAL.chats, chatsUsed, days: TRIAL.days, plan: c.doc?.plan ?? TRIAL.plan }
        : null,
      trialUsed: Boolean(c.doc?.trialUsedAt),
      status: c.doc?.status ?? "none",
      cancelled: Boolean(c.doc?.cancelled),
      renewsAt: c.doc?.renewsAt ?? null,
      mult: c.plan.mult,
      rel: c.plan.rel,
      windowHours: c.plan.windowHours,
      windowEndsAt: c.n.windowStart + c.plan.windowHours * 3600_000,
      tokens: { used: Math.round(c.n.tokens), limit: tokenLimit, pct: pct(c.n.tokens, tokenLimit) },
      pc: { usedSeconds: Math.round(pcUsed(c)), limitSeconds: pcLimit, pct: pct(pcUsed(c), pcLimit), alwaysOn: c.plan.alwaysOn },
      video: featureState(c, "video", unlimited),
      site: featureState(c, "site", unlimited),
      label: unlimited ? "Owner · unlimited" : c.plan.rel,
    };
  });
}

// ---------------- free trial: 2 chats, every tool once ----------------
const chatsCol = (uid: string) => db().collection("users").doc(uid).collection("chats");

/** How many chats the account has (only used to show "1 of 2 chats" in the trial banner). */
async function trialChatsUsed(uid: string): Promise<number> {
  try { return Math.min(99, (await chatsCol(uid).count().get()).data().count); } catch { return 0; }
}

/** The state of the account: owner = always paid. Never throws (a failed read counts as "unknown" = null). */
export async function accessFor(uid: string): Promise<Access | null> {
  if (await unlimitedUser(uid)) return "paid";
  try { return accessOf((await planRef(uid).get()).data() as PlanDoc | undefined); } catch { return null; }
}

/**
 * Called before ANY agent run starts (start button, routines, missions, channels all go through startRun).
 *  - no plan and no trial  -> 402 "Start your free trial"
 *  - inside the trial      -> only the 2 OLDEST chats may run; a third chat is refused with a clear message
 *  - paid plan / owner     -> nothing to check
 */
export async function assertCanRun(uid: string, chatId: string): Promise<void> {
  if (!uid || (await unlimitedUser(uid))) return;
  const doc = (await guard("gate", "assertCanRun", uid, async () => (await planRef(uid).get()).data() as PlanDoc | undefined, undefined));
  const access = accessOf(doc);
  if (access === "none") throw noAccess();
  if (access !== "trial") return;
  const first = await guard("gate", "trialChats", uid, async () => (await chatsCol(uid).orderBy("createdAt", "asc").limit(TRIAL.chats).select().get()).docs.map((d) => d.id), [] as string[]);
  // a chat that is not listed (no createdAt yet) is only allowed while the account still has free chat slots
  if (first.includes(chatId) || (first.length < TRIAL.chats && !first.includes(chatId) && (await chatsCol(uid).doc(chatId).get()).exists)) return;
  throw new RequestError(`Your free trial includes ${TRIAL.chats} chats. Subscribe to Pro to use more chats. Open Settings → Plans.`, 402);
}

const trialToolsRef = (uid: string) => base(uid).doc("trial");
/** Housekeeping tools that must never count: they are how the agent plans, remembers and finds tools. The computer (pc.*) is included in the trial. */
const TRIAL_FREE_TOOL = /^(plan\.|tools\.(search|families)$|memory\.|profile\.|soul\.|recall\.|skill\.(list|read|file)$|(pc|browser)\.|connect\.(list|find)$|attachments\.|files\.read$|verify\.)/;

/**
 * Inside the free trial every tool can be used ONCE. Returns null when the call may go on, or the text the agent gets back
 * when this tool was already used (the agent then tells the owner that the trial allows one use per tool).
 */
export async function trialToolBlock(uid: string, tool: string, inner?: string): Promise<string | null> {
  const name = String((tool === "tools.call" && inner) ? inner : tool).slice(0, 100);
  if (!name || TRIAL_FREE_TOOL.test(name)) return null;
  if (await unlimitedUser(uid)) return null;
  const key = name.replace(/[./\\\s]/g, "_");
  try {
    return await db().runTransaction(async (t) => {
      const [ps, ts] = await Promise.all([t.get(planRef(uid)), t.get(trialToolsRef(uid))]);
      if (accessOf(ps.data() as PlanDoc | undefined) !== "trial") return null;
      const used = ((ts.data() as { tools?: Record<string, number> } | undefined)?.tools ?? {})[key] ?? 0;
      if (used >= 1) return `FREE TRIAL LIMIT: the tool "${name}" was already used once. During the free trial every tool can be used one time. Do not retry it. Tell the owner in one short sentence that this tool needs a paid plan (Settings → Plans), and continue with other tools if you can.`;
      t.set(trialToolsRef(uid), { tools: { [key]: used + 1 }, updatedAt: Date.now() }, { merge: true });
      return null;
    });
  } catch {
    return null; // a database hiccup must not break a running task; the next call is checked again
  }
}

/** A new plan just started: lift the "limit reached" hold that was armed before, give a fresh usage window and wake tasks that were waiting. */
async function releaseAfterUpgrade(uid: string, resetUsage: boolean): Promise<void> {
  try { await base(uid).doc("latch").delete(); } catch { /* none */ }
  if (resetUsage) { try { await usageRef(uid).set({ windowStart: Date.now(), tokens: 0, pcSeconds: 0 }, { merge: true }); } catch { /* the window rolls by itself */ } }
  try {
    const S = createStore(db() as unknown as DbLike);
    for (const r of await S.listRuns(uid, 30)) if (r.status === "budget") await S.setQueue(uid, r.id, "run", Date.now() - 1);
  } catch { /* the scheduler tick still picks them up */ }
}

// ---------------- checkout signature (ties a payment to a user) ----------------
function secret() {
  const s = process.env.ROUTINE_RUNNER_SECRET;
  if (!s || s.length < 32) throw new Error("ROUTINE_RUNNER_SECRET must be set (32+ characters).");
  return s;
}
export const signCheckout = (uid: string, plan: string) =>
  createHmac("sha256", secret()).update(`checkout:${uid}:${plan}`).digest("base64url").slice(0, 32);

export function safeEq(a: string, b: string): boolean {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
export const verifyCheckout = (uid: string, plan: string, sig: string) =>
  Boolean(uid && plan && sig) && safeEq(sig, signCheckout(uid, plan));

// ---------------- Gumroad ----------------
/** GUMROAD_LINKS = {"pro":"https://you.gumroad.com/l/agv-pro","plus":"...","max":"...","max2x":"...","ultra":"..."} */
function links(): Record<string, string> {
  try {
    return JSON.parse(process.env.GUMROAD_LINKS || "{}") as Record<string, string>;
  } catch {
    return {};
  }
}
/**
 * The Gumroad link for a plan. GUMROAD_LINKS may hold, besides "pro": "pro_trial" (the product WITH a free trial, used for the
 * "Start free trial" button) and "pro_paid" (the same product WITHOUT a trial, for people whose trial is already used).
 * Missing ones fall back to the plain plan link.
 */
export const checkoutLink = (plan: string, o?: { trial?: boolean }): string => {
  const l = links();
  if (o?.trial === true) return l[`${plan}_trial`] ?? l[plan] ?? "";
  if (o?.trial === false) return l[`${plan}_paid`] ?? l[plan] ?? "";
  return l[plan] ?? "";
};

/** "https://x.gumroad.com/l/agv-pro?wanted=true" or "agv-pro" -> "agv-pro" (lowercase). */
const slugOf = (u: string): string => {
  const s = String(u ?? "").trim();
  if (!s) return "";
  try {
    return (new URL(s).pathname.split("/").filter(Boolean).pop() ?? "").toLowerCase();
  } catch {
    return s.split("?")[0].split("/").filter(Boolean).pop()?.toLowerCase() ?? "";
  }
};

/**
 * Optional, the most reliable way to connect products to plans.
 * GUMROAD_PRODUCT_MAP = {"bozaxq":"pro","abc123":"plus"}
 * Key = any name Gumroad uses for the product (the code after /l/ in its link, its custom permalink, or its short id).
 */
function productMap(): Record<string, PlanId> {
  try {
    const raw = JSON.parse(process.env.GUMROAD_PRODUCT_MAP || "{}") as Record<string, string>;
    const out: Record<string, PlanId> = {};
    for (const [k, v] of Object.entries(raw)) {
      const slug = slugOf(k);
      if (slug && PLANS.some((p) => p.id === v && p.price > 0)) out[slug] = v as PlanId;
    }
    return out;
  } catch {
    return {};
  }
}

/** Gumroad names a product in several ways (URL, short slug, custom slug). Any of them may match. */
export const planOfSlugs = (candidates: Array<string | undefined | null>): PlanId | null => {
  const wanted = new Set(candidates.map((c) => slugOf(String(c ?? ""))).filter(Boolean));
  if (!wanted.size) return null;
  const map = productMap();
  for (const w of wanted) if (map[w]) return map[w];
  for (const [key, url] of Object.entries(links())) {
    if (wanted.has(slugOf(url))) return key.replace(/_(trial|paid)$/, "") as PlanId;
  }
  return null;
};

/** Last resort: the product title says which plan it is, for example "AgenticVenus Pro" or "Venus Max 2x". */
export function planOfName(name: unknown): PlanId | null {
  const n = String(name ?? "").toLowerCase();
  if (!n) return null;
  if (/\bultra\b/.test(n)) return "ultra";
  if (/\bmax\s*-?\s*2x\b|\bmax2x\b/.test(n)) return "max2x";
  if (/\bmax\b/.test(n)) return "max";
  if (/\bplus\b/.test(n)) return "plus";
  if (/\bpro\b/.test(n)) return "pro";
  return null;
}

async function gr(path: string): Promise<any> {
  const tok = process.env.GUMROAD_ACCESS_TOKEN;
  if (!tok) throw new Error("GUMROAD_ACCESS_TOKEN is not set on the server.");
  const sep = path.includes("?") ? "&" : "?";
  const r = await fetch(`https://api.gumroad.com/v2${path}${sep}access_token=${encodeURIComponent(tok)}`, { signal: AbortSignal.timeout(15_000) });
  const j = await r.json().catch(() => null);
  if (!r.ok || !j?.success) throw new Error(`Gumroad API: ${String(j?.message ?? r.status).slice(0, 160)}`);
  return j;
}
/** A ping is not signed, so every sale is confirmed again with Gumroad's own API before anyone gets a plan. */
export const fetchSale = async (id: string) => (await gr(`/sales/${encodeURIComponent(id)}`)).sale as Sale;
export const fetchSubscriber = async (id: string) => (await gr(`/subscribers/${encodeURIComponent(id)}`)).subscriber as Record<string, any>;
export const fetchProduct = async (id: string) => (await gr(`/products/${encodeURIComponent(id)}`)).product as Record<string, any>;

export async function logEvent(kind: string, data: Record<string, unknown>) {
  try {
    await db().collection("billingEvents").add({ at: Date.now(), kind, ...JSON.parse(JSON.stringify(data)) });
  } catch {
    /* the log is best effort */
  }
}

/** Monthly sale -> 31 days, yearly sale -> 366 days. */
export const periodOf = (sale: Sale): number => (/year/i.test(String(sale.recurrence ?? "")) ? 366 : 31) * DAY;

/** Which plan did this sale buy? Tries every name Gumroad uses, then the product itself, then the product title. */
export async function planOfSale(
  sale: Sale,
  extraNames: Array<string | undefined | null> = [],
  productCache?: Map<string, Record<string, any> | null>
): Promise<PlanId | null> {
  const names = [sale.product_permalink, sale.permalink, sale.short_product_id, ...extraNames];
  const direct = planOfSlugs(names);
  if (direct) return direct;

  let product: Record<string, any> | null = null;
  if (sale.product_id) {
    const pid = String(sale.product_id);
    const cached = productCache?.get(pid);
    if (cached !== undefined) product = cached;
    else {
      product = await fetchProduct(pid).catch(() => null);
      productCache?.set(pid, product);
    }
  }
  const viaProduct = product ? planOfSlugs([product.custom_permalink, product.short_url, product.url, product.id]) : null;
  return viaProduct ?? planOfName(sale.product_name) ?? planOfName(product?.name);
}

/** Email of a signed-up user, only when Firebase says the email is verified (so nobody can claim a stranger's purchase). */
async function verifiedUidByEmail(email: unknown): Promise<string | null> {
  const e = String(email ?? "").trim().toLowerCase();
  if (!e) return null;
  try {
    const u = await getAdminAuth().getUserByEmail(e);
    return u.emailVerified ? u.uid : null;
  } catch {
    return null;
  }
}

/**
 * Who paid? Three ways, strongest first:
 *  1. our signed checkout link (uid + plan + signature came back in the ping)
 *  2. the subscription / sale is already known (renewals, restarts)
 *  3. the buyer's email matches a verified signed-in user (when Gumroad did not send our link parameters)
 */
export async function resolveBuyer(
  sale: Sale,
  plan: PlanId,
  p: { uid?: string; plan?: string; sig?: string }
): Promise<{ uid: string; how: "signed" | "subscription" | "email" } | null> {
  if (p.uid && p.plan === plan && p.sig && verifyCheckout(p.uid, plan, p.sig)) return { uid: p.uid, how: "signed" };
  const known = (await uidByKey(String(sale.subscription_id ?? ""))) ?? (await uidByKey(String(sale.id ?? "")));
  if (known) return { uid: known.uid, how: "subscription" };
  const byEmail = await verifiedUidByEmail(sale.email);
  if (byEmail) return { uid: byEmail, how: "email" };
  return null;
}

/** Returns false when a lower plan from an OLD subscription tried to replace a higher active plan. */
/**
 * Gumroad free trial: the first sale of a trial costs 0 and carries the day of the first charge.
 *  trialEndsAt  = when the trial ends (access is given until then, the first charge arrives with a new sale ping)
 *  expiredTrial = a zero-price sale whose trial is already over (an old ping delivered again): it must not give access
 */
export async function trialOfSale(sale: Sale, now = Date.now()): Promise<{ trialEndsAt?: number; expiredTrial?: boolean }> {
  const raw = sale.free_trial_ends_on ?? sale.free_trial_ends_at ?? sale.free_trial_ends;
  let end = Date.parse(String(raw ?? ""));
  const zero = Number(sale.price ?? NaN) === 0 || Number(sale.amount_cents ?? NaN) === 0 || sale.free_trial === true;
  if (!end && (zero || raw) && sale.subscription_id) {
    const s = await fetchSubscriber(String(sale.subscription_id)).catch(() => null);
    end = Date.parse(String(s?.free_trial_ends_at ?? ""));
  }
  if (!zero && !end) return {};
  if (!end) end = (Date.parse(String(sale.created_at ?? "")) || now) + TRIAL_MS(); // Gumroad did not say: use our own trial length
  if (end <= now && zero) return { expiredTrial: true };
  return end > now ? { trialEndsAt: end } : {};
}

export async function activatePlan(
  uid: string,
  plan: PlanId,
  o: { subscriptionId?: string; saleId?: string; email?: string; periodMs: number; at: number; trialEndsAt?: number }
): Promise<boolean> {
  // always remember which subscription / sale belongs to this user, so later events find them
  for (const k of [o.subscriptionId, o.saleId]) if (k) await db().collection("billingIndex").doc(k).set({ uid, plan, at: Date.now() });

  const cur = (await planRef(uid).get()).data() as PlanDoc | undefined;
  const curId = effectivePlan(cur);
  const sameSub = Boolean(o.subscriptionId) && cur?.subscriptionId === o.subscriptionId;
  if (!sameSub && !cur?.cancelled && curId !== "free" && planById(plan).price < planById(curId).price) {
    await logEvent("ignored_lower_plan", { uid, plan, current: curId, saleId: o.saleId, subscriptionId: o.subscriptionId });
    return false;
  }

  const trial = Boolean(o.trialEndsAt && o.trialEndsAt > Date.now());
  const renewsAt = trial ? (o.trialEndsAt as number) : o.at + o.periodMs;
  const doc: Record<string, unknown> = {
    plan, status: "active", cancelled: false, renewsAt, accessUntil: renewsAt + (trial ? TRIAL_GRACE_MS : GRACE_MS),
    trial,
    ...(trial ? { trialEndsAt: o.trialEndsAt, trialUsedAt: cur?.trialUsedAt ?? Date.now() } : { trialEndsAt: FieldValue.delete() }),
    subscriptionId: o.subscriptionId ?? FieldValue.delete(),
    ...(o.saleId ? { saleId: o.saleId } : {}),
    ...(o.email ? { email: o.email } : {}),
    updatedAt: Date.now(),
  };
  await planRef(uid).set(doc, { merge: true });
  await logEvent("activated", { uid, plan, trial, saleId: o.saleId, subscriptionId: o.subscriptionId });
  // a new plan (or the first paid charge after the trial) must work AT ONCE: lift the old limit hold and give a fresh window
  await releaseAfterUpgrade(uid, curId !== plan || Boolean(cur?.trial) !== trial);
  return true;
}

/** True when this subscription / sale is the one that currently powers the user's plan. Old ones must not end it. */
export async function isCurrentPlanKey(uid: string, key: string): Promise<boolean> {
  const cur = (await planRef(uid).get()).data() as PlanDoc | undefined;
  if (!cur) return true;
  if (!cur.subscriptionId && !cur.saleId) return true;
  return cur.subscriptionId === key || cur.saleId === key;
}

export async function markCancelled(uid: string) {
  const cur = (await planRef(uid).get()).data() as PlanDoc | undefined;
  // paid period stays usable; no renewal will arrive, so access simply runs out
  await planRef(uid).set({ cancelled: true, accessUntil: cur?.renewsAt ?? Date.now(), updatedAt: Date.now() }, { merge: true });
  await logEvent("cancelled", { uid });
}

/** True when this account already had its free trial (one trial per account). */
export async function trialAlreadyUsed(uid: string): Promise<boolean> {
  try { return Boolean(((await planRef(uid).get()).data() as PlanDoc | undefined)?.trialUsedAt); } catch { return false; }
}

export async function endPlan(uid: string, why: string) {
  await planRef(uid).set({ status: "ended", accessUntil: 0, updatedAt: Date.now() }, { merge: true });
  await logEvent("ended", { uid, why });
}

export async function uidByKey(key: string): Promise<{ uid: string; plan: PlanId } | null> {
  if (!key) return null;
  const d = (await db().collection("billingIndex").doc(key).get()).data() as { uid?: string; plan?: PlanId } | undefined;
  return d?.uid ? { uid: d.uid, plan: (d.plan ?? "free") as PlanId } : null;
}

export async function saveUnclaimed(saleId: string, data: Record<string, unknown>) {
  await db().collection("billingUnclaimed").doc(saleId || String(Date.now())).set({ at: Date.now(), ...JSON.parse(JSON.stringify(data)) }, { merge: true });
}

// ---------------- "I paid but my plan does not show": ask Gumroad directly ----------------
const lastSync = new Map<string, number>();

/**
 * Looks up the signed-in user's purchases on Gumroad (by their verified email) and activates the best live one.
 * This rescues payments whose ping never arrived, was rejected, or could not be tied to a user.
 */
export async function syncFromGumroad(uid: string): Promise<{ plan: PlanId | null; note: string }> {
  const now = Date.now();
  if (now - (lastSync.get(uid) ?? 0) < 10_000) return { plan: null, note: "Checked a moment ago. Try again in a few seconds." };
  if (lastSync.size > 500) lastSync.clear();
  lastSync.set(uid, now);

  const user = await getAdminAuth().getUser(uid);
  const email = String(user.email ?? "").trim();
  if (!email) return { plan: null, note: "Your account has no email, so a purchase cannot be matched." };
  if (!user.emailVerified) return { plan: null, note: "Verify your sign-in email first, then check again." };

  const j = await gr(`/sales?email=${encodeURIComponent(email)}`);
  const sales: Sale[] = Array.isArray(j.sales) ? j.sales.slice(0, 20) : [];
  const cache = new Map<string, Record<string, any> | null>();

  let best: { plan: PlanId; sale: Sale; at: number; periodMs: number; cancelled: boolean; subId: string; trialEndsAt?: number } | null = null;
  for (const sale of sales) {
    if (sale.refunded || sale.chargebacked || sale.disputed) continue;
    const plan = await planOfSale(sale, [], cache);
    if (!plan) continue;
    const at = Date.parse(String(sale.created_at ?? "")) || 0;
    const periodMs = periodOf(sale);
    const tr = await trialOfSale(sale, now);
    if (tr.expiredTrial) continue; // a trial sale whose trial is over: the real charge is a different sale
    if (!at || (!tr.trialEndsAt && at + periodMs + GRACE_MS <= now)) continue; // too old to still give access

    const subId = sale.subscription_id ? String(sale.subscription_id) : "";
    let cancelled = false;
    if (subId) {
      const s = await fetchSubscriber(subId).catch(() => null);
      if (s && (s.ended_at || ["ended", "failed_payment", "fully_refunded"].includes(String(s.status)))) continue;
      cancelled = Boolean(s?.cancelled_at);
    }

    const better =
      !best ||
      planById(plan).price > planById(best.plan).price ||
      (plan === best.plan && at > best.at);
    if (better) best = { plan, sale, at, periodMs, cancelled, subId, trialEndsAt: tr.trialEndsAt };
  }

  if (!best) return { plan: null, note: `No active purchase found for ${email}. If you paid with a different email, tell support the email you used.` };

  const cur = (await planRef(uid).get()).data() as PlanDoc | undefined;
  const alreadyOk = best.trialEndsAt
    ? effectivePlan(cur) === best.plan && Boolean(cur?.trial) && cur?.trialEndsAt === best.trialEndsAt
    : effectivePlan(cur) === best.plan && !cur?.trial && Number(cur?.renewsAt || 0) >= best.at + best.periodMs;
  if (!alreadyOk) {
    await activatePlan(uid, best.plan, {
      subscriptionId: best.subId || undefined,
      saleId: String(best.sale.id ?? ""),
      email,
      periodMs: best.periodMs,
      at: best.at,
      trialEndsAt: best.trialEndsAt,
    });
    if (best.cancelled) await markCancelled(uid);
    await logEvent("synced", { uid, plan: best.plan, saleId: best.sale.id });
  }
  return { plan: best.plan, note: best.trialEndsAt ? "Free trial found and started." : "Purchase found." };
}
