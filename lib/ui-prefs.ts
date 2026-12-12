"use client";
// Look-and-feel choices that live on this device: the accent colour and the interface size.
// (Night / Light mode has its own file: lib/theme.ts.)
import { useSyncExternalStore } from "react";
import { presetById } from "@/lib/theme-presets";
import { paintTheme, rememberTheme, type Theme } from "@/lib/theme";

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
const K_PRESET = "av:preset";            // "" (none), "auto" (follow the system) or a preset id
const K_PRESET_VARS = "av:preset-vars";  // what the page needs at boot, so there is no flash of the wrong colours
const K_SIZE = "av:ui-size";
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function savedAccent(): Accent {
  try { const v = localStorage.getItem(K_ACCENT) as Accent | null; return ACCENTS.some((a) => a.id === v) ? (v as Accent) : "violet"; } catch { return "violet"; }
}
export function savedPreset(): string {
  try { const v = localStorage.getItem(K_PRESET) ?? ""; return v === "auto" || presetById(v) ? v : ""; } catch { return ""; }
}
const systemTheme = (): Theme => (typeof matchMedia !== "undefined" && matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark");
export function savedSize(): UiSize {
  try { const n = Number(localStorage.getItem(K_SIZE)); return (UI_SIZES as readonly number[]).includes(n) ? (n as UiSize) : 100; } catch { return 100; }
}

const VAR_NAMES = ["bg", "panel", "panel2", "line", "ink", "muted", "faint"] as const;
let watching = false;

/** puts the saved choices on the page (call once when the app opens, and after every change) */
export function applyUiPrefs() {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  // Auto: follow the system's light / dark. (Only painted, never saved, so it does not touch the account's own theme.)
  const preset = savedPreset();
  if (preset === "auto") {
    const sys = systemTheme();
    if (root.getAttribute("data-theme") !== sys) paintTheme(sys);
  }
  // colour preset: only while the page is in the mode the preset was made for
  const p = presetById(preset);
  const mode = root.getAttribute("data-theme");
  for (const n of VAR_NAMES) root.style.removeProperty(`--c-${n}`);
  if (p && p.mode === mode) for (const n of VAR_NAMES) root.style.setProperty(`--c-${n}`, p.vars[n]);
  try { if (p) localStorage.setItem(K_PRESET_VARS, JSON.stringify({ m: p.mode, v: p.vars })); else localStorage.removeItem(K_PRESET_VARS); } catch { /* private mode */ }
  if (!watching) {
    watching = true;
    // the theme can change from elsewhere (the Night / Light buttons, the agent, another device): keep the preset in step
    new MutationObserver(() => applyUiPrefs()).observe(root, { attributes: true, attributeFilter: ["data-theme"] });
    if (typeof matchMedia !== "undefined") matchMedia("(prefers-color-scheme: light)").addEventListener("change", () => applyUiPrefs());
  }
  const a = savedAccent();
  if (a === "violet") root.removeAttribute("data-accent"); else root.setAttribute("data-accent", a);
  const s = savedSize();
  root.style.fontSize = s === 100 ? "" : `${s}%`; // every rem in the app scales with it
  emit();
}
/** Chooses a preset: "" = plain Night/Light (use the Mode buttons), "auto" = follow the system, or a preset id (it also switches to that preset's mode). */
export function setPreset(id: string) {
  try { id ? localStorage.setItem(K_PRESET, id) : localStorage.removeItem(K_PRESET); } catch { /* private mode */ }
  const p = presetById(id);
  if (p) {
    rememberTheme(p.mode);
    void import("@/lib/profile").then((m) => m.saveProfile({ theme: p.mode })).catch(() => {});
  }
  applyUiPrefs();
}
export function setAccent(a: Accent) { try { localStorage.setItem(K_ACCENT, a); } catch { /* private mode */ } applyUiPrefs(); }
export function setUiSize(s: UiSize) { try { localStorage.setItem(K_SIZE, String(s)); } catch { /* private mode */ } applyUiPrefs(); }

const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
export const usePreset = () => useSyncExternalStore(subscribe, savedPreset, () => "");
export const useAccent = () => useSyncExternalStore(subscribe, savedAccent, () => "violet" as Accent);
export const useUiSize = () => useSyncExternalStore(subscribe, savedSize, () => 100 as UiSize);
