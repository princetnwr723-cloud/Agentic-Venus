// Browser click/scroll stability, pure logic. The cloud-browser runner
// (lib/pc-runner-script.ts, a self-contained script inside the sandbox) carries the
// same rules inline; this module is the tested source of truth for the dashboard,
// the headless browser and the tests.
//
// The iPad flight failure this fixes: the page jumped up/down on every capture so
// clicks landed wrong, the suggestion dropdown was typed into but never selected,
// the same field was retried for 38 steps / 8m28s, a past year (2023) was typed,
// and internal lines ([12] element numbers, yt-dlp logs) reached the owner.

/* ------------------------------------------------------------- step budget */

/**
 * A hard step budget per task kind. A flight/hotel/price search that has not found
 * prices in 16 steps is looping, not working — it must change strategy or hand
 * over with a link, not burn 38 steps. Counted list contracts keep their quota.
 */
export function stepBudgetForTask(task: string, contractQuota = 0): number {
  if (contractQuota > 0) return Math.min(220, 40 + contractQuota);
  const t = String(task ?? "").toLowerCase();
  if (/\b(flight|flights|hotel|hotels|train|trains|ticket|tickets|fare|fares)\b/.test(t)) return 16;
  if (/\b(price|prices|cheapest|compare|buy|order|shop|product)\b/.test(t)) return 20;
  if (/\b(login|log in|sign in|form|apply|register|book|booking)\b/.test(t)) return 24;
  if (/\b(research|report|leads|list|collect|scrape|audit|video|build|code|website|app)\b/.test(t)) return 60;
  return 40;
}

/** Clamp any requested budget: never the old practical-unlimited 10000. */
export function clampMaxSteps(requested: unknown, task: string, contractQuota = 0): number {
  const budget = stepBudgetForTask(task, contractQuota);
  const n = Math.floor(Number(requested));
  if (!Number.isFinite(n) || n <= 0) return budget;
  return Math.min(n, Math.max(budget, contractQuota > 0 ? 220 : 60));
}

/* ------------------------------------------------------------ loop detector */

export type LoopVerdict = {
  count: number;
  action: "continue" | "change_strategy" | "ask_or_finish";
  strategy: string;
};

const norm = (s: unknown) => String(s ?? "").toLowerCase().replace(/\s+/g, " ").trim().slice(0, 160);

/**
 * One signature per attempted action, keyed by WHAT it acts on (field label, button
 * label, URL), not by element number — numbers change every capture, which is how
 * the old exact-JSON detector missed the flight loop entirely.
 */
export function actionSignature(action: any): string {
  if (!action || typeof action !== "object") return norm(action);
  const type = norm(action.type || action.op || "");
  if (type === "browse" && Array.isArray(action.ops) && action.ops.length) {
    return "browse:" + action.ops.map((o: any) => actionSignature(o)).join("|") + (action.url ? `@${norm(action.url).replace(/^https?:\/\//, "").slice(0, 60)}` : "");
  }
  const target = norm(action.label || action.field || action.name || "");
  const value = norm(action.text ?? action.value ?? "");
  if (/^(type|type_label|type_focus|fill)$/.test(type)) return `type:${target || "field"}:${value}`;
  if (/^(click|click_label|double_click)$/.test(type)) return `click:${target || value || norm(action.id)}`;
  if (type === "press" || type === "key") return `key:${norm(action.key || action.keys)}`;
  if (type === "open_url" || type === "goto") return `open:${norm(action.url).replace(/^https?:\/\//, "")}`;
  if (type === "scroll") return `scroll:${norm(action.dir || action.direction || "down")}`;
  return `${type}:${target}:${value}`.slice(0, 200);
}

const STRATEGIES = [
  "Open a direct search-results URL with the whole search in the address bar instead of filling the form",
  "Use the keyboard: Tab to the field, type, wait for suggestions, ArrowDown then Enter, and verify the field value",
  "Pick a different element or a different site for the same job",
];

/**
 * Same action on the same field 3 times with no progress -> change strategy.
 * 5 times -> stop looping: ask the owner or finish honestly with what was found
 * (and a handoff link). Progress (URL or form state changed) resets the count.
 */
export class LoopDetector {
  private lastSig = "";
  private lastProgress = "";
  private count = 0;
  private strategyIdx = 0;

  check(action: any, progressKey = ""): LoopVerdict {
    const sig = actionSignature(action);
    const progressed = Boolean(progressKey) && progressKey !== this.lastProgress;
    if (sig !== this.lastSig || progressed) {
      this.lastSig = sig;
      this.count = 1;
      if (progressed) this.strategyIdx = 0;
    } else {
      this.count++;
    }
    if (progressKey) this.lastProgress = progressKey;
    if (this.count >= 5) {
      return { count: this.count, action: "ask_or_finish", strategy: "Stop repeating this. Ask the owner, or finish now with what you found plus a handoff link they can open and pay themselves." };
    }
    if (this.count >= 3) {
      const strategy = STRATEGIES[Math.min(this.strategyIdx, STRATEGIES.length - 1)];
      this.strategyIdx++;
      return { count: this.count, action: "change_strategy", strategy };
    }
    return { count: this.count, action: "continue", strategy: "" };
  }

  reset(): void { this.lastSig = ""; this.lastProgress = ""; this.count = 0; this.strategyIdx = 0; }
}

/* ------------------------------------------------------- suggestion picking */

const tokens = (s: string) => norm(s).split(/[^a-z0-9]+/).filter((w) => w.length > 1);

/**
 * Which suggestion to click after typing into an autocomplete (city/airport/station
 * fields). Exact > starts-with > airport-code match > token overlap. Returns -1
 * when nothing is close enough — clicking a wrong city is worse than not clicking.
 */
export function pickSuggestion(options: string[], query: string): { index: number; score: number } {
  const q = norm(query);
  if (!q || !options.length) return { index: -1, score: 0 };
  const qTokens = tokens(q);
  let best = -1, bestScore = 0;
  options.forEach((raw, i) => {
    const o = norm(raw);
    if (!o) return;
    let score = 0;
    if (o === q) score = 100;
    // "New Delhi (DEL)" for "Delhi" beats "Delhi Cantt": an airport/station code
    // in brackets means this is the main place, not a same-named suburb.
    else if (/\([a-z]{3}\)/.test(o) && new RegExp(`\\b${q}\\b`).test(o)) score = 92;
    else if (o.startsWith(q)) score = 90;
    else if (new RegExp(`\\(${q}\\)`).test(o) || new RegExp(`\\b${q}\\b`).test(o)) score = 85; // "Delhi (DEL)"
    else if (o.includes(q)) score = 70;
    else {
      const oTokens = new Set(tokens(o));
      const hit = qTokens.filter((t) => oTokens.has(t)).length;
      if (hit) score = 40 + Math.round((hit / Math.max(qTokens.length, 1)) * 30);
      // typed "delhi" vs option "New Delhi, India": first-token prefix
      if (qTokens[0] && tokens(o).some((t) => t.startsWith(qTokens[0]) || qTokens[0].startsWith(t))) score = Math.max(score, 65);
    }
    if (score > bestScore) { bestScore = score; best = i; }
  });
  return bestScore >= 60 ? { index: best, score: bestScore } : { index: -1, score: bestScore };
}

/**
 * After selecting, the field must actually hold the choice. Sites rewrite the value
 * ("Delhi" -> "New Delhi (DEL)"), so containment either way counts; an empty or
 * reset field is a failure the agent must see, never silently move on from.
 */
export function verifyFieldValue(expected: string, actual: string): { ok: boolean; reason: string } {
  const e = norm(expected), a = norm(actual);
  if (!a) return { ok: false, reason: "the field is empty — the site reset it or the suggestion was not selected" };
  if (!e) return { ok: true, reason: "" };
  if (a === e || a.includes(e) || e.includes(a)) return { ok: true, reason: "" };
  const eT = tokens(e), aT = new Set(tokens(a));
  if (eT.length && eT.every((t) => aT.has(t))) return { ok: true, reason: "" };
  // dates: 2026-12-28 vs 28/12/2026 vs 28 Dec 2026 all carry the same three numbers
  const nums = (s: string) => (s.match(/\d+/g) ?? []).map((n) => String(Number(n))).sort().join(",");
  if (/\d/.test(e) && nums(e) === nums(a) && nums(e).split(",").length >= 3) return { ok: true, reason: "" };
  return { ok: false, reason: `the field shows "${String(actual).slice(0, 60)}", not "${String(expected).slice(0, 60)}"` };
}

/** Is this field an autocomplete that needs a suggestion click after typing? */
export function looksLikeAutocomplete(field: { label?: string; placeholder?: string; ariaLabel?: string; name?: string; id?: string; autocomplete?: string } | null | undefined): boolean {
  const hay = [field?.label, field?.placeholder, field?.ariaLabel, field?.name, field?.id, field?.autocomplete].filter(Boolean).join(" ").toLowerCase();
  return /\b(from|to|origin|destination|city|airport|station|location|where|search|hotel|place)\b/.test(hay);
}

export function looksLikeDateField(field: { type?: string; label?: string; placeholder?: string; ariaLabel?: string; name?: string; id?: string } | null | undefined): boolean {
  if (String(field?.type ?? "").toLowerCase() === "date") return true;
  const hay = [field?.label, field?.placeholder, field?.ariaLabel, field?.name, field?.id].filter(Boolean).join(" ").toLowerCase();
  return /\b(date|depart|return|check[- ]?in|check[- ]?out|journey|travel)\b/.test(hay);
}

/* ---------------------------------------------------------- internal logs */

const INTERNAL = [
  /\[\d+\]\s*(input|button|a|select|textarea|div|span)\b/i, // [12] element numbers
  /yt-dlp|youtube-dl/i,
  /\b(pip|pip3|npm|npx|apt|apt-get|brew|yarn|pnpm)\s+(install|i|add|update|upgrade)\b/i,
  /installing|downloading\s+\S+\.(whl|tar|gz|zip|deb)|collecting\s+\S+/i,
  /^\s*\$\s+\S+/, // terminal command echo
  /\/home\/user\/(runner|jobs)\b|events\.jsonl|state\.json|pc-runner/i,
  /traceback|stack trace|node_modules|at\s+\S+\.(ts|js|mjs):\d+/i,
  /^(ensure|shell|shell_check|browse|parallel_browse|page_text|open_url|batch)\b.*\b(op|ops|job)\b/i,
  /getting the tools|putting back the tools|tools installed|being installed in the background/i,
  /vpassword entr|contract:|verification scoreboard|gate:/i,
  /\{".*":.*\}/, // raw JSON
  /request_id|undefined|NaN|\[object/i,
];

export function isInternalLog(line: string): boolean {
  const t = String(line ?? "").trim();
  if (!t) return true;
  return INTERNAL.some((re) => re.test(t));
}

/**
 * One step line the owner may see: plain English, no element numbers, no install
 * logs, no truncation mid-sentence (the bar wraps). Null = hide it entirely.
 */
export function cleanStepLine(line: string): string | null {
  let t = String(line ?? "").replace(/\s+/g, " ").trim();
  if (!t || isInternalLog(t)) return null;
  t = t
    .replace(/^\d+\.\s*/, "") // "12. " step counter
    .replace(/\s*->\s*(browse|click|type|press|scroll|open|tool|shell|ensure|note|wait)\b.*$/i, "") // "thought -> browse ..."
    .replace(/\b(clicked|typed into|selected|scrolled to|set checkbox)\s*\[\d+\]/gi, (m) => m.replace(/\s*\[\d+\]/, ""))
    .replace(/\[\d+\]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!t || isInternalLog(t)) return null;
  if (t.length > 220) t = t.slice(0, 217).replace(/\s+\S*$/, "") + "…";
  return t;
}

export function cleanStepLines(lines: string[], max = 60): string[] {
  const out: string[] = [];
  for (const l of lines) {
    const c = cleanStepLine(l);
    if (c && out[out.length - 1] !== c) out.push(c);
  }
  return out.slice(-max);
}
