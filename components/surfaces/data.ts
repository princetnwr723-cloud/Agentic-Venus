"use client";
// Shared real-data hooks for the surfaces (Home / Library / Planning / Usage / Workflows).
// Everything reads the same collections the dashboard already writes: chats, routines, traces, recipes.
import { useCallback, useEffect, useState } from "react";
import { collection, getDocs } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { useAuth } from "@/lib/auth-context";
import { listChats, type Chat } from "@/lib/chats";
import type { Routine } from "@/lib/routines";
import { listTraces, type Trace } from "@/lib/trace";
import { listRecipes, type Recipe } from "@/lib/recipes";

export type Load<T> = { data: T | null; error: string; reload: () => void };

function useLoad<T>(fn: (uid: string) => Promise<T>): Load<T> {
  const { user } = useAuth();
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState("");
  const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  useEffect(() => {
    if (!user) { setData(null); return; }
    let live = true;
    setError("");
    fn(user.uid)
      .then((d) => { if (live) setData(d); })
      .catch((e) => { if (live) setError(e instanceof Error ? e.message : "Could not load."); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, tick]);
  return { data, error, reload };
}

export const useChats = () => useLoad<Chat[]>((uid) => listChats(uid));
export const useTraces = () => useLoad<Trace[]>((uid) => listTraces(uid));
export const useRecipes = () => useLoad<Recipe[]>((uid) => listRecipes(uid));

/** Every routine of the account (the dashboard panel only lists one chat's). */
export const useAllRoutines = () =>
  useLoad<Routine[]>(async (uid) => {
    const snap = await getDocs(collection(db, "users", uid, "routines"));
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<Routine, "id">) }))
      .sort((a, b) => (a.nextRunAt || 0) - (b.nextRunAt || 0));
  });

/** Run a routine now through the same server route the dashboard Routines panel uses. */
export async function runRoutineNow(getToken: () => Promise<string>, id: string): Promise<void> {
  const res = await fetch("/api/routines/manage", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${await getToken()}` },
    body: JSON.stringify({ action: "run_now", id }),
  });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d?.error || `Could not run it (HTTP ${res.status}).`);
}
