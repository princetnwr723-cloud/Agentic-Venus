"use client";
// Preview > Env: the keys the owner typed for one website, kept in THIS browser only (localStorage, one entry per chat + artifact).
// They are given to the preview as window.ENV (see withEnv in lib/artifacts.ts). They are never sent to the server, never published and never
// part of a download.
import { cleanEnvName, type EnvValues } from "@/lib/artifacts";

const K = (ns: string) => `vart-env:${ns}`;

export function loadEnv(ns: string): EnvValues {
  try {
    const raw = localStorage.getItem(K(ns));
    const o = raw ? JSON.parse(raw) : {};
    const out: EnvValues = {};
    if (o && typeof o === "object") for (const [k, v] of Object.entries(o)) { const n = cleanEnvName(k); if (n && typeof v === "string") out[n] = v; }
    return out;
  } catch { return {}; }
}

export function saveEnv(ns: string, values: EnvValues): EnvValues {
  const out: EnvValues = {};
  for (const [k, v] of Object.entries(values)) { const n = cleanEnvName(k); if (n && typeof v === "string" && v.trim() !== "") out[n] = v.trim().slice(0, 4000); }
  try { if (Object.keys(out).length) localStorage.setItem(K(ns), JSON.stringify(out)); else localStorage.removeItem(K(ns)); } catch { /* storage blocked: the values still work until the page is closed */ }
  return out;
}

/** `KEY=value` lines (a pasted .env file): comments, `export`, quotes and blank lines are fine. */
export function parseDotEnv(text: string): EnvValues {
  const out: EnvValues = {};
  for (const line of String(text ?? "").split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
    if (!m || line.trim().startsWith("#")) continue;
    let v = m[2];
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    const n = cleanEnvName(m[1]);
    if (n && v) out[n] = v;
  }
  return out;
}
