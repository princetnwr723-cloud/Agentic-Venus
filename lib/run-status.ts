"use client";

// One shared line for "what is happening right now". The run bars publish it,
// the chat header shows it in small light text just under the buddy's name
// (reference: buddy -> name pill -> "is working"). Steps themselves are
// recorded for debug only; the user never sees a steps list in the chat.
import { useEffect, useState } from "react";

let current = "";
const listeners = new Set<(line: string) => void>();

export function setRunStatus(line: string) {
  const next = String(line || "").trim().slice(0, 90);
  if (next === current) return;
  current = next;
  for (const fn of listeners) fn(current);
}

export function clearRunStatus(line?: string) {
  if (line !== undefined && current !== String(line).trim().slice(0, 90)) return;
  setRunStatus("");
}

export function useRunStatus(): string {
  const [line, setLine] = useState(current);
  useEffect(() => {
    setLine(current);
    listeners.add(setLine);
    return () => { listeners.delete(setLine); };
  }, []);
  return line;
}

/** Debug-only record of steps (never rendered as a list in the chat). */
export function recordRunStep(line: string) {
  try {
    const key = "venus.runSteps";
    const prev = JSON.parse(sessionStorage.getItem(key) || "[]") as { line: string; at: number }[];
    prev.push({ line: String(line).slice(0, 160), at: Date.now() });
    sessionStorage.setItem(key, JSON.stringify(prev.slice(-60)));
  } catch { /* debug record is best effort */ }
}
