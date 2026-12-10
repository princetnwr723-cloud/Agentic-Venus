"use client";
// Workspaces: groups of coworkers (e.g. "Agency", "Shop", "Personal"), like the workspace switcher of a team app.
// A coworker's workspace is saved on the chat itself (Chat.workspace), so it follows you to every device.
// An EMPTY workspace you just created is remembered in this browser until the first coworker is put in it.
import { useCallback, useEffect, useMemo, useState } from "react";
import type { Chat } from "@/lib/chats";

export const DEFAULT_WS = ""; // the key of the default workspace (chats with no workspace field)
const KEY_ACTIVE = "av:ws:active";
const KEY_EXTRA = "av:ws:extra";

export const cleanWsName = (n: string) => n.replace(/\s+/g, " ").trim().slice(0, 32);
export const wsOf = (c: Pick<Chat, "workspace">): string => cleanWsName(c.workspace ?? "");

const readJson = <T,>(k: string, d: T): T => { try { const v = localStorage.getItem(k); return v ? (JSON.parse(v) as T) : d; } catch { return d; } };
const writeJson = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } };

export type WorkspaceInfo = { key: string; label: string; count: number; isDefault: boolean; initial: string; hue: number };

/** the colour of a workspace's badge comes from its name, so it never changes */
const hueOf = (s: string) => { let h = 0; for (const ch of s) h = (h * 31 + ch.charCodeAt(0)) % 360; return h; };

export function useWorkspaces(chats: Chat[], defaultLabel: string) {
  const [active, setActiveState] = useState<string>(DEFAULT_WS);
  const [extra, setExtra] = useState<string[]>([]);

  useEffect(() => {
    setActiveState(readJson<string>(KEY_ACTIVE, DEFAULT_WS));
    setExtra(readJson<string[]>(KEY_EXTRA, []));
  }, []);

  const list = useMemo<WorkspaceInfo[]>(() => {
    const counts = new Map<string, number>();
    for (const c of chats) counts.set(wsOf(c), (counts.get(wsOf(c)) ?? 0) + 1);
    const keys = new Set<string>([DEFAULT_WS, ...counts.keys(), ...extra]);
    return [...keys]
      .sort((a, b) => (a === DEFAULT_WS ? -1 : b === DEFAULT_WS ? 1 : a.localeCompare(b)))
      .map((k) => {
        const label = k === DEFAULT_WS ? defaultLabel : k;
        return { key: k, label, count: counts.get(k) ?? 0, isDefault: k === DEFAULT_WS, initial: label.charAt(0).toUpperCase() || "W", hue: hueOf(label) };
      });
  }, [chats, extra, defaultLabel]);

  // a workspace that no longer exists falls back to the default one
  const current = list.some((w) => w.key === active) ? active : DEFAULT_WS;

  const setActive = useCallback((key: string) => { setActiveState(key); writeJson(KEY_ACTIVE, key); }, []);

  /** returns the key of the workspace (existing ones are matched ignoring upper/lower case) or "" when the name is empty */
  const create = useCallback((name: string): string => {
    const n = cleanWsName(name);
    if (!n) return "";
    const same = list.find((w) => w.label.toLowerCase() === n.toLowerCase());
    if (same) { setActive(same.key); return same.key; }
    const next = [...extra, n];
    setExtra(next); writeJson(KEY_EXTRA, next);
    setActive(n);
    return n;
  }, [list, extra, setActive]);

  /** after a rename, the remembered empty-workspace name and the active one follow it */
  const renamed = useCallback((from: string, to: string) => {
    const next = [...extra.filter((e) => e !== from), to];
    setExtra(next); writeJson(KEY_EXTRA, next);
    if (current === from) setActive(to);
  }, [extra, current, setActive]);

  const forget = useCallback((key: string) => {
    const next = extra.filter((e) => e !== key);
    setExtra(next); writeJson(KEY_EXTRA, next);
    if (current === key) setActive(DEFAULT_WS);
  }, [extra, current, setActive]);

  return { list, current, setActive, create, renamed, forget };
}

/** the workspace that is open right now (read when a new coworker is created) */
export function getActiveWorkspace(): string {
  return readJson<string>(KEY_ACTIVE, DEFAULT_WS);
}
