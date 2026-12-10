// Single source of truth for plans. Safe to import from client AND server code.
//
// FOUR plans:
//   Free  $0    you bring your own AI key AND your own E2B key (the cloud computer runs on YOUR E2B account)
//   Pro   $29   cloud computer included: 30 hours / month, bring your own AI
//   Plus  $59   cloud computer included: 60 hours / month, bring your own AI
//   Max   $100  cloud computer included: 100 hours / month, bring your own AI
//
// Paid plans are "Coming soon": the buy buttons are switched off until NEXT_PUBLIC_PAID_PLANS_OPEN=true is set in the environment
// (the server refuses a checkout too, see app/api/billing/checkout/route.ts). Nothing else has to change when you open them.
// The platform E2B key (E2B_API_KEY on the server) is used ONLY for people on a paid plan (and the owner); a Free account must save its own key.
// If you change a price here, change the Paddle price too: the checkout is built from this file, so they always match.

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
  /** true = the cloud computer is paid for by the person's own E2B account (Free). */
  ownE2bKey: boolean;
  mult: number; // kept for older code: relative size of the plan (cloud hours / 30, Free = 1)
  rel: string; // short hint shown to people, e.g. "30 hours / month"
  tokens: number | null; // AI is always the person's own key, so we never meter AI tokens (null = not limited by us)
  pcSeconds: number | null; // cloud computer seconds per window (null = not limited by us)
  alwaysOn: boolean;
  windowHours: number; // paid plans: one monthly window (30 days). Free: nothing to count.
  videosPerDay: number;
  sitesPerDay: number;
  earlyLevel: number; // 0 = none. Gate future features with hasEarly(plan, level)
  perks: string[]; // short list used in small places (limit popup, docs)
  features: PlanFeature[]; // the full check / cross list shown on the plans page
};

/** Paid plans can be bought only when this is on. Default OFF = "Coming soon". */
export const paidPlansOpen = (): boolean =>
  String((typeof process !== "undefined" ? process.env?.NEXT_PUBLIC_PAID_PLANS_OPEN : "") ?? "").trim().toLowerCase() === "true";

export const COMING_SOON_TEXT = "Paid plans are coming soon. For now use the Free plan with your own E2B key.";

/** Plans a person can actually pay for. */
export const sellablePlans = () => PLANS.filter((p) => p.price > 0);

/** The 30-day window a paid plan's cloud hours are counted in. */
export const MONTH_HOURS = 24 * 30;

/** Videos / websites per day are not a selling point any more: they are only a safety net. */
const SAFETY_PER_DAY = 1000;

type Step = { id: PlanId; name: string; price: number; tagline: string; blurb: string; badge?: string; hours: number | null; early: number };

const STEPS: Step[] = [
  { id: "free", name: "Free", price: 0, tagline: "Put your first teammates to work and see what they do.", blurb: "Free to start. Bring your own AI key and your own E2B key.", hours: null, early: 0 },
  { id: "pro", name: "Pro", price: 29, tagline: "Every teammate your business needs, working every day.", blurb: "Cloud computer included. 30 hours every month.", badge: "Recommended", hours: 30, early: 1 },
  { id: "plus", name: "Plus", price: 59, tagline: "Run a bigger team with twice the cloud time.", blurb: "Cloud computer included. 60 hours every month.", hours: 60, early: 2 },
  { id: "max", name: "Max", price: 100, tagline: "Work like a company. The most cloud time.", blurb: "Cloud computer included. 100 hours every month.", hours: 100, early: 3 },
];

const hoursText = (h: number) => `${h} hours / month`;

function featuresFor(s: Step): PlanFeature[] {
  const cloud: PlanFeature = s.hours === null
    ? { label: "Cloud computer", included: true, note: "on your own E2B key" }
    : { label: "Cloud computing", included: true, note: hoursText(s.hours) };
  return [
    { label: "Unlimited teammates", included: true },
    { label: "Invite your whole team for free", included: true },
    { label: "Bring your own AI", included: true },
    cloud,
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
    ownE2bKey: s.hours === null,
    mult,
    rel: s.hours === null ? "your own E2B key" : hoursText(s.hours),
    tokens: null,
    pcSeconds: s.hours === null ? null : Math.min(s.hours * 3600, windowSeconds),
    alwaysOn: false,
    windowHours: MONTH_HOURS,
    videosPerDay: SAFETY_PER_DAY,
    sitesPerDay: SAFETY_PER_DAY,
    earlyLevel: s.early,
    perks: s.hours === null
      ? ["Bring your own AI key", "Cloud computer on your own E2B key", "Unlimited teammates", "Chat, memory and skills"]
      : [`Cloud computing: ${hoursText(s.hours)}`, "Bring your own AI", "No E2B key needed", "Unlimited teammates"],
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
