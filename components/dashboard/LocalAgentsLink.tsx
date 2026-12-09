"use client";

import { useEffect, useState } from "react";
import { Terminal } from "lucide-react";

type Desktop = { openAgents?: () => Promise<void> };

/**
 * PC app only. Claude Code and Codex are the companies' own tools: the person installs them, signs in inside them with their own
 * plan, and runs tasks from the app's local "Coding agents" window. This button just opens that window (it passes nothing in:
 * a web page can never start a tool on the PC). Nothing is shown on the website.
 */
export default function LocalAgentsLink() {
  const [desk, setDesk] = useState<Desktop | null>(null);
  useEffect(() => {
    const d = (window as unknown as { venusDesktop?: Desktop }).venusDesktop;
    if (d && typeof d.openAgents === "function") setDesk(d);
  }, []);
  if (!desk) return null;
  return (
    <div className="mb-3 rounded-lg border border-line p-3">
      <div className="mb-1 text-sm text-ink">Claude Code and Codex on this PC</div>
      <p className="mb-2 text-xs leading-relaxed text-muted">
        Use your own Claude plan (Pro, Max) with Claude Code, and your own ChatGPT plan (Plus, Pro and above) with Codex. They run from the tools you
        installed on this PC and you sign in inside them. AgenticVenus never sees that login.
      </p>
      <button onClick={() => void desk.openAgents?.()} className="flex items-center gap-1.5 rounded-md bg-white px-3 py-1.5 text-xs font-medium text-bg hover:opacity-90">
        <Terminal size={13} /> Open coding agents
      </button>
    </div>
  );
}
