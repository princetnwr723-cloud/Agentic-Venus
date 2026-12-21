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
  | { action: "add"; groupId: string; memberIds: string[] }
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
  return { action: "add", groupId: group.id, memberIds: merged };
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
    case 2: return [{ x: 0.32, y: 0.5, s: 0.68 }, { x: 0.68, y: 0.5, s: 0.68 }];
    case 3: return [{ x: 0.5, y: 0.3, s: 0.62 }, { x: 0.3, y: 0.7, s: 0.62 }, { x: 0.7, y: 0.7, s: 0.62 }];
    case 4: return [
      { x: 0.3, y: 0.3, s: 0.58 }, { x: 0.7, y: 0.3, s: 0.58 },
      { x: 0.3, y: 0.7, s: 0.58 }, { x: 0.7, y: 0.7, s: 0.58 },
    ];
    case 5: return [
      { x: 0.5, y: 0.26, s: 0.5 }, { x: 0.26, y: 0.52, s: 0.5 }, { x: 0.74, y: 0.52, s: 0.5 },
      { x: 0.36, y: 0.78, s: 0.5 }, { x: 0.64, y: 0.78, s: 0.5 },
    ];
    default: return [
      { x: 0.28, y: 0.28, s: 0.48 }, { x: 0.72, y: 0.28, s: 0.48 },
      { x: 0.5, y: 0.52, s: 0.48 },
      { x: 0.28, y: 0.76, s: 0.48 }, { x: 0.72, y: 0.76, s: 0.48 },
      { x: 0.5, y: 0.9, s: 0.4 },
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
const BROWSER_WORK = /\b(website|web ?site|webpage|url|browser|login|log in|sign ?in|sign ?up|form|booking|book|download|upload|scrape|scraping|crawl|directory|directories|listing|listings|google maps|linkedin|verify|verified|contact details|leads?|prospects?|price|prices|stock|availability|open|visit|check (?:the )?site)\b/i;
export const needsBrowser = (task: string): boolean => BROWSER_WORK.test(String(task ?? ""));

/** Validate a planner's JSON steps against the real members. Never invents a member. */
export function cleanGroupSteps(raw: unknown, members: GroupMemberRef[], goal: string): GroupStep[] {
  const byKey = new Map<string, GroupMemberRef>();
  for (const m of members) { byKey.set(norm(m.id), m); byKey.set(norm(m.name), m); }
  const list = Array.isArray((raw as { steps?: unknown })?.steps) ? (raw as { steps: unknown[] }).steps : Array.isArray(raw) ? raw : [];
  const perMember = new Map<string, number>();
  const steps: GroupStep[] = [];
  for (const item of list) {
    const s = item as { member?: unknown; memberId?: unknown; task?: unknown; after?: unknown; browser?: unknown };
    const member = byKey.get(norm(String(s?.memberId ?? s?.member ?? "")));
    const task = String(s?.task ?? "").replace(/\s+/g, " ").trim().slice(0, 2000);
    if (!member || !task) continue;
    if ((perMember.get(member.id) ?? 0) >= GROUP_MAX_PER_MEMBER) continue;
    perMember.set(member.id, (perMember.get(member.id) ?? 0) + 1);
    const i = steps.length;
    steps.push({
      memberId: member.id,
      task,
      after: (Array.isArray(s?.after) ? s.after : []).map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n < i),
      browser: s?.browser === true || needsBrowser(task),
    });
    if (steps.length >= GROUP_MAX_STEPS) break;
  }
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
  return parts.slice(0, GROUP_MAX_STEPS).map((task, i) => {
    const owner = pickOwner(task, members) ?? members[0];
    const depends = serial && i > 0;
    return { memberId: owner.id, task: `${task}\n\n(Overall goal: ${goal.slice(0, 400)})`, after: depends ? [i - 1] : [], browser: needsBrowser(task) };
  });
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
  return `${members.length} agents · drag another buddy here to add`;
}
