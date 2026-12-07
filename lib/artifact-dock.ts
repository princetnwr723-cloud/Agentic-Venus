"use client";
// The artifact window lives in the right side of the chat (like the Browser panel), not in the middle.
// Anything that wants to open an artifact calls openArtifactDock(); the dashboard shows it in the right column.
import type { Artifact } from "@/lib/artifacts";

export type DockDetail = { versions: Artifact[]; start: number; chatId: string | null; ns: string; autorun?: boolean };
export const DOCK_EVENT = "venus:dock-artifact";

export function openArtifactDock(d: DockDetail) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<DockDetail>(DOCK_EVENT, { detail: d }));
}
