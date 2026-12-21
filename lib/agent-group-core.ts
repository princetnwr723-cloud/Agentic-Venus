// Agent groups (Prince, 21 Dec 2026): the pure rules. No imports on purpose —
// it runs in the browser, on the server and inside the tests.
//
// The model: every agent is ALONE by default (own chat, memory, tools, browser).
// A group exists only when the owner makes one (drag a buddy onto another buddy,
// or the New Group picker). A group is its own chat whose members are agent chats;
// each member keeps its own identity, memory, connected tools and OWN browser
// (its own chat's computer), so members can browse in parallel without stealing
// each other's screen or login state.

export const GROUP_MIN = 2;
export const GROUP_MAX = 6;
export const GROUP_MAX_STEPS = 7;
export const GROUP_MAX_PER_MEMBER = 3;

export type GroupMemberRef = { id: string; name: string; role?: string };
export type GroupStep = { memberId: string; task: string; after: number[]; browser: boolean };

const norm = (s: string) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");

/** A chat is a group only when it says so. Old chats (no kind) are single agents, never in a group. */
export function isGroupChat(chat: { kind?: string; groupMembers?: unknown } | null | undefined): boolean {
  return Boolean(chat && chat.kind === "group" && Array.isArray(chat.groupMembers) && chat.groupMembers.length >= GROUP_MIN);
}

/** Clean a member id list: strings only, deduped, capped at GROUP_MAX, never the group itself. */
export function cleanMemberIds(ids: unknown, selfId?: string): string[] {
  const out: string[] = [];
  for (const raw of Array.isArray(ids) ? ids : []) {
    const id = String(raw ?? "").trim();
    if (!id || id === selfId || out.includes(id)) continue;
    out.push(id);
    if (out.length >= GROUP_MAX) break;
  }
  return out;
}

/**
 * Merge two list items by drag-and-drop.
 * agent + agent  -> create a new group of the two
 * agent + group  -> add the agent to that group (if there is room)
 * group + agent  -> same
 * group + group  -> merge members into the target group (capped)
 * Returns what to do, never mutates anything.
 */
export type MergePlan =
  | { action: "create"; memberIds: string[] }
  | { action: "add"; groupId: string; memberIds: string[]; dropped: string[]; fromGroup: boolean }
  | { action: "full"; groupId: string }
  | { action: "noop"; reason: string };

export function planMerge(
  drag: { id: string; kind?: string; groupMembers?: string[] },
  target: { id: string; kind?: string; groupMembers?: string[] },
): MergePlan {
  if (!drag?.id || !target?.id || drag.id === target.id) return { action: "noop", reason: "same" };
  const dragGroup = isGroupChat(drag);
  const targetGroup = isGroupChat(target);
  if (!dragGroup && !targetGroup) return { action: "create", memberIds: [target.id, drag.id] };
  const group = targetGroup ? target : drag;
  const other = targetGroup ? drag : target;
  const current = cleanMemberIds(group.groupMembers, group.id);
  const incoming = isGroupChat(other) ? cleanMemberIds(other.groupMembers, other.id) : [other.id];
  const fresh = incoming.filter((id) => !current.includes(id));
  if (!fresh.length) return { action: "noop", reason: "already-member" };
  if (current.length >= GROUP_MAX) return { action: "full", groupId: group.id };
  const merged = cleanMemberIds([...current, ...incoming], group.id);
  // Never silently drop people: a 5-member group + a 3-member group keeps 6 and
  // REPORTS the 2 who did not fit, so the owner is told instead of guessing.
  const dropped = fresh.filter((id) => !merged.includes(id));
  return { action: "add", groupId: group.id, memberIds: merged, dropped, fromGroup: isGroupChat(other) };
}

/** Auto group name from member names: "Main + Marketing", "Main, Marketing +1". */
export function autoGroupName(names: string[]): string {
  const clean = names.map((n) => String(n ?? "").trim()).filter(Boolean);
  if (!clean.length) return "Group";
  if (clean.length === 1) return clean[0];
  if (clean.length === 2) return `${clean[0]} + ${clean[1]}`;
  return `${clean[0]}, ${clean[1]} +${clean.length - 2}`;
}

/** Cluster layout for the group icon: every buddy's face stays visible. */
export function clusterLayout(count: number): Array<{ x: number; y: number; s: number }> {
  // x/y/s are fractions of the icon box (centre + size)
  switch (Math.max(1, Math.min(GROUP_MAX, count))) {
    case 1: return [{ x: 0.5, y: 0.5, s: 1 }];
    case 2: return [{ x: 0.34, y: 0.5, s: 0.64 }, { x: 0.66, y: 0.5, s: 0.64 }];
    case 3: return [{ x: 0.5, y: 0.31, s: 0.58 }, { x: 0.31, y: 0.69, s: 0.58 }, { x: 0.69, y: 0.69, s: 0.58 }];
    case 4: return [
      { x: 0.3, y: 0.3, s: 0.58 }, { x: 0.7, y: 0.3, s: 0.58 },
      { x: 0.3, y: 0.7, s: 0.58 }, { x: 0.7, y: 0.7, s: 0.58 },
    ];
    case 5: return [
      { x: 0.5, y: 0.25, s: 0.48 }, { x: 0.26, y: 0.5, s: 0.48 }, { x: 0.74, y: 0.5, s: 0.48 },
      { x: 0.37, y: 0.76, s: 0.48 }, { x: 0.63, y: 0.76, s: 0.48 },
    ];
    default: return [
      { x: 0.27, y: 0.23, s: 0.42 }, { x: 0.73, y: 0.23, s: 0.42 },
      { x: 0.27, y: 0.5, s: 0.42 }, { x: 0.73, y: 0.5, s: 0.42 },
      { x: 0.27, y: 0.77, s: 0.42 }, { x: 0.73, y: 0.77, s: 0.42 },
    ];
  }
}

/**
 * Who did the owner address? "@Inbox Manager ye dekho", "@everyone", "@Main".
 * Longest member name wins so "@Inbox Manager" never matches a member called "Inbox".
 * An email address is not a mention.
 */
export function parseGroupMentions(text: string, members: GroupMemberRef[]): { ids: string[]; everyone: boolean } {
  const body = String(text ?? "");
  const ids: string[] = [];
  let everyone = false;
  if (/(?:^|[\s(,])@(everyone|all)\b/i.test(body)) everyone = true;
  const sorted = [...members].sort((a, b) => b.name.length - a.name.length);
  const lower = body.toLowerCase();
  for (const m of sorted) {
    const name = m.name.trim();
    if (!name) continue;
    const variants = [name.toLowerCase(), name.toLowerCase().replace(/\s+/g, "_"), name.toLowerCase().replace(/\s+/g, "")];
    const hit = variants.some((v) => {
      let i = lower.indexOf("@" + v);
      while (i >= 0) {
        const before = i === 0 ? " " : lower[i - 1];
        const after = lower[i + 1 + v.length] ?? " ";
        if (/[\s(,]/.test(before) && !/[a-z0-9]/.test(after)) return true;
        i = lower.indexOf("@" + v, i + 1);
      }
      return false;
    });
    if (hit && !ids.includes(m.id)) ids.push(m.id);
  }
  return { ids, everyone };
}

// Work that needs the member's OWN browser: real websites, logins, lists, downloads.
const BROWSER_WORK = /\b(website|web ?site|webpage|url|browser|login|log in|sign ?in|sign ?up|fill (?:the |a )?form|booking|book (?:a|the|my)|download|upload|scrape|scraping|crawl|directory|directories|listing|listings|google maps|linkedin|verify (?:on|the|each)|contact details|leads?|prospects?|prices? (?:on|from|check)|stock (?:check|availability)|availability (?:check|on)|open (?:the|this|that) (?:site|website|page|link|url)|visit (?:the|this|that)|check (?:the )?site|youtube|instagram\.com|https?:\/\/)\b/i;
export const needsBrowser = (task: string): boolean => BROWSER_WORK.test(String(task ?? ""));

/** Validate a planner's JSON steps against the real members. Never invents a member. */
export function cleanGroupSteps(raw: unknown, members: GroupMemberRef[], goal: string): GroupStep[] {
  const byKey = new Map<string, GroupMemberRef>();
  for (const m of members) { byKey.set(norm(m.id), m); byKey.set(norm(m.name), m); }
  const list = Array.isArray((raw as { steps?: unknown })?.steps) ? (raw as { steps: unknown[] }).steps : Array.isArray(raw) ? raw : [];
  const perMember = new Map<string, number>();
  const steps: GroupStep[] = [];
  const indexMap = new Map<number, number>(); // planner index -> kept index
  list.forEach((item, rawIndex) => {
    if (steps.length >= GROUP_MAX_STEPS) return;
    const s = item as { member?: unknown; memberId?: unknown; task?: unknown; after?: unknown; browser?: unknown };
    const member = byKey.get(norm(String(s?.memberId ?? s?.member ?? "")));
    const task = String(s?.task ?? "").replace(/\s+/g, " ").trim().slice(0, 2000);
    if (!member || !task) return;
    if ((perMember.get(member.id) ?? 0) >= GROUP_MAX_PER_MEMBER) return;
    perMember.set(member.id, (perMember.get(member.id) ?? 0) + 1);
    const i = steps.length;
    indexMap.set(rawIndex, i);
    // Dependencies point at PLANNER indexes; remap them to kept indexes so a
    // dropped step never silently breaks (or shifts) a hand-off.
    const after = (Array.isArray(s?.after) ? s.after : []).map(Number)
      .filter((n) => Number.isInteger(n) && indexMap.has(n) && indexMap.get(n)! < i)
      .map((n) => indexMap.get(n)!);
    // One agent, one job at a time: a member's second step waits for its first,
    // so the same browser/chat is never driven by two steps at once.
    for (let k = i - 1; k >= 0; k--) if (steps[k].memberId === member.id) { if (!after.includes(k)) after.push(k); break; }
    steps.push({ memberId: member.id, task, after, browser: s?.browser === true || needsBrowser(task) });
  });
  if (steps.length) return steps;
  // Planner gave nothing usable: the best-fit single member owns the whole goal.
  const owner = pickOwner(goal, members);
  return owner ? [{ memberId: owner.id, task: goal, after: [], browser: needsBrowser(goal) }] : [];
}

const ROLE_HINTS: Array<[RegExp, RegExp]> = [
  [/\b(inbox|e-?mail|mail|reply|replies)\b/i, /inbox|mail|support/i],
  [/\b(post|social|content|caption|marketing|campaign)\b/i, /market|content|social|community/i],
  [/\b(sales|lead|outreach|pipeline|client|customer)\b/i, /sales|account|outbound|revenue/i],
  [/\b(research|compare|market|competitor|analy[sz]e|report)\b/i, /research|analyst|market/i],
  [/\b(code|website|app|bug|build|landing|dashboard)\b/i, /build|code|site|develop/i],
  [/\b(expense|invoice|finance|sheet|budget|payment)\b/i, /expense|finance|account/i],
  [/\b(meeting|calendar|schedule|appointment)\b/i, /calendar|chief|assistant|ea\b/i],
];

/** Best-fit owner by role keywords; falls back to the first member (the lead). */
export function pickOwner(goal: string, members: GroupMemberRef[]): GroupMemberRef | undefined {
  for (const [goalRe, roleRe] of ROLE_HINTS) {
    if (!goalRe.test(goal)) continue;
    const hit = members.find((m) => roleRe.test(`${m.name} ${m.role ?? ""}`));
    if (hit) return hit;
  }
  return members[0];
}

/**
 * Fallback split when there is no planner answer: the owner's own listed steps
 * (1. 2. 3. / pehle... phir...), each given to its best-fit member, independent
 * steps parallel, dependent wording serial. One plain job stays one step.
 */
export function fallbackSteps(goal: string, members: GroupMemberRef[]): GroupStep[] {
  const lines = goal.split("\n").map((l) => l.trim()).filter(Boolean);
  const listed = lines
    .map((l) => /^(?:\d{1,2}\s*[.)]|[-*•]|step\s*\d+\s*[:.)-]?)\s*(.+)$/i.exec(l))
    .filter((m): m is RegExpExecArray => Boolean(m))
    .map((m) => m[1].trim());
  let parts = listed;
  let serial = false;
  if (parts.length < 2) {
    const split = goal
      .split(/\s*,?\s*\b(?:and then|after that|uske baad|uske bad|phir|fir|then)\b\s*/i)
      .map((s) => s.trim().replace(/^(?:pehle|first)\s+/i, ""))
      .filter((s) => s.length > 8);
    if (split.length >= 2 && split.length <= GROUP_MAX_STEPS) { parts = split; serial = true; }
  }
  if (parts.length < 2) {
    const owner = pickOwner(goal, members);
    return owner ? [{ memberId: owner.id, task: goal, after: [], browser: needsBrowser(goal) }] : [];
  }
  const out: GroupStep[] = [];
  for (const task of parts.slice(0, GROUP_MAX_STEPS)) {
    const owner = pickOwner(task, members) ?? members[0];
    const after: number[] = [];
    if (serial && out.length) after.push(out.length - 1);
    // Same agent twice in a listed split: serial, never two jobs on one browser.
    for (let k = out.length - 1; k >= 0; k--) if (out[k].memberId === owner.id) { if (!after.includes(k)) after.push(k); break; }
    out.push({ memberId: owner.id, task: `${task}\n\n(Overall goal: ${goal.slice(0, 400)})`, after, browser: needsBrowser(task) });
  }
  return out;
}

/**
 * The own-browser session key for a member inside a group. It is the member
 * agent's own chat, so its browser/computer, tabs and logins are never shared
 * with another member. Two members therefore always get different keys.
 */
export const memberBrowserKey = (memberChatId: string): string => `agent:${String(memberChatId ?? "").trim()}`;

/** One-line live status for the group row in the list. */
export function groupStatusLine(
  members: GroupMemberRef[],
  status: Record<string, string> | undefined,
): string {
  const working = members.filter((m) => status?.[m.id] === "working" || status?.[m.id] === "thinking");
  if (working.length) return `${working.map((m) => m.name).join(", ")} working…`;
  const waiting = members.filter((m) => status?.[m.id] === "waiting");
  if (waiting.length) return `${waiting.map((m) => m.name).join(", ")} needs you`;
  const queued = members.filter((m) => status?.[m.id] === "queued");
  if (queued.length) return `${queued.map((m) => m.name).join(", ")} in line for a browser…`;
  const failed = members.filter((m) => status?.[m.id] === "failed");
  if (failed.length) return `${failed.map((m) => m.name).join(", ")} could not finish — open to see why`;
  return `${members.length} agents · drag another buddy here to add`;
}

/** @tokens that match NO member (and are not @everyone / an email): the owner
 *  probably meant someone — the group must say so instead of silently planning. */
export function unknownMentions(text: string, members: GroupMemberRef[]): string[] {
  const known = new Set<string>();
  for (const m of members) {
    known.add(m.name.trim().toLowerCase());
    known.add(m.name.trim().toLowerCase().replace(/\s+/g, "_"));
    known.add(m.name.trim().toLowerCase().replace(/\s+/g, ""));
    known.add(m.id.toLowerCase());
  }
  const out: string[] = [];
  for (const m of String(text ?? "").matchAll(/(?:^|[\s(,])@([A-Za-z][A-Za-z0-9_]{1,30})/g)) {
    const w = m[1].toLowerCase();
    if (w === "everyone" || w === "all") continue;
    // a multiword member name starts with this token ("@Inbox Manager") — known
    if ([...known].some((k) => k === w || k.startsWith(w + " "))) continue;
    if (!out.includes(m[1])) out.push(m[1]);
  }
  return out;
}

/** A greeting / tiny question needs no planner call: the lead answers directly.
 *  Saves the planning wait (and a model call) on "hi", "thanks", "who is here?". */
export function isSimpleGroupMessage(text: string): boolean {
  const t = String(text ?? "").trim();
  if (!t || t.length > 140) return false;
  if (/@/.test(t)) return false;
  if (/\b(check|find|search|research|send|write|make|create|book|buy|post|email|inbox|report|plan|list|compare|download|open|website|price|leads?|draft|fix|build|schedule|call|order|track|update|delete|pay)\b/i.test(t)) return false;
  return /^(hi|hii+|hello|hey|yo|namaste|thanks|thank you|ok|okay|great|good|nice|bye|good (morning|afternoon|evening|night)|who (is|are) (here|in (this|the) group)|what can you (all )?do|kaise ho|kya haal|shukriya|dhanyavaad)[\s!.?]*$/i.test(t)
    || (t.length <= 60 && /\?$/.test(t) && !/\b(how|why|when|where|which|kitne|kab|kahan)\b/i.test(t));
}

/** Recent group history for planner/members, trimmed so payloads stay light.
 *  Without this a follow-up ("do the same for X") had no idea what "the same" was. */
export function groupTranscript(
  msgs: Array<{ role: string; content: string; from?: { name: string }; kind?: string }>,
  maxMsgs = 12,
  each = 500,
): string {
  return msgs
    .filter((m) => m.kind !== "note" && String(m.content ?? "").trim())
    .slice(-maxMsgs)
    .map((m) => {
      const who = m.role === "user" ? "Owner" : m.from?.name ?? "Agent";
      const text = String(m.content).replace(/\s+/g, " ").trim();
      return `${who}: ${text.length > each ? text.slice(0, each - 1) + "…" : text}`;
    })
    .join("\n");
}

/** A member result that is really a failure, so the final answer stays honest. */
export function isFailedResult(text: string): boolean {
  const t = String(text ?? "").trim();
  return !t || /^⚠️/.test(t) || /^ERROR:/i.test(t) || /^(this part failed|browser work finished with no report|stopped by the owner)\.?$/i.test(t);
}

/**
 * Browser gate: at most N member browsers at once (credits), FIFO queue,
 * cancellable while waiting (stop must never leave a member hanging in line).
 */
export function createBrowserGate(max: number) {
  let slots = Math.max(1, max);
  const waiters: Array<{ resolve: (ok: boolean) => void; cancelled: boolean }> = [];
  return {
    get waiting() { return waiters.filter((w) => !w.cancelled).length; },
    async acquire(isStopped: () => boolean): Promise<boolean> {
      if (isStopped()) return false;
      if (slots > 0) { slots--; return true; }
      const w = { resolve: (_ok: boolean) => {}, cancelled: false };
      const granted = new Promise<boolean>((r) => { w.resolve = r; });
      waiters.push(w);
      const timer = setInterval(() => {
        if (isStopped() && !w.cancelled) { w.cancelled = true; w.resolve(false); }
      }, 250);
      const ok = await granted;
      clearInterval(timer);
      if (ok && isStopped()) { this.release(); return false; } // hand the slot on, never leak it
      return ok;
    },
    release() {
      const next = waiters.find((w) => !w.cancelled);
      if (next) { next.cancelled = true; next.resolve(true); }
      else slots++;
    },
  };
}
