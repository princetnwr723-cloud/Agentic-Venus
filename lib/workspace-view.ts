"use client";
// Which surface fills the right side of the workspace. Switching views never
// navigates: the chat stays mounted underneath, so coming back to Chat finds
// it exactly where it was left (scroll, draft, running task).
import { useSyncExternalStore } from "react";

export type WorkspaceView = "chat" | "home" | "library" | "planning" | "workflows" | "marketplace" | "usage" | "connectors";
export const WORKSPACE_VIEWS: WorkspaceView[] = ["chat", "home", "library", "planning", "workflows", "marketplace", "usage", "connectors"];

export function isWorkspaceView(v: string): v is WorkspaceView {
  return (WORKSPACE_VIEWS as string[]).includes(v);
}

let view: WorkspaceView = "chat";
let booted = false;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());

function boot() {
  if (booted || typeof window === "undefined") return;
  booted = true;
  const v = new URLSearchParams(window.location.search).get("view");
  if (v && (WORKSPACE_VIEWS as string[]).includes(v)) view = v as WorkspaceView;
}

export function setWorkspaceView(next: WorkspaceView) {
  boot();
  // An unknown view would hide the chat and render nothing (a black page).
  // Never allow it: fall back to chat instead.
  if (!isWorkspaceView(next)) next = "chat";
  if (typeof window !== "undefined") {
    const url = new URL(window.location.href);
    if (next === "chat") url.searchParams.delete("view");
    else url.searchParams.set("view", next);
    window.history.replaceState(null, "", url.toString());
  }
  if (view !== next) { view = next; emit(); }
}

/** Open a specific chat inside the workspace (no navigation). */
export function openWorkspaceChat(chatId: string) {
  setWorkspaceView("chat");
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("venus:open-chat", { detail: chatId }));
}

export function useWorkspaceView(): WorkspaceView {
  boot();
  return useSyncExternalStore(
    (f) => { subs.add(f); return () => { subs.delete(f); }; },
    () => view,
    () => "chat",
  );
}
