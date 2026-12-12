"use client";
// Keyboard shortcuts of the dashboard. One list is used both to catch the keys and to show them in Settings.
// Letters are matched by their physical key (e.code), so Option+N on a Mac (which types "˜") still works.
import { useEffect, useRef } from "react";
import { getPref } from "@/lib/prefs";

export type ShortcutId = "search" | "settings" | "focus" | "newCoworker" | "newThread" | "inbox" | "switch";

type Spec = { id: ShortcutId; label: string; hint: string; mod?: boolean; alt?: boolean; code?: string; codes?: string[]; show: string };
export const SHORTCUTS: Spec[] = [
  { id: "search", label: "Search", hint: "Jump to the search box in the sidebar", mod: true, code: "KeyK", show: "K" },
  { id: "inbox", label: "Inbox", hint: "Open the replies you have not read", alt: true, code: "KeyI", show: "I" },
  { id: "newCoworker", label: "New coworker", hint: "Pick or create a coworker", alt: true, code: "KeyN", show: "N" },
  { id: "newThread", label: "New conversation", hint: "Another conversation with this coworker", alt: true, code: "KeyT", show: "T" },
  { id: "switch", label: "Go to coworker 1 to 9", hint: "In the order of the sidebar", alt: true, codes: Array.from({ length: 9 }, (_, i) => `Digit${i + 1}`), show: "1 – 9" },
  { id: "focus", label: "Hide / show the sidebar", hint: "Focus mode", mod: true, code: "Backslash", show: "\\" },
  { id: "settings", label: "Settings", hint: "Open this page", mod: true, code: "Comma", show: "," },
];

export const isMac = () => typeof navigator !== "undefined" && /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent);
/** how a shortcut is written on this computer: ["⌘", "K"] or ["Ctrl", "K"] */
export const keysOf = (s: Spec, mac = isMac()): string[] => [s.mod ? (mac ? "⌘" : "Ctrl") : s.alt ? (mac ? "⌥" : "Alt") : "", s.show].filter(Boolean);

function hit(e: KeyboardEvent, s: Spec): number | true | null {
  if (e.isComposing || e.repeat) return null;
  const mod = e.metaKey || e.ctrlKey;
  if (Boolean(s.mod) !== mod || Boolean(s.alt) !== e.altKey || e.shiftKey) return null;
  if (s.mod && s.alt) return null;
  if (s.code) return e.code === s.code ? true : null;
  const i = s.codes?.indexOf(e.code) ?? -1;
  return i >= 0 ? i : null;
}

/** Calls the handler of the shortcut that was pressed. `switch` gets the number 0 to 8. */
export function useShortcuts(handlers: Partial<{ [K in ShortcutId]: K extends "switch" ? (index: number) => void : () => void }>) {
  const ref = useRef(handlers);
  ref.current = handlers;
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (!getPref("shortcuts.on")) return;
      for (const s of SHORTCUTS) {
        const h = hit(e, s);
        const fn = ref.current[s.id] as ((i?: number) => void) | undefined;
        if (h === null || !fn) continue;
        e.preventDefault();
        fn(typeof h === "number" ? h : undefined);
        return;
      }
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, []);
}
