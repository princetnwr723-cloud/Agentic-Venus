"use client";
// Look-and-feel choices that live on this device: the accent colour and the interface size.
// (Night / Light mode has its own file: lib/theme.ts.)
import { useSyncExternalStore } from "react";

export type Accent = "violet" | "blue" | "emerald" | "orange" | "rose";
export const ACCENTS: Array<{ id: Accent; label: string; swatch: string }> = [
  { id: "violet", label: "Violet", swatch: "#6d5bff" },
  { id: "blue", label: "Blue", swatch: "#2f7bff" },
  { id: "emerald", label: "Emerald", swatch: "#12b886" },
  { id: "orange", label: "Orange", swatch: "#f08c2e" },
  { id: "rose", label: "Rose", swatch: "#e5457b" },
];
export const UI_SIZES = [90, 100, 110, 125, 150] as const;
export type UiSize = (typeof UI_SIZES)[number];

const K_ACCENT = "av:accent";
const K_SIZE = "av:ui-size";
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function savedAccent(): Accent {
  try { const v = localStorage.getItem(K_ACCENT) as Accent | null; return ACCENTS.some((a) => a.id === v) ? (v as Accent) : "violet"; } catch { return "violet"; }
}
export function savedSize(): UiSize {
  try { const n = Number(localStorage.getItem(K_SIZE)); return (UI_SIZES as readonly number[]).includes(n) ? (n as UiSize) : 100; } catch { return 100; }
}

/** puts the saved choices on the page (call once when the app opens, and after every change) */
export function applyUiPrefs() {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  const a = savedAccent();
  if (a === "violet") root.removeAttribute("data-accent"); else root.setAttribute("data-accent", a);
  const s = savedSize();
  root.style.fontSize = s === 100 ? "" : `${s}%`; // every rem in the app scales with it
  emit();
}
export function setAccent(a: Accent) { try { localStorage.setItem(K_ACCENT, a); } catch { /* private mode */ } applyUiPrefs(); }
export function setUiSize(s: UiSize) { try { localStorage.setItem(K_SIZE, String(s)); } catch { /* private mode */ } applyUiPrefs(); }

const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
export const useAccent = () => useSyncExternalStore(subscribe, savedAccent, () => "violet" as Accent);
export const useUiSize = () => useSyncExternalStore(subscribe, savedSize, () => 100 as UiSize);
