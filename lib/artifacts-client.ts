"use client";
// Browser-side helpers for artifacts: the version registry (an artifact with the same id written again later in the chat is a new
// version of it), a tiny store-only ZIP writer for code projects, file download, and per-artifact persistent storage (window.storage).
import { useSyncExternalStore } from "react";
import type { Artifact, ArtifactFile } from "@/lib/artifacts";

/* ---------------- versions ---------------- */

type Entry = { chat: string; id: string; versions: Artifact[] };
const reg = new Map<string, Entry>();
const subs = new Set<() => void>();
let rev = 0;
const key = (chat: string, id: string) => `${chat}::${id}`;
const hash = (s: string) => { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0; return h >>> 0; };

/** Remembers a finished artifact. Returns its version number (1 = first). The same content twice is one version. */
export function registerArtifact(chat: string, a: Artifact): number {
  const k = key(chat, a.id);
  let e = reg.get(k);
  if (!e) { e = { chat, id: a.id, versions: [] }; reg.set(k, e); }
  const h = hash(a.content + "\u0000" + a.title + "\u0000" + a.kind);
  const at = e.versions.findIndex((v) => hash(v.content + "\u0000" + v.title + "\u0000" + v.kind) === h);
  if (at >= 0) return at + 1;
  e.versions = [...e.versions, a];
  rev++; subs.forEach((f) => f());
  return e.versions.length;
}
const NO_VERSIONS: Artifact[] = [];
// must return the SAME array while nothing changed: a fresh [] each call makes useSyncExternalStore re-render forever (React error #185)
export function versionsOf(chat: string, id: string): Artifact[] { return reg.get(key(chat, id))?.versions ?? NO_VERSIONS; }
export function useVersions(chat: string, id: string): Artifact[] {
  return useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, () => { void rev; return versionsOf(chat, id); }, () => NO_VERSIONS);
}

/* ---------------- download ---------------- */

export function saveBlob(name: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
export function saveText(name: string, mime: string, text: string) { saveBlob(name, new Blob([text], { type: mime + ";charset=utf-8" })); }
export function saveDataUrl(name: string, dataUrl: string) {
  const i = dataUrl.indexOf(",");
  if (i < 0) return;
  const bin = atob(dataUrl.slice(i + 1));
  const u8 = new Uint8Array(bin.length);
  for (let n = 0; n < bin.length; n++) u8[n] = bin.charCodeAt(n);
  saveBlob(name, new Blob([u8], { type: /^data:([^;,]+)/.exec(dataUrl)?.[1] ?? "application/octet-stream" }));
}

/* ---------------- zip (store only, no compression) ---------------- */

let CRC: Uint32Array | null = null;
function crc32(b: Uint8Array): number {
  if (!CRC) { CRC = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; CRC[n] = c >>> 0; } }
  let c = 0xffffffff;
  for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
export function zipFiles(files: ArtifactFile[]): Blob {
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  const u16 = (n: number) => [n & 255, (n >>> 8) & 255];
  const u32 = (n: number) => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255];
  for (const f of files) {
    const name = enc.encode(f.path), data = enc.encode(f.content), crc = crc32(data);
    const local = new Uint8Array([0x50, 0x4b, 3, 4, ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0x21), ...u32(crc), ...u32(data.length), ...u32(data.length), ...u16(name.length), ...u16(0), ...name]);
    parts.push(local, data);
    central.push(new Uint8Array([0x50, 0x4b, 1, 2, ...u16(20), ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0x21), ...u32(crc), ...u32(data.length), ...u32(data.length), ...u16(name.length), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(offset), ...name]));
    offset += local.length + data.length;
  }
  const cdSize = central.reduce((n, c) => n + c.length, 0);
  const end = new Uint8Array([0x50, 0x4b, 5, 6, ...u16(0), ...u16(0), ...u16(files.length), ...u16(files.length), ...u32(cdSize), ...u32(offset), ...u16(0)]);
  return new Blob([...parts, ...central, end] as BlobPart[], { type: "application/zip" });
}

/* ---------------- persistent storage for artifacts (window.storage) ---------------- */
// Lives in the browser of the owner, one namespace per chat + artifact. Values are text, up to 200 KB each, 500 keys.

const SK = (ns: string, k: string) => `vart:${ns}:${k}`;
export function storageCall(ns: string, op: string, args: unknown[]): unknown {
  const a = args.map((x) => (typeof x === "string" ? x : String(x ?? "")));
  try {
    if (op === "get") { const v = localStorage.getItem(SK(ns, a[0])); if (v === null) throw new Error("not found"); return { key: a[0], value: v, shared: false }; }
    if (op === "set") {
      if (a[1].length > 200_000) throw new Error("value too large (200 KB max)");
      if (Object.keys(localStorage).filter((k) => k.startsWith(`vart:${ns}:`)).length >= 500 && localStorage.getItem(SK(ns, a[0])) === null) throw new Error("too many keys (500 max)");
      localStorage.setItem(SK(ns, a[0]), a[1]); return { key: a[0], value: a[1], shared: false };
    }
    if (op === "delete") { const had = localStorage.getItem(SK(ns, a[0])) !== null; localStorage.removeItem(SK(ns, a[0])); return { key: a[0], deleted: had, shared: false }; }
    if (op === "list") { const pre = `vart:${ns}:`; return { keys: Object.keys(localStorage).filter((k) => k.startsWith(pre) && k.slice(pre.length).startsWith(a[0] ?? "")).map((k) => k.slice(pre.length)), prefix: a[0] ?? "", shared: false }; }
  } catch (e) { throw e instanceof Error ? e : new Error("storage failed"); }
  throw new Error("unknown storage operation");
}

/* ---------------- everything made in one chat ---------------- */

/** The newest version of every artifact of a chat, newest first. */
export function chatArtifacts(chat: string): Artifact[] {
  const out: Array<{ a: Artifact; n: number }> = [];
  for (const e of reg.values()) if (e.chat === chat && e.versions.length) out.push({ a: e.versions[e.versions.length - 1], n: e.versions.length });
  return out.map((x) => x.a);
}
export function useChatArtifacts(chat: string): Artifact[] {
  return useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, () => { void rev; return cached(chat); }, () => EMPTY);
}
const EMPTY: Artifact[] = [];
let cacheRev = -1; const cache = new Map<string, Artifact[]>();
function cached(chat: string): Artifact[] {
  if (cacheRev !== rev) { cache.clear(); cacheRev = rev; }
  let v = cache.get(chat);
  if (!v) { v = chatArtifacts(chat).reverse(); cache.set(chat, v); }
  return v;
}
