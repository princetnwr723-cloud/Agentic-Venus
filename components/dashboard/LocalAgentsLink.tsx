"use client";

import { useEffect, useState } from "react";
import { MonitorDown, Terminal } from "lucide-react";
import BrandLogo from "@/components/rich/BrandLogo";
import { brandByName } from "@/lib/brand-logos";
import { detectDesktopOs, downloadUrlForOs } from "@/lib/download-links";

type Desktop = { openAgents?: () => Promise<void> };

const TOOLS = [
  ["claude", "Claude Code", "Runs on your own Claude Pro/Max plan"],
  ["chatgpt", "Codex", "Runs on your own ChatGPT Plus/Pro plan"],
  ["opencode", "OpenCode", "ChatGPT, Copilot, OpenCode Go or any provider key"],
] as const;

/**
 * PC app: Claude Code, Codex and OpenCode are the tools installed on the person's own PC. They sign in inside
 * those tools with their own plan; AgenticVenus never sees that login. This only opens the app's local
 * "Coding agents" window (it passes nothing in: a web page can never start a tool on the PC).
 * On web/mobile it shows an honest note instead (onboarding only), because these tools run on the PC.
 */
export default function LocalAgentsLink({ showWebNote = false }: { showWebNote?: boolean } = {}) {
  const [desk, setDesk] = useState<Desktop | null>(null);
  const [checked, setChecked] = useState(false);
  useEffect(() => {
    const d = (window as unknown as { venusDesktop?: Desktop }).venusDesktop;
    if (d && typeof d.openAgents === "function") setDesk(d);
    setChecked(true);
  }, []);
  if (!desk && !showWebNote) return null;
  if (!checked && showWebNote) return null;

  return (
    <div className="rounded-3xl border border-line p-4">
      <div className="text-[14.5px] font-semibold tracking-tight">Run on your PC, on your own plan</div>
      <p className="mt-1 text-[12.5px] leading-relaxed text-muted">
        These coding agents run on your PC with the plan you already pay for. You sign in inside each tool itself;
        AgenticVenus never sees or stores that login.
      </p>
      <div className="mt-3 grid gap-2">
        {TOOLS.map(([brand, label, sub]) => {
          const b = brandByName(brand);
          return (
            <div key={label} className="flex items-center gap-3 rounded-2xl bg-panel2 p-2.5">
              <BrandLogo brand={b} name={b?.label ?? label} color={b?.color ?? "#6d5cff"} size={38} />
              <span className="min-w-0">
                <span className="block text-[13.5px] font-semibold">{label}</span>
                <span className="block text-[12px] leading-snug text-muted">{sub}</span>
              </span>
            </div>
          );
        })}
      </div>
      {desk ? (
        <button onClick={() => void desk.openAgents?.()} className="press mt-3 flex h-11 w-full items-center justify-center gap-2 rounded-full bg-gradient-to-b from-[#7a68ff] to-[#4f46e5] text-[13.5px] font-semibold text-white shadow-[0_12px_28px_-10px_rgba(109,92,255,0.85)]">
          <Terminal size={15} /> Open coding agents on this PC
        </button>
      ) : (
        <a href={downloadUrlForOs(detectDesktopOs(navigator.userAgent, navigator.platform))} className="press mt-3 flex h-11 w-full items-center justify-center gap-2 rounded-full border border-line text-[13.5px] font-semibold">
          <MonitorDown size={15} /> These run in the PC app — get it
        </a>
      )}
    </div>
  );
}
