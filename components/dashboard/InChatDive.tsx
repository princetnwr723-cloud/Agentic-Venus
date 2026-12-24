"use client";

// In-chat Venus Dive. Tap in the composer -> the chat minimises and the same
// agent appears as a pill on the live screen, with the same task/context.
// Desktop app: the Electron overlay does the acting (desktopCapturer stream).
// Web (computer): getDisplayMedia live stream — the pill watches continuously,
// sends only the newest changed frame, guides step by step and asks approval
// before send/delete/pay (a browser cannot click your OS; the desktop app can).
// Phone/small screen: a clear "open on your computer" message.
// Finish/STOP returns to the chat and posts a short English summary.
// Frames are never stored: each frame is sent once and dropped.
import { useEffect, useRef, useState } from "react";
import { Mic, Square, Waves, X } from "lucide-react";
import { fetchAccess, useAccess } from "@/lib/billing-client";
import { useAuth } from "@/lib/auth-context";
import {
  diveDeviceCheck, diveSummaryMessage, diveUpsellMessage,
  inChatDiveTransition, type InChatDivePhase,
} from "@/lib/in-chat-dive-core";
import { cropForChange, frameChange, measuredFps, shouldSendFrame, type GraySample } from "@/lib/dive-live-core";
import { friendlyErrorText } from "@/lib/friendly-error";

type DiveReply = {
  status: string; annotation?: string;
  actions?: Array<{ type: string; label?: string; text?: string; name?: string }>;
  approval?: { proposed?: Array<{ type: string; label?: string }> };
  dive?: { minutesLeft: number; warn1Min: boolean; exhausted: boolean; sessionCapMinutes: number };
  error?: string;
};

declare global {
  interface Window {
    venusDesktop?: {
      isDesktop?: boolean;
      startDive?: (ctx?: unknown) => Promise<{ ok: boolean; shortcut?: string; error?: string }>;
      onDiveSummary?: (cb: (ev: { chatId?: string; text: string }) => void) => void;
    };
  }
}

export default function InChatDive({ agentName, chatId, context, draft, members, onSummary }: {
  agentName: string;
  chatId?: string;
  context: string;
  draft: string;
  /** Group chat: dive as one chosen member (same identity/context). */
  members?: Array<{ id: string; name: string }>;
  onSummary: (text: string) => void;
}) {
  const { user } = useAuth();
  const access = useAccess();
  const [phase, setPhase] = useState<InChatDivePhase>("idle");
  const [note, setNote] = useState("");
  const [annotation, setAnnotation] = useState("");
  const [nextAction, setNextAction] = useState("");
  const [minutesLeft, setMinutesLeft] = useState<number | null>(null);
  const [warn, setWarn] = useState(false);
  const [speed, setSpeed] = useState<"fast" | "balanced">("fast");
  const [member, setMember] = useState<string>("");
  const [telemetry, setTelemetry] = useState<{ fps: number; ms: number | null }>({ fps: 0, ms: null });
  const [listening, setListening] = useState(false);

  const streamRef = useRef<MediaStream | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const stopRef = useRef(false);
  const sessionRef = useRef("");
  const startedRef = useRef(0);
  const redirectRef = useRef<string | null>(null);
  const approvalRef = useRef<((ok: boolean) => void) | null>(null);
  const phaseRef = useRef(phase);
  phaseRef.current = phase;
  const speedRef = useRef(speed);
  speedRef.current = speed;

  const diveAs = members?.find((m) => m.id === member)?.name || agentName;

  // Desktop app: summary comes back over IPC when the overlay finishes/stops.
  useEffect(() => {
    window.venusDesktop?.onDiveSummary?.((ev) => {
      if (ev.chatId && chatId && ev.chatId !== chatId) return;
      setPhase("done");
      onSummary(ev.text);
      setTimeout(() => setPhase("idle"), 400);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chatId]);

  useEffect(() => () => { stopStream(); }, []);

  function stopStream() {
    stopRef.current = true;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
  }

  async function endSession(outcome: "done" | "stopped" | "blocked" | "error", detail?: string) {
    stopStream();
    const mins = startedRef.current ? (Date.now() - startedRef.current) / 60000 : 0;
    if (sessionRef.current) {
      void fetch("/api/venus-dive/end", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionId: sessionRef.current }),
      }).catch(() => {});
      sessionRef.current = "";
    }
    setPhase((p) => inChatDiveTransition(p === "idle" ? "diving" : p, "finish"));
    onSummary(diveSummaryMessage({ agentName: diveAs, outcome, detail, minutesUsed: mins }));
    setPhase("idle");
    setAnnotation(""); setNextAction("");
  }

  async function tap() {
    if (phase !== "idle" && phase !== "done") return;
    setPhase("checking");
    setNote("");
    const isDesktop = Boolean(window.venusDesktop?.isDesktop);
    const check = diveDeviceCheck({
      width: window.innerWidth,
      hasDisplayMedia: Boolean(navigator.mediaDevices?.getDisplayMedia),
      isDesktopApp: isDesktop,
    });
    if (!check.ok) {
      setPhase(inChatDiveTransition("checking", "phone"));
      setNote(check.message);
      return;
    }
    // Minutes check (server re-checks on every step; this is the friendly gate).
    if (user) {
      const fresh = await fetchAccess(user.uid, { fresh: true }).catch(() => null);
      const left = fresh?.limits?.dive.inChat.minutesLeft;
      if (left !== null && left !== undefined && left <= 0) {
        setPhase(inChatDiveTransition("checking", "minutes-exhausted"));
        setNote(diveUpsellMessage());
        return;
      }
      if (left !== null && left !== undefined) setMinutesLeft(left);
    }
    const command = draft.trim() || "Help me with what is on my screen. Ask me if you need anything.";
    if (isDesktop && window.venusDesktop?.startDive) {
      // Same agent, same context: the overlay pill takes over, chat minimises.
      const r = await window.venusDesktop.startDive({
        bucket: "in-chat", chatId, agentName: diveAs, context, command,
      }).catch(() => null);
      if (r?.ok) { setPhase("diving"); setNote(`${diveAs} is on your screen. Finish or STOP there and the summary lands here.`); return; }
      // Older desktop build without in-chat context: fall through to web stream.
    }
    await startWebDive(command);
  }

  async function startWebDive(command: string) {
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: speedRef.current === "fast" ? 10 : 5 }, audio: false,
      });
    } catch {
      setPhase("idle");
      setNote("Screen sharing was cancelled. Tap Venus Dive and choose your screen to start.");
      return;
    }
    streamRef.current = stream;
    stopRef.current = false;
    sessionRef.current = `inchat-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    startedRef.current = Date.now();
    setPhase(inChatDiveTransition("checking", "minutes-ok"));
    setAnnotation("Live — watching your screen…");
    stream.getVideoTracks()[0]?.addEventListener("ended", () => {
      if (!stopRef.current) void endSession("stopped", "Screen sharing ended.");
    });
    void runLoop(command, stream);
  }

  async function runLoop(command: string, stream: MediaStream) {
    const video = document.createElement("video");
    video.srcObject = stream;
    video.muted = true;
    await video.play().catch(() => {});
    videoRef.current = video;
    const canvas = document.createElement("canvas");
    const sampleCanvas = document.createElement("canvas");
    const history: string[] = [];
    let prevSample: GraySample | null = null;
    let lastSendAt = 0;
    let sentBefore = false;
    let step = 0;
    const captureTimes: number[] = [];

    while (!stopRef.current) {
      const fast = speedRef.current === "fast";
      const tickMs = fast ? 200 : 400;
      const tickStart = Date.now();
      captureTimes.push(tickStart);
      if (captureTimes.length > 40) captureTimes.shift();

      // Downscaled grayscale sample for change detection (never stored/sent).
      const sw = fast ? 144 : 176;
      const sh = Math.max(1, Math.round((sw * video.videoHeight) / Math.max(1, video.videoWidth)));
      sampleCanvas.width = sw; sampleCanvas.height = sh;
      const sg = sampleCanvas.getContext("2d", { willReadFrequently: true });
      if (!sg || !video.videoWidth) { await sleep(tickMs); continue; }
      sg.drawImage(video, 0, 0, sw, sh);
      const px = sg.getImageData(0, 0, sw, sh).data;
      const gray = new Float32Array(sw * sh);
      for (let i = 0; i < sw * sh; i++) gray[i] = (px[i * 4] + px[i * 4 + 1] + px[i * 4 + 2]) / 3;
      const sample: GraySample = { data: gray, width: sw, height: sh };
      const change = frameChange(prevSample, sample, fast ? 0.0015 : 0.002);
      prevSample = sample;

      const force = Boolean(redirectRef.current);
      if (!shouldSendFrame({ change, force, sentBefore, msSinceLastSend: Date.now() - lastSendAt })) {
        setTelemetry((t) => ({ ...t, fps: measuredFps(captureTimes, Date.now()) }));
        await sleep(Math.max(0, tickMs - (Date.now() - tickStart)));
        continue;
      }

      // Latest frame only; crop to the changed region when it is localised.
      const crop = cropForChange(change.box);
      const frameW = fast ? 1024 : 1440;
      const scale = frameW / Math.max(1, video.videoWidth);
      const sx = crop ? (crop.x / 1000) * video.videoWidth : 0;
      const sy = crop ? (crop.y / 1000) * video.videoHeight : 0;
      const sWid = crop ? (crop.w / 1000) * video.videoWidth : video.videoWidth;
      const sHei = crop ? (crop.h / 1000) * video.videoHeight : video.videoHeight;
      canvas.width = Math.max(1, Math.round(sWid * scale));
      canvas.height = Math.max(1, Math.round(sHei * scale));
      const g = canvas.getContext("2d");
      if (!g) break;
      g.drawImage(video, sx, sy, sWid, sHei, 0, 0, canvas.width, canvas.height);
      const frame = canvas.toDataURL("image/jpeg", fast ? 0.45 : 0.68).split(",")[1] ?? "";
      const redirect = redirectRef.current;
      redirectRef.current = null;
      lastSendAt = Date.now();
      sentBefore = true;
      step += 1;

      let reply: DiveReply;
      const sentAt = Date.now();
      try {
        const r = await fetch("/api/venus-dive/step", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            command, frame: { data: frame, mediaType: "image/jpeg" },
            bucket: "in-chat", sessionId: sessionRef.current,
            context, agentName: diveAs, history, step,
            screen: { width: video.videoWidth, height: video.videoHeight },
            stream: { live: true, frameSeq: step },
            ...(redirect ? { redirect } : {}),
            ...(crop ? { crop } : {}),
            elements: [], // web has no accessibility tree; desktop bridge supplies it
          }),
        });
        reply = (await r.json().catch(() => ({}))) as DiveReply;
        if (!r.ok) throw new Error(reply.error || `Venus Dive step failed (${r.status}).`);
      } catch (e) {
        if (stopRef.current) return;
        await endSession("error", friendlyErrorText(e, "Venus Dive could not reach the server."));
        return;
      }
      if (stopRef.current) return;
      setTelemetry({ fps: measuredFps(captureTimes, Date.now()), ms: Date.now() - sentAt });
      if (reply.dive) { setMinutesLeft(reply.dive.minutesLeft); setWarn(reply.dive.warn1Min); }
      if (reply.annotation) setAnnotation(reply.annotation);
      const acts = reply.actions ?? [];
      setNextAction(acts.map((a) => a.label || a.type).filter(Boolean).join(" · "));
      history.push(`${reply.annotation ?? reply.status} (${acts.map((a) => a.type).join(", ") || reply.status})`);

      if (reply.status === "done") { await endSession("done", reply.annotation); return; }
      if (reply.status === "blocked" || reply.status === "stuck") { await endSession("blocked", reply.annotation); return; }
      if (reply.status === "needs_approval") {
        setPhase((p) => inChatDiveTransition(p, "needs-approval"));
        const proposed = (reply.approval?.proposed ?? []).map((a) => a.label || a.type).join(" · ");
        setNextAction(proposed);
        const ok = await new Promise<boolean>((resolve) => { approvalRef.current = resolve; });
        approvalRef.current = null;
        if (stopRef.current) return;
        if (!ok) { await endSession("stopped", "You did not approve that step, so I stopped there."); return; }
        setPhase((p) => inChatDiveTransition(p, "approved"));
        history.push("Owner approved the proposed step and did it on screen.");
        lastSendAt = 0; // verification look right away
      }
      await sleep(fast ? 20 : 180);
    }
  }

  function voiceRedirect() {
    type Rec = {
      lang: string; interimResults: boolean;
      onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
      onend: (() => void) | null; onerror: (() => void) | null;
      start: () => void; stop: () => void;
    };
    const w = window as unknown as { SpeechRecognition?: new () => Rec; webkitSpeechRecognition?: new () => Rec };
    const SR = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!SR) { setNote("Voice is not available in this browser. Type in the chat instead."); return; }
    const r = new SR();
    r.lang = navigator.language || "en-US";
    r.interimResults = false;
    r.onresult = (e) => {
      const text = e.results[0]?.[0]?.transcript?.trim();
      if (text) { redirectRef.current = text; setAnnotation(`Got it — ${text}`); }
    };
    r.onend = () => setListening(false);
    r.onerror = () => setListening(false);
    try { r.start(); setListening(true); } catch { setListening(false); }
  }

  const diving = phase === "diving" || phase === "approval";
  const showPanel = phase !== "idle" && phase !== "done";

  return (
    <>
      <div className="flex shrink-0 items-center gap-1">
        {members && members.length > 1 && (
          <select
            aria-label="Dive as which agent"
            value={member}
            onChange={(e) => setMember(e.target.value)}
            className="hidden max-w-[110px] rounded-full border border-line bg-panel2 px-2 py-1.5 text-xs text-ink sm:block"
          >
            <option value="">{agentName}</option>
            {members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select>
        )}
        <button
          type="button"
          onClick={() => void tap()}
          disabled={diving || phase === "checking"}
          aria-label={`Venus Dive with ${diveAs}`}
          title="Venus Dive — this agent on your live screen"
          className="press flex h-11 shrink-0 items-center gap-1.5 rounded-full bg-gradient-to-r from-teal-400 to-cyan-500 px-3 text-sm font-semibold text-[#04241f] shadow-[0_6px_20px_-6px_rgba(45,212,191,.8)] transition hover:brightness-110 disabled:opacity-60 sm:h-9"
        >
          <Waves size={17} />
          <span className="hidden md:inline">Venus Dive</span>
        </button>
      </div>

      {showPanel && (
        <div className="fixed inset-x-3 top-3 z-[70] mx-auto max-w-xl rounded-3xl border border-teal-300/40 bg-[#07131f]/95 p-4 text-white shadow-2xl backdrop-blur sm:inset-x-0" role="status" aria-label="Venus Dive">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-teal-300 to-cyan-500 text-[#04241f]">
              <Waves size={18} />
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold">{diveAs} · Venus Dive</p>
              <p className="truncate text-xs text-white/60">
                {diving
                  ? `Live screen · ${telemetry.fps} fps${telemetry.ms !== null ? ` · ${telemetry.ms} ms response` : ""}${minutesLeft !== null ? ` · ${Math.max(0, Math.round(minutesLeft))} min left` : ""}`
                  : phase === "checking" ? "Checking your computer and minutes…" : "Venus Dive"}
              </p>
            </div>
            {diving && (
              <>
                <div className="flex rounded-full border border-white/15 p-0.5 text-[11px]">
                  {(["fast", "balanced"] as const).map((s) => (
                    <button key={s} type="button" onClick={() => setSpeed(s)}
                      className={`rounded-full px-2.5 py-1 capitalize ${speed === s ? "bg-teal-400 font-semibold text-[#04241f]" : "text-white/70"}`}>
                      {s}
                    </button>
                  ))}
                </div>
                <button type="button" onClick={voiceRedirect} aria-label="Speak to redirect"
                  className={`flex h-9 w-9 items-center justify-center rounded-full ${listening ? "animate-pulse bg-red-500" : "bg-white/10"}`}>
                  <Mic size={16} />
                </button>
                <button type="button" onClick={() => void endSession("stopped")}
                  className="flex h-10 items-center gap-1.5 rounded-full bg-red-600 px-4 text-sm font-bold text-white hover:bg-red-500">
                  <Square size={14} /> STOP
                </button>
              </>
            )}
            {!diving && (
              <button type="button" aria-label="Close" onClick={() => { setPhase("idle"); setNote(""); }}
                className="flex h-8 w-8 items-center justify-center rounded-full bg-white/10">
                <X size={15} />
              </button>
            )}
          </div>

          {warn && diving && (
            <p className="mt-2 rounded-xl bg-amber-500/20 px-3 py-2 text-xs text-amber-200">
              1 minute of dive time left — I will finish the current step, then stop cleanly.
            </p>
          )}
          {note && <p className="mt-2.5 text-sm leading-relaxed text-white/85">{note}</p>}
          {diving && annotation && <p className="mt-2.5 text-sm leading-relaxed">{annotation}</p>}
          {diving && nextAction && phase !== "approval" && (
            <p className="mt-1 text-xs text-teal-200">Next: {nextAction}</p>
          )}
          {phase === "approval" && (
            <div className="mt-3 rounded-2xl border border-amber-300/40 bg-amber-500/10 p-3">
              <p className="text-sm">This step sends, deletes or pays. Approve it first{nextAction ? `: ${nextAction}` : ""}.</p>
              <div className="mt-2.5 flex gap-2">
                <button type="button" onClick={() => approvalRef.current?.(true)}
                  className="rounded-full bg-teal-400 px-4 py-2 text-sm font-semibold text-[#04241f]">Approve</button>
                <button type="button" onClick={() => approvalRef.current?.(false)}
                  className="rounded-full border border-white/25 px-4 py-2 text-sm">Stop here</button>
              </div>
            </div>
          )}
          {phase === "exhausted" && (
            <a href="/choose-plan" className="mt-3 inline-block rounded-full bg-white px-4 py-2 text-sm font-semibold text-[#07131f]">
              Start for $1
            </a>
          )}
          {diving && (
            <p className="mt-2 text-[11px] text-white/45">
              Frames are watched live and never stored. In the desktop app {diveAs} clicks and types for you; in the browser it guides you step by step.
            </p>
          )}
        </div>
      )}
      {access?.limits && phase === "idle" && note && (
        <p className="sr-only" role="status">{note}</p>
      )}
    </>
  );
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
