// Single source of truth for plans. Safe to import from client AND server code.
//
// THREE plans for sale (limits table: lib/plan-limits.ts — tokens/week across all surfaces,
// cloud hours, dive minutes, parallel agents, group size, uploads, storage).
// Trial-only since 23 Dec 2026: new accounts start with the $1/$5 trial; there is
// no free agent usage. The internal "free" row below is only the no-plan state
// (history/files/settings stay readable; the agent does not run).
//   Pro   $29   20M tokens/week · 30 cloud hours/month · 4 vCPU + 4 GiB RAM · 200 dive minutes/month
//   Plus  $59   50M tokens/week · 60 cloud hours/month · 4 vCPU + 8 GiB RAM · 600 dive minutes/month
//   Max   $100  100M tokens/week · 100 cloud hours/month · 8 vCPU + 8 GiB RAM · 1800 dive minutes/month
// Coworkers are UNLIMITED on every plan including Free (Prince, 22 Dec 2026).
//
// Paid plans are sold through Whop (lib/whop-server.ts; Gumroad kept dormant): the buy buttons are ON.
// NEXT_PUBLIC_PAID_PLANS_OPEN=false closes them again (maintenance / pause).
// The platform E2B key (E2B_API_KEY on the server) is used ONLY for people on a paid plan (and the owner); a Free account must save its own key.
// If you change a price here, change the Whop plan price too.

export type PlanId = "free" | "pro" | "plus" | "max";

export type PlanFeature = { label: string; included: boolean; note?: string };

export type PlanDef = {
  id: PlanId;
  name: string;
  price: number; // USD per month
  tagline: string;
  blurb: string; // the short line under the plan name on the plans page
  badge?: string;
  /** Cloud computing hours per month on the platform's E2B account. null = not limited by us (Free runs on the person's own E2B key). */
  cloudHours: number | null;
  /** Size of the cloud browser/computer machine for this plan (fixed when the sandbox is created). */
  machine: { vCpu: number; ramGiB: number };
  /** true = the cloud computer is paid for by the person's own E2B account (Free). */
  ownE2bKey: boolean;
  mult: number; // kept for older code: relative size of the plan (cloud hours / 30, Free = 1)
  rel: string; // short hint shown to people, e.g. "30 hours / month"
  tokens: number; // AI tokens per WEEK across all surfaces (lib/plan-limits.ts); resets Monday UTC
  pcSeconds: number | null; // cloud computer seconds per window (null = not limited by us)
  alwaysOn: boolean;
  windowHours: number; // paid plans: one monthly window (30 days). Free: nothing to count.
  videosPerDay: number;
  sitesPerDay: number;
  earlyLevel: number; // 0 = none. Gate future features with hasEarly(plan, level)
  perks: string[]; // short list used in small places (limit popup, docs)
  features: PlanFeature[]; // the full check / cross list shown on the plans page
};

/** Paid plans can be bought. ON by default; NEXT_PUBLIC_PAID_PLANS_OPEN=false pauses sales. */
export const paidPlansOpen = (): boolean =>
  String((typeof process !== "undefined" ? process.env?.NEXT_PUBLIC_PAID_PLANS_OPEN : "") ?? "").trim().toLowerCase() !== "false";

export const COMING_SOON_TEXT = "Plans are paused for a short while. Your chats, files and settings stay safe.";

/** Plans a person can actually pay for. */
export const sellablePlans = () => PLANS.filter((p) => p.price > 0);

/** The 30-day window a paid plan's cloud hours are counted in. */
export const MONTH_HOURS = 24 * 30;

/** Videos / websites per day are not a selling point any more: they are only a safety net. */
const SAFETY_PER_DAY = 1000;

type Step = { id: PlanId; name: string; price: number; tagline: string; blurb: string; badge?: string; hours: number | null; early: number; vCpu: number; ramGiB: number };

const STEPS: Step[] = [
  { id: "free", name: "No plan yet", price: 0, tagline: "Start your trial to run your agent.", blurb: "$1 for 3 days, then $29/mo. Your chats, files and settings stay safe.", hours: null, early: 0, vCpu: 2, ramGiB: 2 },
  { id: "pro", name: "Pro", price: 29, tagline: "Every teammate your business needs, working every day.", blurb: "Cloud computer included. 30 hours every month.", badge: "Recommended", hours: 30, early: 1, vCpu: 4, ramGiB: 4 },
  { id: "plus", name: "Plus", price: 59, tagline: "Run a bigger team with twice the cloud time.", blurb: "Cloud computer included. 60 hours every month.", hours: 60, early: 2, vCpu: 4, ramGiB: 8 },
  { id: "max", name: "Max", price: 100, tagline: "Work like a company. The most cloud time.", blurb: "Cloud computer included. 100 hours every month.", hours: 100, early: 3, vCpu: 8, ramGiB: 8 },
];

const hoursText = (h: number) => `${h} hours / month`;

function featuresFor(s: Step): PlanFeature[] {
  const cloud: PlanFeature = s.hours === null
    ? { label: "Cloud computer", included: true, note: "on your own E2B key" }
    : { label: "Cloud computing", included: true, note: hoursText(s.hours) };
  const TOKENS: Record<PlanId, string> = { free: "5M / week", pro: "20M / week", plus: "50M / week", max: "100M / week" };
  const DIVE: Record<PlanId, string> = { free: "5 in-chat + 10 / month", pro: "200 min / month", plus: "600 min / month", max: "1800 min / month" };
  return [
    { label: "Unlimited coworkers", included: true },
    { label: "AI tokens", included: true, note: TOKENS[s.id] },
    { label: "Venus Dive", included: true, note: DIVE[s.id] },
    { label: "Bring your own AI", included: true },
    cloud,
    { label: "Cloud machine size", included: true, note: `${s.vCpu} vCPU · ${s.ramGiB} GB RAM` },
    s.hours === null
      ? { label: "Your own E2B key needed", included: true, note: "add it in Settings" }
      : { label: "E2B key not needed", included: true, note: "included" },
    { label: "Desktop and mobile app", included: true },
    { label: "MCP, apps and API", included: true },
    { label: "SSO", included: false },
    { label: "SLA", included: false },
  ];
}

export const PLANS: PlanDef[] = STEPS.map((s) => {
  const mult = s.hours === null ? 1 : s.hours / 30;
  const windowSeconds = MONTH_HOURS * 3600;
  return {
    id: s.id,
    name: s.name,
    price: s.price,
    tagline: s.tagline,
    blurb: s.blurb,
    ...(s.badge ? { badge: s.badge } : {}),
    cloudHours: s.hours,
    machine: { vCpu: s.vCpu, ramGiB: s.ramGiB },
    ownE2bKey: s.hours === null,
    mult,
    rel: s.hours === null ? "your own E2B key" : hoursText(s.hours),
    tokens: ({ free: 5_000_000, pro: 20_000_000, plus: 50_000_000, max: 100_000_000 } as Record<PlanId, number>)[s.id],
    pcSeconds: s.hours === null ? null : Math.min(s.hours * 3600, windowSeconds),
    alwaysOn: false,
    windowHours: MONTH_HOURS,
    videosPerDay: SAFETY_PER_DAY,
    sitesPerDay: SAFETY_PER_DAY,
    earlyLevel: s.early,
    perks: s.hours === null
      ? ["Bring your own AI key", "Cloud computer on your own E2B key", `${s.vCpu} vCPU · ${s.ramGiB} GB RAM machine`, "Unlimited coworkers", "5M tokens / week", "Chat, memory and skills"]
      : [`Cloud computing: ${hoursText(s.hours)}`, `${s.vCpu} vCPU · ${s.ramGiB} GB RAM machine`, "Bring your own AI", "No E2B key needed", "Unlimited coworkers"],
    features: featuresFor(s),
  };
});

/** Plans that existed before and are folded into Max (an old subscriber keeps working). */
const LEGACY: Record<string, PlanId> = { max2x: "max", ultra: "max" };

export const planById = (id: string): PlanDef => PLANS.find((p) => p.id === (LEGACY[id] ?? id)) ?? PLANS[0];
export const isPaid = (id: string) => PLANS.some((p) => p.id === (LEGACY[id] ?? id) && p.price > 0);
export const fullName = (p: PlanDef) => `AgenticVenus ${p.name}`;
export const nextPlan = (id: PlanId): PlanDef | null => {
  const i = PLANS.findIndex((p) => p.id === id);
  return i >= 0 && i < PLANS.length - 1 ? PLANS[i + 1] : null;
};

/** Gate a future feature: hasEarly(plan, 3) = Max and above. */
export const hasEarly = (id: PlanId, level: number) => planById(id).earlyLevel >= level;

export const fmtTokens = (n: number | null) =>
  n === null ? "Unlimited" : n >= 1_000_000 ? `${n / 1_000_000}M` : `${Math.round(n / 1000)}k`;

export function fmtDuration(seconds: number | null): string {
  if (seconds === null) return "Unlimited";
  if (seconds < 3600) return `${Math.max(1, Math.round(seconds / 60))} min`;
  if (seconds >= 48 * 3600) {
    const d = Math.round(seconds / 86400);
    return `${d} day${d === 1 ? "" : "s"}`;
  }
  const h = Math.round((seconds / 3600) * 10) / 10;
  return `${h} hour${h === 1 ? "" : "s"}`;
}

/** Machine size for a plan id (legacy ids fold into Max, unknown ids get the Free size). */
export const machineForPlan = (id: string): { vCpu: number; ramGiB: number } => planById(id).machine;

/** English label, e.g. "4 vCPU · 4 GB RAM". */
export const machineLabel = (id: string): string => {
  const m = machineForPlan(id);
  return `${m.vCpu} vCPU · ${m.ramGiB} GB RAM`;
};

/**
 * Awake cost per hour at E2B list rates ($0.000014/vCPU-second + $0.0000045/GiB-second).
 * Paused time is always $0. Free runs on the person's own E2B account, so this is what
 * their own credits pay; paid plans draw it from the included cloud hours.
 */
export const machineCostPerHourUsd = (id: string): number => machineCostForSize(machineForPlan(id));

/** Awake cost per hour for an explicit machine size (the server reports the real size per account). */
export const machineCostForSize = (m: { vCpu: number; ramGiB: number }): number =>
  (m.vCpu * 0.000014 + m.ramGiB * 0.0000045) * 3600;
