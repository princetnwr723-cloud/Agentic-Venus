// Phase 3: one-minute setup, the pure part (tested in scripts/tests/setup-minute.test.mjs).
// A new user connects tools in one click, sees the first useful job at once, and a coworker
// added from the marketplace (or pointed to from onboarding) arrives with a ready first task.
// This file only decides and words things; connecting, cards and chats stay in the flows that
// already exist (Composio connect, the proactive Yes/No cards, marketplace install).
import { ONBOARD_TOOLS, parseOnboardStep, type OnboardStep } from "./onboarding-core.ts";
import { starterJobs } from "./proactive-start-core.ts";

/** The six day-one tools: onboarding id, the Composio slug a one-click connect uses, and the
 *  bundled real-logo brand (public/logos/<brand>.svg, via lib/brand-logos). Label/why are the
 *  onboarding copy, not a second copy of it. */
const SLUG: Record<string, { slug: string; brand: string }> = {
  gmail: { slug: "gmail", brand: "gmail" },
  calendar: { slug: "googlecalendar", brand: "googlecalendar" },
  github: { slug: "github", brand: "github" },
  slack: { slug: "slack", brand: "slack" },
  notion: { slug: "notion", brand: "notion" },
  sheets: { slug: "googlesheets", brand: "googlesheets" },
};
export type SetupTool = { id: string; label: string; why: string; slug: string; brand: string };
export const SETUP_TOOLS: SetupTool[] = ONBOARD_TOOLS.map((t) => ({ ...t, ...SLUG[t.id] }));
export const setupToolBySlug = (slug: string): SetupTool | null =>
  SETUP_TOOLS.find((t) => t.slug === String(slug ?? "").toLowerCase()) ?? null;
/** Which of the six are connected, given the connected Composio slugs from /api/composio state. */
export function connectedSetupTools(slugs: readonly string[] | null | undefined): string[] {
  const on = new Set((slugs ?? []).map((s) => String(s).toLowerCase()));
  return SETUP_TOOLS.filter((t) => on.has(t.slug)).map((t) => t.id);
}

/** The first job to show the moment a tool connects: the proactive engine's own top starter
 *  job for that tool, so the preview and the Yes/No card that follows never disagree. */
export function firstTaskForTool(toolId: string): { tool: string; label: string; title: string; why: string } | null {
  const tool = SETUP_TOOLS.find((t) => t.id === toolId);
  if (!tool) return null;
  const job = starterJobs(tool.id)[0];
  return job ? { tool: tool.id, label: tool.label, title: job.title, why: job.why } : null;
}
/** Best first task across everything connected so far (highest starter score wins). */
export function bestFirstTask(connectedIds: readonly string[]): ReturnType<typeof firstTaskForTool> {
  let best: { score: number; task: NonNullable<ReturnType<typeof firstTaskForTool>> } | null = null;
  for (const id of connectedIds) {
    const task = firstTaskForTool(id);
    const score = starterJobs(id)[0]?.score ?? 0;
    if (task && (!best || score > best.score)) best = { score, task };
  }
  return best?.task ?? null;
}

// ---------- progress in one clear line, and resume where it was left ----------
export type SetupState = { step: OnboardStep; connectedTools: string[]; updatedAt: number };
export const SETUP_STATE_KEY = (uid: string) => `av:setup-minute:${uid}`;

/** Saved setup, sanitised: unknown steps/tools are dropped, never trusted as-is. */
export function parseSetupState(raw: unknown): SetupState | null {
  let v: unknown = raw;
  if (typeof raw === "string") { try { v = JSON.parse(raw); } catch { return null; } }
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const step = parseOnboardStep(o.step);
  if (!step) return null;
  const known = new Set(SETUP_TOOLS.map((t) => t.id));
  const connectedTools = [...new Set((Array.isArray(o.connectedTools) ? o.connectedTools : [])
    .filter((x): x is string => typeof x === "string" && known.has(x)))];
  return { step, connectedTools, updatedAt: Number.isFinite(Number(o.updatedAt)) ? Number(o.updatedAt) : 0 };
}
export const serializeSetupState = (s: SetupState): string =>
  JSON.stringify({ step: s.step, connectedTools: [...new Set(s.connectedTools)], updatedAt: s.updatedAt });

/**
 * A setup that was started and left midway resumes on the same step, even if the AI key now
 * exists or the user closed it with the X. Only a finished/dismissed setup stays closed, and
 * a failed keys load never pops it over an existing account.
 */
export function shouldResumeSetup(o: {
  signedIn: boolean; keysLoading: boolean; keysError?: boolean; dismissed: boolean; saved: SetupState | null;
}): boolean {
  if (!o.signedIn || o.keysLoading || o.dismissed || !o.saved) return false;
  if (o.keysError && o.saved.step === "ai") return false;
  return o.saved.step !== "done";
}

const STEP_NO: Record<OnboardStep, number> = { ai: 1, tools: 2, computer: 3, done: 3 };
/** One line the user can read at a glance, plus the bar width. Three steps, about a minute. */
export function setupProgress(o: {
  step: OnboardStep; aiConnected: boolean; connectedTools: readonly string[]; computerReady: boolean;
}): { line: string; percent: number } {
  const tools = [...new Set(o.connectedTools)].filter((id) => SETUP_TOOLS.some((t) => t.id === id)).length;
  if (o.step === "done") return { line: "Setup done · AI ✓ · " + (tools ? `${tools} tool${tools === 1 ? "" : "s"} connected` : "no tools yet") + " · your first job is ready below", percent: 100 };
  const parts = [
    `Step ${STEP_NO[o.step]} of 3`,
    o.aiConnected ? "AI ✓" : "AI next",
    tools ? `${tools} tool${tools === 1 ? "" : "s"} connected ✓` : "tools next",
    o.computerReady ? "computer ✓" : "computer last",
    "about a minute in all",
  ];
  const done = (o.aiConnected ? 1 : 0) + (tools ? 1 : 0) + (o.computerReady ? 1 : 0);
  return { line: parts.join(" · "), percent: Math.round((done / 3) * 100) };
}

// ---------- a ready coworker recipe: the first task, prepared on day one ----------
export type CoworkerRecipe = {
  title: string; why: string; steps: string[]; detail: string;
  /** Short tappable command (the chat caps [[NEXT:..]] buttons at 90 chars). */
  prompt: string; altPrompt: string;
  /** App labels that must be connected before the prompt can run (empty = ready now). */
  connectFirst: string[];
};
type ListingLike = {
  name?: string; tagline?: string; category?: string; kind?: string;
  agent?: { tool?: string; requires?: string[] } | null;
};
/** Community listing text is untrusted: keep it short and unable to break the [[NEXT:..]] marker. */
const clean = (v: unknown, max: number) =>
  String(v ?? "").replace(/[\[\]|<>\r\n]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
const CONNECTOR_LABEL: Record<string, string> = {
  google: "Google Workspace", microsoft: "Microsoft 365", slack: "Slack", github_oauth: "GitHub",
  notion_oauth: "Notion", linear: "Linear", hubspot: "HubSpot", shopify: "Shopify", youtube: "YouTube",
  x: "X", linkedin: "LinkedIn", meta: "Facebook + Instagram",
};
const labelOf = (id: string) => id.split("|").map((x) => CONNECTOR_LABEL[x] ?? clean(x, 30)).join(" or ");

/** First task by what the coworker is trained on, then by its tool kind, then its category.
 *  Prompts are our templates (never the listing's own instructions), drafts/read-only first. */
const BY_APP: Array<[RegExp, string, string, string]> = [
  [/google|microsoft/, "Sort the work waiting in my inbox", "Sort my inbox and draft replies", "Read my unread mail from the last 3 days, sort it into needs me / can wait / noise, and draft replies for the ones that need an answer. Do not send anything."],
  [/github/, "Review what is waiting on me in GitHub", "Review my GitHub queue", "List pull requests waiting for my review and issues assigned to me, oldest first, with a suggested order. Do not comment, approve or merge anything."],
  [/slack/, "Summarise what I missed in Slack", "Summarise what I missed in Slack", "Read my busy Slack channels from the last 24 hours and bring me only decisions, open questions and mentions that need me. Do not post anything."],
  [/notion/, "Turn my recent notes into next steps", "Turn my notes into next steps", "Read my Notion pages changed this week and pull out open tasks, owners and deadlines into one list. Do not edit any page."],
  [/hubspot/, "Find the leads that went quiet", "Find my quiet leads", "List deals and contacts with no activity in the last 7 days, biggest first, and draft a revival message for each. Do not send or update anything."],
  [/shopify/, "Check my store for anything needing attention", "Check my store for problems", "Look at recent orders, low stock and abandoned checkouts, and list what needs attention first. Do not change anything."],
  [/youtube|x|linkedin|meta|tiktok|threads/, "Plan my next three posts", "Plan my next three posts", "Look at what I posted recently, then draft my next three posts with hooks. Do not post anything."],
];
const BY_TOOL: Record<string, [string, string, string]> = {
  code: ["Build a small first version for me", "Build me a small first version", "Ask me one question about what to build, then build a small working first version and show me a preview."],
  research: ["Research my most important question", "Research my top question", "Ask me the one question that matters most right now, research it from several sources, and report with links."],
  email: ["Draft my hardest email", "Draft my hardest email", "Ask me who it is to and what outcome I want, then draft it in my voice. Do not send anything."],
  video: ["Make my first short video", "Make my first short video", "Ask me the topic and where it will be posted, then script and make a first short video for my approval."],
  pc: ["Do my first browser job for me", "Do a browser job for me", "Ask me one job you can do in the browser, do it step by step, and ask before anything sends, posts or pays."],
  think: ["Plan my week with me", "Plan my week with me", "Ask me my top three outcomes for this week, then turn them into a simple day-by-day plan."],
};

export function coworkerRecipe(l: ListingLike): CoworkerRecipe {
  const name = clean(l?.name, 60) || "Your coworker";
  const requires = (Array.isArray(l?.agent?.requires) ? l.agent!.requires! : []).filter((x) => typeof x === "string").slice(0, 4);
  const connectFirst = requires.map(labelOf);
  const hit = BY_APP.find(([re]) => requires.some((r) => re.test(r)));
  const [title, prompt, detail] = hit ? [hit[1], hit[2], hit[3]] : BY_TOOL[String(l?.agent?.tool ?? "think")] ?? BY_TOOL.think;
  const tagline = clean(l?.tagline, 140);
  return {
    title,
    why: tagline
      ? `${name} is ready on day one: ${tagline.charAt(0).toLowerCase()}${tagline.slice(1)}`
      : `${name} is ready on day one, with a first task already prepared.`,
    steps: [
      ...(connectFirst.length ? [`Connect ${connectFirst.join(" and ")} (one click, sign in on their own page)`] : []),
      "Tap the first task below — it is already written for you",
      "Approve the result; nothing sends, posts or pays without your yes",
    ],
    detail,
    prompt,
    altPrompt: "What else can you do for me first?",
    connectFirst,
  };
}

/** The welcome message a newly added coworker opens with: recipe + two tappable commands
 *  (the chat's existing [[NEXT:a|b]] buttons), so day one starts with one tap, not a blank box. */
export function coworkerWelcome(l: ListingLike): string {
  const r = coworkerRecipe(l);
  const name = clean(l?.name, 60) || "Your coworker";
  const lines = [
    `Hi, I am ${name}. I am set up and ready — here is a first job I can do for you today:`,
    `**${r.title}** — ${r.detail}`,
    ...r.steps.map((s, i) => `${i + 1}. ${s}`),
    r.connectFirst.length
      ? `Connect ${r.connectFirst.join(" and ")} first, then tap the task below and I will start.`
      : "Tap the task below and I will start. Nothing sends, posts or pays without your approval.",
  ];
  const next = [r.prompt, r.altPrompt].map((x) => x.replace(/[|[\]]/g, " ").replace(/\s+/g, " ").trim().slice(0, 90));
  return `${lines.join("\n")}\n[[NEXT:${next.join("|")}]]`;
}
