// One way to open the Apps panel (the single place where apps and websites are built, watched live and run).
// The panel lives in the dashboard header; anything else (chat messages, cards, the build itself) asks it to open with this.
export type AppsTarget = { chatId?: string; projectId?: string };

export const OPEN_APPS_EVENT = "venus:open-apps";

/** Open the Apps panel. With a chat (and optionally a project) it opens that app's studio: live while it builds, the finished app afterwards. */
export function openApps(target: AppsTarget = {}) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<AppsTarget>(OPEN_APPS_EVENT, { detail: target }));
}

/** A link that opens the dashboard with the Apps panel on that app (used in chat messages and notifications). */
export const appsLink = (chatId: string, projectId?: string): string =>
  `/dashboard?chat=${encodeURIComponent(chatId)}&apps=${encodeURIComponent(projectId || "1")}`;
