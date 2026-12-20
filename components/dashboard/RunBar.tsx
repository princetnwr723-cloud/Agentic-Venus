"use client";

import { useEffect, useRef } from "react";
import { beginActivity } from "@/lib/avatar-activity";
import { clearRunStatus, recordRunStep, setRunStatus } from "@/lib/run-status";
import { NOW, describeStep, type RunKind } from "@/lib/run-label";

/**
 * Status publisher only - renders NOTHING in the chat.
 * The one and only place run status shows is the header: buddy -> name pill ->
 * small light text just under the name. No duplicate line in the chat, ever.
 * Steps are recorded for debug only (sessionStorage).
 */
export default function RunBar({
  work, venusRun, codeRun, teamRun,
}: {
  work?: { label: string; startedAt: number; owner: string } | null;
  venusRun: unknown | null;
  codeRun: unknown | null;
  teamRun: string | null;
}) {
  const cur = work
    ? describeStep(work.owner, work.label)
    : teamRun ? { kind: "team" as RunKind, line: NOW.team }
      : codeRun ? { kind: "command" as RunKind, line: NOW.command }
        : { kind: "work" as RunKind, line: venusRun ? NOW.work : NOW.work };

  const lastKey = useRef("");
  useEffect(() => {
    if (lastKey.current === cur.line) return;
    lastKey.current = cur.line;
    setRunStatus(cur.line);
    recordRunStep(cur.line);
  }, [cur.line]);
  useEffect(() => () => clearRunStatus(), []);
  useEffect(() => beginActivity(), []);
  return null;
}
