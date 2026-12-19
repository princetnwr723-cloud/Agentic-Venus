// Pure notification identity: every alert carries WHO sent it — the chat's buddy
// (name + avatar) with the AgenticVenus logo as badge — like a message from a person,
// not a plain system alert. Used by push (Android/iOS), web push and tests.

export type NotificationKind = "chat" | "proactive" | "routine" | "needs_you" | "update";

export const NOTIFICATION_CHANNELS: Record<NotificationKind, { id: string; name: string; description: string }> = {
  chat: { id: "venus_chat", name: "Coworker messages", description: "Messages from your coworkers" },
  proactive: { id: "venus_proactive", name: "Proactive suggestions", description: "Work your teammate noticed — just say yes" },
  routine: { id: "venus_routines", name: "Routines", description: "Scheduled routine results" },
  needs_you: { id: "venus_alerts", name: "Needs you", description: "Approvals, payments and questions" },
  update: { id: "venus_alerts", name: "Agent alerts", description: "Task finished and updates" },
};

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

/** Buddy colour value ("bd.cw-blue:#2f6df6", "joy:#ff3ea5", "blue-wow", "teal") -> hex + expression. */
export function parseBuddyColor(value: string | undefined | null): { hex: string; expr: string } {
  const v = String(value ?? "").trim();
  const hexMatch = v.match(/#[0-9a-fA-F]{6}/);
  const presets: Record<string, string> = {
    red: "#ee1216", orange: "#ff690c", blue: "#1e88f0", green: "#52b438",
    purple: "#7a2cd6", teal: "#14b8a6", pink: "#e6338f", violet: "#7c4dff",
  };
  let hex = hexMatch ? hexMatch[0].toLowerCase() : "#7c6cff";
  if (!hexMatch) for (const [k, h] of Object.entries(presets)) if (v.toLowerCase().includes(k)) { hex = h; break; }
  const exprMatch = v.match(/(fierce|rogue|wink|wow|joy|sleepy|calm|love|cool|sad|dizzy|starry|tongue|shy|nerd)/);
  return { hex, expr: exprMatch?.[1] ?? "joy" };
}

export function buddyAvatarUrl(site: string, color: string | undefined | null, name: string): string {
  const base = site.replace(/\/+$/, "");
  return `${base}/api/buddy-avatar?c=${encodeURIComponent(String(color ?? ""))}&n=${encodeURIComponent(name || "AgenticVenus")}`;
}

export type BuiltNotification = {
  title: string; body: string; kind: NotificationKind; channelId: string;
  avatarUrl: string; badgeUrl: string; url: string;
  data: Record<string, string>;
};

/**
 * Builds one notification. Title = buddy name (like "nick" in a chat notification),
 * body = the message. No buddy -> AgenticVenus name + logo, never a broken image.
 */
export function buildNotification(input: {
  text: string; chatId: string; site: string;
  buddyName?: string | null; buddyColor?: string | null;
  kind?: NotificationKind; link?: string;
}): BuiltNotification {
  const plain = input.text.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/[*_`#>]/g, "").trim();
  const lines = plain.split("\n").map((l) => l.trim()).filter(Boolean);
  const kind: NotificationKind = input.kind
    ?? (/^(⏸️|🔐)|approv|payment/i.test(input.text) ? "needs_you"
      : /^💡|shall i|just say yes/i.test(input.text) ? "proactive"
      : /^🔁/.test(input.text) ? "routine" : "chat");
  const name = (input.buddyName ?? "").trim();
  // If the first line is a short heading and we have no buddy name, keep old behaviour.
  const title = name || (lines.length > 1 && lines[0].length <= 90 ? lines[0] : "AgenticVenus");
  const bodyLines = name ? lines : lines.length > 1 && lines[0].length <= 90 ? lines.slice(1) : lines;
  const body = clip(bodyLines.join(" ") || "New update", 400);
  const site = input.site.replace(/\/+$/, "");
  const avatarUrl = name ? buddyAvatarUrl(site, input.buddyColor, name) : `${site}/logo.png`;
  const badgeUrl = `${site}/logo.png`;
  const url = input.link ?? `/dashboard?chat=${encodeURIComponent(input.chatId)}`;
  return {
    title: clip(title, 80), body, kind,
    channelId: NOTIFICATION_CHANNELS[kind].id,
    avatarUrl, badgeUrl, url,
    data: {
      chatId: input.chatId, kind, url,
      buddyName: name || "AgenticVenus",
      buddyColor: String(input.buddyColor ?? ""),
      avatarUrl, badgeUrl,
      title: clip(title, 80), body,
    },
  };
}
