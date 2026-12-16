// Meeting link checks. Also imported by the browser (dashboard), so no Node modules here.
export type Platform = "zoom" | "meet" | "teams" | "webex";

/** Only real meeting links are accepted: a bot that is sent to arbitrary URLs would be an abuse and SSRF risk. */
/**
 * "Join the meeting https://meet.google.com/abc-defg-hij": a meeting link together with an order to join (or just the link) is ALWAYS the meeting bot.
 * It must never be a guess of a model that opens the link in the cloud browser. Leaving, status, scheduling and the like are NOT matched (those go to the meeting tools).
 */
const LINK_RE = /https?:\/\/[^\s<>"')]+/gi;
const NOT_JOIN = /\b(leave|cut|end|stop|status|participants?|schedule|create|reschedule|cancel|invite|calendar|summari[sz]e|summary|transcript|notes? (of|from)|record)\b|nikal|kaat|band kar|kaun|kitne/i;
const JOIN_WORDS = /\b(join|attend|enter|aao|aajao|jao|jud|judo)\b|aa jao|link pe|meeting (me|mein|ko)/i;
export function meetingJoinRequest(text: unknown): { url: string; platform: Platform } | null {
  const t = String(text ?? "");
  const links = t.match(LINK_RE) ?? [];
  if (!links.length) return null;
  const rest = t.replace(LINK_RE, " ").replace(/\s+/g, " ").trim();
  if (NOT_JOIN.test(rest)) return null;
  for (const raw of links) {
    const m = cleanMeetingUrl(raw.replace(/[.,;!?]+$/, ""));
    if (!m || m.platform === "webex") continue;
    if (rest.length <= 40 || JOIN_WORDS.test(rest)) return m;
  }
  return null;
}

export function cleanMeetingUrl(raw: unknown): { url: string; platform: Platform } | null {
  let u: URL;
  try { u = new URL(String(raw ?? "").trim()); } catch { return null; }
  if (u.protocol !== "https:" || u.username || u.password) return null;
  const h = u.hostname.toLowerCase();
  const on = (d: string) => h === d || h.endsWith("." + d);
  let platform: Platform | null = null;
  if (on("zoom.us") || on("zoom.com") || on("zoomgov.com")) platform = /^\/(j|w|wc|my|s)\//.test(u.pathname) ? "zoom" : null;
  else if (h === "meet.google.com") platform = /^\/[a-z]{3}-[a-z]{4}-[a-z]{3}$|^\/lookup\//.test(u.pathname) ? "meet" : null;
  else if (h === "teams.microsoft.com" || h === "teams.live.com" || h === "teams.microsoft.us") platform = /^\/(l\/meetup-join|meet|v2|_#)/.test(u.pathname) || u.pathname.length > 6 ? "teams" : null;
  else if (on("webex.com")) platform = u.pathname.length > 3 ? "webex" : null;
  if (!platform) return null;
  u.hash = platform === "teams" ? u.hash : "";
  return { url: u.toString().slice(0, 1500), platform };
}
