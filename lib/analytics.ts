// Privacy-light funnel analytics. No PII ever: only event name + small enums (route, tool, plan).
// Sends to PostHog when NEXT_PUBLIC_POSTHOG_KEY is set, else to NEXT_PUBLIC_ANALYTICS_URL (POST JSON),
// else no-ops cleanly. See docs/ANALYTICS.md.
export type FunnelEvent = "visitor" | "login" | "ai_connected" | "tool_connected" | "first_card_yes" | "checkout_started" | "demo_yes" | "demo_video_play"
  | "venus_dive_view" | "venus_dive_download_click" | "download_click" | "$pageview";
const ALLOWED = new Set<string>(["visitor","login","ai_connected","tool_connected","first_card_yes","checkout_started","demo_yes","demo_video_play",
  "venus_dive_view","venus_dive_download_click","download_click","$pageview"]);
/** PostHog ingestion host. US default; EU projects MUST set NEXT_PUBLIC_POSTHOG_HOST=https://eu.i.posthog.com
 *  (a US host silently drops an EU project's events). Trailing slash / missing scheme are forgiven. */
export function posthogHost(raw: string | undefined = process.env.NEXT_PUBLIC_POSTHOG_HOST): string {
  const h = (raw || "").trim().replace(/\/+$/, "");
  if (!h) return "https://us.i.posthog.com";
  return /^https?:\/\//i.test(h) ? h : `https://${h}`;
}
/** Keep only short enum-like values; drop anything that could be PII (emails, long text, urls with query). */
export function sanitizeProps(props: Record<string, unknown> = {}): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(props)) {
    if (typeof v !== "string" && typeof v !== "number" && typeof v !== "boolean") continue;
    const s = String(v);
    if (s.length > 40 || /@|https?:|\s{2,}/.test(s)) continue;
    out[k.slice(0, 32)] = s;
  }
  return out;
}
export function analyticsConfigured(env: Record<string, string | undefined> = process.env as never): boolean {
  return Boolean(env.NEXT_PUBLIC_POSTHOG_KEY || env.NEXT_PUBLIC_ANALYTICS_URL);
}
export function track(event: FunnelEvent, props: Record<string, unknown> = {}): void {
  try {
    if (typeof window === "undefined" || !ALLOWED.has(event)) return;
    const clean = sanitizeProps(props);
    const phKey = process.env.NEXT_PUBLIC_POSTHOG_KEY;
    const url = process.env.NEXT_PUBLIC_ANALYTICS_URL;
    if (phKey) {
      const host = posthogHost();
      void fetch(`${host}/capture/`, { method: "POST", headers: { "Content-Type": "application/json" }, keepalive: true,
        body: JSON.stringify({ api_key: phKey, event, distinct_id: anonId(), properties: { ...clean, $lib: "agenticvenus-web" } }) }).catch(() => {});
    } else if (url) {
      void fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, keepalive: true,
        body: JSON.stringify({ event, props: clean, anon: anonId(), ts: Date.now() }) }).catch(() => {});
    }
  } catch { /* analytics must never break the product */ }
}
function anonId(): string {
  try {
    let id = localStorage.getItem("av:anon");
    if (!id) { id = Math.random().toString(36).slice(2) + Date.now().toString(36); localStorage.setItem("av:anon", id); }
    return id;
  } catch { return "anon"; }
}

/** Autocapture-lite pageview: pathname only — never query strings (they can carry tokens/emails). */
export function trackPageview(pathname: string): void {
  const path = String(pathname || "/").split(/[?#]/)[0].slice(0, 40) || "/";
  track("$pageview", { $pathname: path, path });
}
