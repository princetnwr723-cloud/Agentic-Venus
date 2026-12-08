"use client";
// The Preview of a project that needs the cloud computer: a Next.js / Vite / Node / Python app shows the real running website in a frame,
// a program (Go, Rust, C, Java ...) shows its output. The run bar at the bottom shows the steps.
import { useEffect, useRef, useState } from "react";
import { Cloud, Loader2, Play } from "lucide-react";
import { CLI_STEPS, WEB_STEPS, type RunPlan } from "@/lib/artifact-run";
import type { CloudState } from "@/lib/artifact-run-client";
import { CloudBar, type Device } from "@/components/artifacts/RunBar";

const WIDTH: Record<Device, string> = { desktop: "100%", tablet: "820px", phone: "390px" };

export default function SandboxPreview({ plan, state, onRun, onStop, autorun, wide }: { wide?: boolean; plan: Extract<RunPlan, { mode: "web" | "cli" }>; state: CloudState; onRun: () => void; onStop: () => void; autorun?: boolean }) {
  const [device, setDevice] = useState<Device>("desktop");
  const [logOpen, setLogOpen] = useState(false);
  const [nonce, setNonce] = useState(0);
  const started = useRef(false);
  useEffect(() => { if (autorun && !started.current && state.status === "idle") { started.current = true; onRun(); } }, [autorun, state.status, onRun]);

  const mode = state.mode || plan.mode;
  const steps = mode === "cli" ? CLI_STEPS : WEB_STEPS;
  const restart = () => { setNonce((n) => n + 1); onRun(); };
  const showSite = mode === "web" && state.status === "ready" && state.url;
  const showOut = mode === "cli" && (state.status === "done" || state.status === "failed" || (state.status === "running" && state.log));

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="relative min-h-0 flex-1 overflow-auto bg-panel2">
        {showSite ? (
          <div className="flex h-full justify-center">
            <iframe
              key={`${state.url}:${nonce}`}
              src={state.url}
              title="Preview"
              sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-modals allow-downloads allow-pointer-lock"
              allow="clipboard-write; fullscreen"
              referrerPolicy="no-referrer"
              className="h-full border-0 bg-white"
              style={{ width: WIDTH[device], maxWidth: "100%", boxShadow: device === "desktop" ? undefined : "0 0 0 1px rgba(255,255,255,.08), 0 20px 60px rgba(0,0,0,.4)" }}
            />
          </div>
        ) : showOut ? (
          <pre className="m-0 h-full overflow-auto bg-[#0d0d10] p-4 font-mono text-[12.5px] leading-relaxed text-[#e6e6ea]">{state.log || (state.status === "failed" ? state.error : "")}</pre>
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
            {state.status === "running" ? <Loader2 size={26} className="animate-spin text-avatar-teal" /> : <Cloud size={28} className="text-faint" />}
            <div className="text-[14px] font-semibold text-ink">
              {state.status === "running" ? `${plan.label}: ${steps.find((s) => s.id === state.phase)?.label ?? "starting"}…` : state.status === "failed" ? "It could not start" : `${plan.label} needs a real computer`}
            </div>
            <div className="max-w-md text-[12.5px] leading-relaxed text-muted">
              {state.status === "running" ? "Your project is being installed and started in a cloud computer. The first run takes a minute; the next ones are faster."
                : state.status === "failed" ? state.error || "Check the log below."
                : "This project cannot run inside the browser. It runs on a cloud computer and the real website appears here."}
            </div>
            {state.status !== "running" && <button type="button" onClick={onRun} className="inline-flex h-9 items-center gap-2 rounded-lg bg-avatar-teal px-4 text-[13px] font-semibold text-black hover:opacity-90"><Play size={14} /> {state.status === "failed" ? "Try again" : "Run and preview"}</button>}
          </div>
        )}
      </div>
      <CloudBar wide={wide} state={state} steps={steps} device={device} onDevice={setDevice} url={showSite ? state.url : undefined} onRun={onRun} onStop={onStop} onRestart={restart} logOpen={logOpen} onLog={() => setLogOpen((v) => !v)} />
    </div>
  );
}
