// Server-only. Reads and controls background jobs that run inside a computer.
import { exec } from "@/lib/e2b-server";
import type { Sb } from "@/lib/sandbox-core";

export const RDIR = "/home/user/runner";
const okId = (s: string) => /^[a-z0-9]{4,24}$/.test(s);

export type RunnerEvent = {
  k: string; text: string; depth?: number; path?: string;
  lines?: Array<{ t: string; n?: number; text: string }>;
};
export type RunnerState = {
  status: "running" | "done" | "error" | "stopped" | "unknown";
  step?: number; maxSteps?: number; summary?: string; memories?: string[]; updatedAt?: number; crashed?: boolean;
  /** Per-step timings the PC runner reports so the panel can show how fast the agent is moving. */
  speed?: { captureMs?: number; modelMs?: number; stepMs?: number; unchanged?: boolean };
};

export class BusyError extends Error {
  code = "BUSY";
}

export async function runnerStatus(sb: Sb, jobId: string, offset = 0): Promise<{ state: RunnerState; events: RunnerEvent[]; next: number }> {
  if (!okId(jobId)) throw new Error("Bad job id.");
  const off = Math.max(0, Math.floor(offset) || 0);
  const r = await exec(
    sb,
    `cd ${RDIR}/jobs/${jobId} 2>/dev/null || { echo NOJOB; exit 0; }
cat state.json 2>/dev/null; echo
echo @@EXIT
cat exit 2>/dev/null; echo
echo @@LOG
tail -c 600 runner.log 2>/dev/null; echo
echo @@EV
tail -n +${off + 1} events.jsonl 2>/dev/null | head -n 300`,
    15_000
  );
  if (r.stdout.startsWith("NOJOB")) {
    return { state: { status: "unknown", crashed: true, summary: "The background job was not found on the computer." }, events: [], next: off };
  }
  const [statePart, afterState = ""] = r.stdout.split("@@EXIT\n");
  const [exitPart, afterExit = ""] = afterState.split("@@LOG\n");
  const [logPart, evPart = ""] = afterExit.split("@@EV\n");

  let state: RunnerState = { status: "running" };
  try { state = JSON.parse(statePart.trim()) as RunnerState; } catch { /* not written yet */ }
  const exitCode = exitPart.trim();
  if (state.status === "running" && exitCode !== "") {
    state = {
      ...state, status: "error", crashed: true,
      summary: `The background runner stopped unexpectedly (exit ${exitCode}). ${logPart.trim().slice(-400)}`.trim(),
    };
  }

  const events: RunnerEvent[] = [];
  for (const line of evPart.split("\n")) {
    if (!line.trim()) continue;
    try { events.push(JSON.parse(line) as RunnerEvent); } catch { break; }
  }
  return { state, events, next: off + events.length };
}

export async function stopRunner(sb: Sb, jobId: string) {
  if (!okId(jobId)) throw new Error("Bad job id.");
  await exec(sb, `touch ${RDIR}/jobs/${jobId}/stop`, 8_000);
}
