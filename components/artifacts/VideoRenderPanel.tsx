"use client";
// "HD MP4" for a video artifact: the cloud computer draws every frame one by one (Pillow), adds the music and the narration voice and encodes
// the MP4 with ffmpeg, then the finished video plays here and can be saved.
import { useEffect, useRef, useState } from "react";
import { Download, Film, Loader2, X } from "lucide-react";
import { VIDEO_STEPS } from "@/lib/artifact-run";
import type { CloudState } from "@/lib/artifact-run-client";
import { CloudBar } from "@/components/artifacts/RunBar";
import { saveBlob } from "@/lib/artifacts-client";

export default function VideoRenderPanel({ title, state, onRender, onStop, onClose, autorun }: { title: string; state: CloudState; onRender: () => void; onStop: () => void; onClose: () => void; autorun?: boolean }) {
  const [logOpen, setLogOpen] = useState(false);
  const [saving, setSaving] = useState("");
  const started = useRef(false);
  useEffect(() => { if (autorun && !started.current && state.status === "idle") { started.current = true; onRender(); } }, [autorun, state.status, onRender]);
  const ready = state.status === "ready" && state.url;
  async function save() {
    setSaving("Saving…");
    try {
      const res = await fetch(state.url, { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      saveBlob(`${title.replace(/[^\w-]+/g, "-").slice(0, 40) || "video"}.mp4`, await res.blob());
      setSaving("");
    } catch { setSaving("Could not save here. Use “Open” and save from the player."); }
  }
  return (
    <div className="absolute inset-0 z-20 flex flex-col bg-bg/95 backdrop-blur">
      <div className="flex shrink-0 items-center gap-2 border-b border-line px-3 py-2">
        <Film size={16} className="text-avatar-coral" />
        <div className="min-w-0 flex-1"><div className="truncate text-[13px] font-semibold text-ink">HD MP4 · {title}</div><div className="text-[11px] text-faint">Frame by frame in a cloud computer, with music and the narration voice</div></div>
        <button type="button" onClick={onClose} aria-label="Close" className="flex h-8 w-8 items-center justify-center rounded-lg text-muted hover:bg-panel2 hover:text-ink"><X size={16} /></button>
      </div>
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 overflow-auto p-4">
        {ready ? (
          <>
            <video key={state.url} src={state.url} controls playsInline className="max-h-full max-w-full rounded-xl bg-black shadow-2xl" />
            <div className="flex flex-wrap items-center justify-center gap-2">
              <button type="button" onClick={save} className="inline-flex h-9 items-center gap-2 rounded-lg bg-avatar-teal px-4 text-[13px] font-semibold text-black hover:opacity-90"><Download size={14} /> Save MP4</button>
              <a href={state.url} target="_blank" rel="noreferrer" className="inline-flex h-9 items-center rounded-lg px-3 text-[12.5px] text-muted hover:bg-panel2 hover:text-ink">Open in a new tab</a>
              {saving && <span className="text-[12px] text-faint">{saving}</span>}
            </div>
          </>
        ) : (
          <div className="flex max-w-md flex-col items-center gap-3 text-center">
            {state.status === "running" ? <Loader2 size={28} className="animate-spin text-avatar-teal" /> : <Film size={30} className="text-faint" />}
            <div className="text-[14px] font-semibold text-ink">{state.status === "running" ? "Rendering your video…" : state.status === "failed" ? "The render stopped" : "Render a full-quality MP4"}</div>
            <div className="text-[12.5px] leading-relaxed text-muted">{state.status === "failed" ? state.error : "A cloud computer draws every frame, mixes the music with the voice-over and writes a real MP4 (H.264 + AAC). The quick browser export has no narration voice; this one does."}</div>
          </div>
        )}
      </div>
      <CloudBar state={state} steps={VIDEO_STEPS} url={ready ? state.url : undefined} onRun={onRender} runLabel="Render MP4" onStop={onStop} onRestart={onRender} logOpen={logOpen} onLog={() => setLogOpen((v) => !v)} />
    </div>
  );
}
