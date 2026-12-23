"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUp,
  ChevronDown,
  ChevronLeft,
  ExternalLink,
  Eye,
  EyeOff,
  Lock,
  ShieldCheck,
  Folder,
  GitBranch,
  Globe,
  Hand,
  Loader2,
  Maximize2,
  MessageSquare,
  Minimize2,
  Play,
  Plus,
  Power,
  RefreshCw,
  Square,
  Terminal,
  Trash2,
  X,
} from "lucide-react";
import { redactSecretsInText } from "@/lib/form-field-core";
import { cleanStepLines } from "@/lib/browser-stability-core";
import { FIELD_META, cleanedLoginValues, loginCardTtl, normalizeLoginFields, validateLoginCard, type LoginFieldKind, type LoginValues } from "@/lib/login-card-core";
import { brandByName } from "@/lib/brand-logos";
import BrandLogo from "@/components/rich/BrandLogo";
import BrowserBar from "@/components/dashboard/pc/BrowserBar";
import ChangesTab from "@/components/dashboard/pc/ChangesTab";
import FilesTab from "@/components/dashboard/pc/FilesTab";
import NotReady from "@/components/dashboard/pc/NotReady";
import TerminalSwitch from "@/components/dashboard/pc/TerminalSwitch";
import LocalScreen, { isLocalView } from "@/components/dashboard/LocalScreen";
import BotAvatar from "@/components/BotAvatar";
import { avatarFor, getActiveChat } from "@/lib/avatar-activity";
import { useAccess } from "@/lib/billing-client";
import { machineLabel } from "@/lib/plans";
import type { AvatarColor } from "@/lib/bots";
import { friendlyErrorText, pcCalmStatus } from "@/lib/friendly-error";
import { frameVerdict, initialLiveView, liveViewStep, type LiveViewMachine } from "@/lib/black-frame-core";
import { browserFillGeometry, isRealBoxChange } from "@/lib/login-flow-core";

/** Live clock in the person's own time zone (the browser's, so it matches the sandbox, which is created with the same zone). */
function useClock() {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    setNow(new Date());
    const t = setInterval(() => setNow(new Date()), 15_000);
    return () => clearInterval(t);
  }, []);
  return now;
}

export type PcStatus = "idle" | "creating" | "loading" | "ready" | "paused" | "error";

/** Per-step timings from the running PC agent (runner state.speed), plus its step count. */
export type PcSpeed = { captureMs?: number; modelMs?: number; stepMs?: number; unchanged?: boolean; step?: number };

const fmtMs = (ms: number) => (ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${Math.round(ms)}ms`);

export type AgentRequest =
  | { kind: "login"; site: string; fields?: LoginFieldKind[]; reason?: string; error?: string; askedAt?: number }
  | { kind: "choice"; question: string; options: string[] }
  | { kind: "text"; question: string }
  | { kind: "handoff"; message: string };

export type RequestReply =
  | { type: "login"; values: LoginValues; remember: boolean }
  | { type: "cancel" }
  | { type: "self" }
  | { type: "answer"; text: string }
  | { type: "handoff_done" };

/** The waiting countdown ticks alone: the card (and its focused password box)
 *  must not re-render every second — on iOS that churn could drop the keyboard. */
function LoginCountdown({ expiresAt }: { expiresAt: number }) {
  const [leftMs, setLeftMs] = useState(() => expiresAt - Date.now());
  useEffect(() => {
    const t = setInterval(() => setLeftMs(expiresAt - Date.now()), 1000);
    return () => clearInterval(t);
  }, [expiresAt]);
  if (leftMs <= 0) return <> This card has expired — ask the agent again.</>;
  const mins = Math.floor(leftMs / 60000);
  const secs = Math.floor((leftMs % 60000) / 1000);
  return <> The agent waits {mins}:{String(secs).padStart(2, "0")} more.</>;
}

export function RequestCard({
  request,
  onReply,
}: {
  request: AgentRequest;
  onReply: (r: RequestReply) => void;
}) {
  const [values, setValues] = useState<LoginValues>({});
  const [showPw, setShowPw] = useState(false);
  const [remember, setRemember] = useState(true);
  const [touched, setTouched] = useState(false);
  const [text, setText] = useState("");
  const [answered, setAnswered] = useState(false);
  const answeredRef = useRef(false);
  // A new card in the same spot (a retry after a wrong password) starts clean: the old
  // typed password, the show-password eye and the save tick must not carry over.
  const requestKey = JSON.stringify(request);
  const seenKey = useRef(requestKey);
  useEffect(() => {
    if (seenKey.current === requestKey) return;
    seenKey.current = requestKey;
    answeredRef.current = false;
    setAnswered(false); setValues({}); setShowPw(false); setRemember(true); setTouched(false); setText("");
  }, [requestKey]);
  // Exactly one reply leaves this card: double tap, Enter twice, and cancel-then-submit
  // all used to send a second answer that overwrote the first.
  const replyOnce = (r: RequestReply) => {
    if (answeredRef.current) return;
    answeredRef.current = true;
    setAnswered(true);
    setValues({}); setShowPw(false); setText("");
    onReply(r);
  };

  const fields = request.kind === "login" ? normalizeLoginFields(request.fields) : [];
  const askedAt = request.kind === "login" ? request.askedAt : undefined;
  const expiresAt = askedAt ? askedAt + loginCardTtl(fields) : 0;
  const [expired, setExpired] = useState(false);
  useEffect(() => {
    if (!expiresAt) return;
    const t = setTimeout(() => setExpired(true), Math.max(0, expiresAt - Date.now()));
    return () => clearTimeout(t);
  }, [expiresAt]);

  const box = "mx-3 mb-2 rounded-2xl border border-gold/50 bg-panel p-4 shadow-[0_8px_30px_rgba(0,0,0,0.25)]";
  // 16px text: iOS never auto-zooms on focus (zoom + unzoom shook the layout
  // and could drop the keyboard). min-h 48px = a real tap target everywhere.
  const input =
    "min-h-[48px] w-full rounded-xl border border-line bg-bg px-3.5 py-2.5 text-base text-ink placeholder:text-faint focus:border-gold focus:outline-none";

  if (request.kind === "login") {
    const site = request.site || "this site";
    const brand = brandByName(site);
    const errors = validateLoginCard(fields, values);
    const ready = Object.keys(errors).length === 0;
    const otpOnly = fields.length === 1 && fields[0] === "otp";
    const submit = () => {
      setTouched(true);
      if (!ready || expired || answeredRef.current) return;
      replyOnce({ type: "login", values: cleanedLoginValues(fields, values), remember: otpOnly ? false : remember });
    };
    return (
      <div className={`${box} av-login-card`} data-av-login-card role="group" aria-label={`Log in to ${site}`}>
        <div className="mb-1 flex items-center gap-3">
          <BrandLogo brand={brand} name={brand?.label || site} color={brand?.color || "#6B7280"} size={40} />
          <div className="min-w-0 flex-1">
            <p className="truncate text-[15px] font-semibold text-ink">{otpOnly ? `Code for ${brand?.label || site}` : `Log in to ${brand?.label || site}`}</p>
            <p className="text-xs text-muted">{request.reason || (otpOnly ? "The site sent you a one-time code. Type it here." : "The agent needs this login to continue.")}</p>
          </div>
          <button onClick={() => replyOnce({ type: "cancel" })} disabled={answered} aria-label="Cancel" className="shrink-0 rounded-full p-1.5 text-muted hover:bg-panel2 hover:text-ink"><X size={16} /></button>
        </div>
        {request.error && (
          <p className="mb-2 rounded-lg border border-red-400/40 bg-red-400/10 px-3 py-2 text-xs text-red-300">
            The site said: {request.error} Check the details and try again.
          </p>
        )}
        <form
          className="mt-3 space-y-3"
          autoComplete="off"
          noValidate
          onSubmit={(e) => { e.preventDefault(); submit(); }}
        >
          {fields.map((f, i) => {
            const meta = FIELD_META[f];
            const err = touched ? errors[f] : undefined;
            return (
              <div key={f}>
                <label htmlFor={`login-${f}`} className="mb-1 block text-xs font-medium text-muted">{meta.label}</label>
                <div className="relative">
                  <input
                    id={`login-${f}`}
                    type={f === "password" && showPw ? "text" : meta.inputType}
                    inputMode={meta.inputMode as React.HTMLAttributes<HTMLInputElement>["inputMode"]}
                    autoComplete={meta.autoComplete}
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    enterKeyHint={i === fields.length - 1 ? "done" : "next"}
                    value={values[f] ?? ""}
                    disabled={answered}
                    maxLength={f === "password" ? 512 : f === "email" ? 254 : f === "otp" ? 12 : 64}
                    onChange={(e) => setValues((v) => ({ ...v, [f]: e.target.value }))}
                    placeholder={meta.placeholder}
                    aria-invalid={Boolean(err)}
                    className={`${input} ${f === "password" ? "pr-11" : ""} ${f === "otp" ? "text-center text-lg tracking-[0.35em]" : ""} ${err ? "border-red-400/60" : ""}`}
                  />
                  {f === "password" && (
                    <button
                      type="button"
                      tabIndex={-1}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => setShowPw((v) => !v)}
                      aria-label={showPw ? "Hide password" : "Show password"}
                      className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full p-1.5 text-muted hover:bg-panel2 hover:text-ink"
                    >
                      {showPw ? <EyeOff size={16} /> : <Eye size={16} />}
                    </button>
                  )}
                </div>
                {err && <p className="mt-1 text-[11px] text-red-300">{err}</p>}
              </div>
            );
          })}
          {!otpOnly && (
            <label className="flex cursor-pointer items-center gap-2 text-xs text-muted">
              <input type="checkbox" checked={remember} disabled={answered} onChange={(e) => setRemember(e.target.checked)} className="h-4 w-4 accent-current" />
              Save for next time (encrypted, only you)
            </label>
          )}
          <div className="flex gap-2 pt-0.5">
            <button type="button" disabled={answered} onClick={() => replyOnce({ type: "self" })} className="flex-1 rounded-xl border border-line py-2.5 text-xs font-medium text-ink hover:bg-panel2">
              Do it myself
            </button>
            <button type="submit" disabled={!ready || answered || expired} className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-white py-2.5 text-xs font-semibold text-bg hover:opacity-90 disabled:opacity-40">
              <Lock size={13} aria-hidden="true" />{answered ? "Logging you in…" : otpOnly ? "Send code" : "Log in"}
            </button>
          </div>
          <p className="flex items-start gap-1.5 text-[11px] leading-relaxed text-faint">
            <ShieldCheck size={13} className="mt-0.5 shrink-0" aria-hidden="true" />
            <span>
              Typed straight into the browser for you. The AI never sees it, and it is never written in the chat.
              {expiresAt ? <LoginCountdown expiresAt={expiresAt} /> : ""}
            </span>
          </p>
        </form>
      </div>
    );
  }

  if (request.kind === "choice") {
    return (
      <div className={box}>
        <p className="mb-2 text-sm text-ink">{request.question}</p>
        <div className="flex flex-wrap gap-1.5">
          {request.options.map((o) => (
            <button
              key={o}
              onClick={() => replyOnce({ type: "answer", text: o })}
              className="rounded-full border border-line px-3 py-1.5 text-xs text-ink hover:bg-panel2"
            >
              {o}
            </button>
          ))}
        </div>
      </div>
    );
  }

  if (request.kind === "text") {
    return (
      <div className={box}>
        <p className="mb-2 text-sm text-ink">{request.question}</p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (text.trim()) replyOnce({ type: "answer", text: text.trim() });
          }}
          className="flex gap-2"
        >
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Type your answer"
            autoComplete="off"
            className={input}
          />
          <button
            type="submit"
            disabled={!text.trim()}
            className="rounded-md bg-white px-3 text-xs font-medium text-bg hover:opacity-90 disabled:opacity-40"
          >
            Send
          </button>
        </form>
      </div>
    );
  }

  return (
    <div className={box}>
      <p className="mb-2 text-sm text-ink">{request.message}</p>
      <button
        onClick={() => replyOnce({ type: "handoff_done" })}
        className="w-full rounded-md bg-white py-2 text-xs font-medium text-bg hover:opacity-90"
      >
        I&rsquo;m done, continue
      </button>
    </div>
  );
}

type TabKind = "browser" | "changes" | "chat" | "terminal" | "files";
const TABS: Record<TabKind, { label: string; Icon: typeof Globe }> = {
  browser: { label: "Cloud browser", Icon: Globe },
  changes: { label: "Changes", Icon: GitBranch },
  chat: { label: "Side chat", Icon: MessageSquare },
  terminal: { label: "Terminal", Icon: Terminal },
  files: { label: "Files", Icon: Folder },
};
const ORDER: TabKind[] = ["browser", "chat", "changes", "terminal", "files"];
// Terminal / Files / Changes are advanced tools: not open by default, added from
// the tab menu under "Advanced" only when the owner asks for them.
const DEFAULT_OPEN: TabKind[] = ["browser", "chat"];
const ADVANCED: TabKind[] = ["changes", "terminal", "files"];
// Which tabs are open in each computer's panel (kept while the page stays open).
const OPEN = new Map<string, TabKind[]>();

// The browser's own bars (tab strip + address bar of Chrome) are hidden in the live view: the Cloud browser has its own.
const CHROME_BARS = 86;

/** What the agent is doing, the questions it asks, and a box to give it a task. Used in the Side chat tab. */
function TaskConsole({
  steps, request, running, onReply, onRunTask, onStop, onRedirect,
}: {
  steps: string[]; request: AgentRequest | null; running: boolean;
  onReply: (r: RequestReply) => void; onRunTask: (t: string) => void; onStop: () => void;
  onRedirect?: (t: string) => void;
}) {
  const [task, setTask] = useState("");
  const logEnd = useRef<HTMLDivElement>(null);
  useEffect(() => { logEnd.current?.scrollIntoView({ behavior: "smooth", block: "end" }); }, [steps.length, request]);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const t = task.trim();
    if (!t) return;
    setTask("");
    // While a task runs, the box redirects the agent mid-task instead of starting a second task.
    if (running) onRedirect?.(t);
    else onRunTask(t);
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className={`min-h-0 flex-1 space-y-1 overflow-y-auto px-4 py-2 text-[11px] leading-relaxed text-muted`}>
        {steps.length === 0 && !running && (
          <p className="py-6 text-center text-xs text-muted">Give the agent a task in the browser. Everything it does shows up here, step by step.</p>
        )}
        {cleanStepLines(steps.map((s) => redactSecretsInText(s))).map((s, i) => (<p key={i} className="break-words">{s}</p>))}
        <div ref={logEnd} />
      </div>
      {request && request.kind !== "login" && (
        <div className="pt-2">
          <RequestCard key={JSON.stringify(request)} request={request} onReply={onReply} />
        </div>
      )}
      {request?.kind === "login" && (
        <p className="mx-3 mb-2 rounded-2xl border border-gold/50 bg-panel p-4 text-sm text-ink">The secure login card is in your chat — fill it there and I will log in for you.</p>
      )}
      <form onSubmit={submit} className="flex items-center gap-2 px-3 py-3">
        <input
          value={task}
          onChange={(e) => setTask(e.target.value)}
          placeholder={running ? "Message to redirect the agent…" : "Give it a task in the browser…"}
          className="min-h-[44px] min-w-0 flex-1 rounded-full border border-line bg-bg px-4 py-2 text-base text-ink placeholder:text-faint focus:border-gold focus:outline-none"
        />
        {running && (
          <button type="button" onClick={onStop} title="Stop" className="shrink-0 rounded-full bg-red-500 p-2.5 text-white hover:opacity-90"><Square size={14} /></button>
        )}
        <button type="submit" title={running ? "Redirect the agent" : "Run task"} disabled={!task.trim()} className="shrink-0 rounded-full bg-white p-2.5 text-bg hover:opacity-90 disabled:opacity-40"><ArrowUp size={16} /></button>
      </form>
      <p className="px-4 pb-3 text-[10px] leading-relaxed text-faint">
        {running
          ? "Sending redirects the running agent — it picks the message up on its next step."
          : <>Tasks need a vision-capable model (Claude, GPT-4o, Gemini…) — pick one in the chat&rsquo;s model picker.</>}
      </p>
    </div>
  );
}

export default function PcPanel({
  chatId,
  hasComputer,
  agentName,
  agentColor,
  apiKey,
  sandboxId,
  status,
  error,
  screenUrl,
  viewKey,
  steps,
  running,
  speed,
  request,
  fullscreen,
  wide,
  headerSlot,
  onClose,
  onStart,
  onReload,
  onPause,
  onDelete,
  onRunTask,
  onStop,
  onRedirect,
  onReply,
  onToggleFullscreen,
}: {
  chatId: string;
  hasComputer: boolean;
  agentName?: string;
  agentColor?: AvatarColor;
  apiKey?: string;
  sandboxId?: string;
  status: PcStatus;
  error: string | null;
  screenUrl: string | null;
  viewKey?: string | null;
  steps: string[];
  running: boolean;
  speed?: PcSpeed | null;
  request: AgentRequest | null;
  fullscreen: boolean;
  wide: boolean;
  /** Extra chrome inside the panel (group member browser tabs) — never in page flow, so it can never squeeze the chat. */
  headerSlot?: React.ReactNode;
  onClose: () => void;
  onStart: () => void;
  onReload: () => void;
  onPause: () => void;
  onDelete: () => void;
  onRunTask: (task: string) => void;
  onStop: () => void;
  onRedirect?: (text: string) => void;
  onReply: (r: RequestReply) => void;
  onToggleFullscreen: () => void;
}) {
  const [takeControl, setTakeControl] = useState(false);
  const clock = useClock();
  const access = useAccess();
  const machinePlan = access?.plan ?? "free";
  // Honest machine label: a paid plan whose bigger template is not set up on the server
  // yet really runs at the standard size — never claim the plan size in that case.
  const machineNotSetUp = machinePlan !== "free" && access?.machineConfigured === false;
  const [terminalBusy, setTerminalBusy] = useState(false);
  const [filesBusy, setFilesBusy] = useState(false);
  const pauseBlocked = running || terminalBusy || filesBusy;

  // ---- the workspace tabs (Cloud browser, Changes, Side chat, Terminal, Files) ----
  const boxKey = sandboxId ?? "none";
  const [open, setOpen] = useState<TabKind[]>(() => OPEN.get(boxKey) ?? DEFAULT_OPEN);
  const [active, setActive] = useState<TabKind>("browser");
  const [menu, setMenu] = useState(false);
  const [adding, setAdding] = useState(false);
  const [visited, setVisited] = useState<Set<TabKind>>(() => new Set<TabKind>(["browser"]));
  useEffect(() => { OPEN.set(boxKey, open); }, [boxKey, open]);
  useEffect(() => { setVisited((v) => (v.has(active) ? v : new Set(v).add(active))); }, [active]);

  const closeTab = (k: TabKind) => {
    const rest = open.filter((x) => x !== k);
    setOpen(rest);
    if (active === k) setActive(rest[0] ?? "browser");
  };
  const openTab = (k: TabKind) => {
    setOpen((o) => (o.includes(k) ? o : ORDER.filter((x) => x === k || o.includes(x))));
    setActive(k);
    setMenu(false);
    setAdding(false);
  };
  const show = (k: TabKind) => active === k && open.includes(k);
  const ActiveIcon = TABS[active].Icon;

  // A login or question from the agent needs the person: jump to where it can be answered.
  useEffect(() => {
    if (request && !open.includes("browser") && !open.includes("chat")) openTab("browser");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request]);

  useEffect(() => {
    if (request?.kind === "handoff") setTakeControl(true);
  }, [request]);

  useEffect(() => {
    if (!fullscreen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onToggleFullscreen();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [fullscreen, onToggleFullscreen]);

  const localView = isLocalView(screenUrl);
  const src = useMemo(() => {
    if (!screenUrl || isLocalView(screenUrl)) return null;
    const u = new URL(screenUrl);
    if (takeControl) u.searchParams.delete("view_only");
    else u.searchParams.set("view_only", "true");
    return u.toString();
  }, [screenUrl, takeControl]);

  // ---- the live view, without Chrome's own bars ----
  const [cleanView, setCleanView] = useState(true);
  const [screen, setScreen] = useState({ w: 1920, h: 1080 });
  const onScreen = useCallback((w: number, h: number) => setScreen((s) => (s.w === w && s.h === h ? s : { w, h })), []);
  const [boxEl, setBoxEl] = useState<HTMLDivElement | null>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    if (!boxEl) return;
    // while the browser tab is hidden its size reads 0: keep the last real size so the live view is never rebuilt
    const read = () => {
      const w = boxEl.clientWidth, h = boxEl.clientHeight;
      // Only a REAL size change (rotation, panel resize) resizes the live
      // frame. 1-6px wobbles (rubber-band, URL bar, keyboard animation)
      // used to resize the iframe back and forth: the shaking double-frame.
      if (w > 0 && h > 0) setBox((b) => (isRealBoxChange(b, { w, h }) ? { w, h } : b));
    };
    read();
    const ro = new ResizeObserver(read);
    ro.observe(boxEl);
    return () => ro.disconnect();
  }, [boxEl]);
  const crop = cleanView && screen.h > CHROME_BARS + 200;
  // Fill the box in BOTH dimensions on phone, tablet and PC — never the tiny
  // letterboxed picture with grey bars from Prince's video. Before the box is
  // measured, fill by aspect via CSS (100% x 100%) instead of a fixed size.
  const fill = browserFillGeometry(box.w, box.h, screen.w, screen.h - CHROME_BARS);
  const scale = fill.scale;

  // The live view never shows a black box: loading state until the frame loads,
  // then a retry state if it takes too long.
  const [frameLoaded, setFrameLoaded] = useState(false);
  const [frameSlow, setFrameSlow] = useState(false);
  const [frameKey, setFrameKey] = useState(0);
  useEffect(() => {
    setFrameLoaded(false);
    setFrameSlow(false);
    if (!src) return;
    const timer = setTimeout(() => setFrameSlow(true), 12_000);
    return () => clearTimeout(timer);
  }, [src, frameKey]);

  // Black-frame guard: the stream iframe can load and still paint pure black
  // inside (display asleep after resume). Sample the real picture through the
  // screenshot endpoint; black >2s -> screenshot polling + wake + reconnect,
  // never a black box. (This is why the old onLoad-only fix did not hold.)
  const [liveView, setLiveView] = useState<LiveViewMachine>(initialLiveView);
  const [fallbackShot, setFallbackShot] = useState<string | null>(null);
  const liveRef = useRef(liveView);
  liveRef.current = liveView;
  useEffect(() => {
    if (!src || !apiKey || !sandboxId || status !== "ready") return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const probe = async () => {
      if (stopped) return;
      try {
        const res = await fetch("/api/e2b/view", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ apiKey, sandboxId }),
        });
        const shot = await res.json().catch(() => null);
        if (!stopped && shot?.data) {
          const img = new Image();
          img.onload = () => {
            if (stopped) return;
            try {
              const c = document.createElement("canvas");
              c.width = 64; c.height = 36;
              const g = c.getContext("2d");
              if (!g) return;
              g.drawImage(img, 0, 0, 64, 36);
              const verdict = frameVerdict(g.getImageData(0, 0, 64, 36).data);
              const before = liveRef.current;
              const after = liveViewStep(before, { type: "probe", verdict, at: Date.now() });
              setLiveView(after);
              if (verdict === "picture") setFallbackShot(`data:${shot.mediaType};base64,${shot.data}`);
              if (after.state === "fallback" && before.state !== "fallback") {
                // wake the display and reconnect the stream once per fallback entry
                void fetch("/api/e2b/view", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ apiKey, sandboxId, action: "wake" }) }).catch(() => {});
                setFrameKey((k) => k + 1);
              }
            } catch { /* sampling failed: keep the current view */ }
          };
          img.src = `data:${shot.mediaType};base64,${shot.data}`;
        }
      } catch { /* probe failed: the stream may still be fine */ }
      if (!stopped) timer = setTimeout(probe, liveRef.current.state === "fallback" ? 3000 : 9000);
    };
    timer = setTimeout(probe, 1500);
    return () => { stopped = true; if (timer) clearTimeout(timer); };
  }, [src, apiKey, sandboxId, status]);

  const busy = status === "creating" || status === "loading";
  const ready = hasComputer && status === "ready" && Boolean(apiKey && sandboxId);

  // Split view ONLY at >=1280px, where sidebar (356px) + chat (>=460px) + panel
  // truly fit. Below that (every tablet incl. landscape, and phone) the panel is a
  // full-screen overlay layer with a clear "Chat" back button, so the chat column
  // underneath is never squeezed (Prince's tablet photo, 21 Dec: chat crushed to a
  // ~90px one-letter-per-line column). Widths are in vw, never % of an unsized
  // wrapper — that indefinite percentage was the root cause of the crush.
  const sideWidth = wide
    ? "clamp(460px, 54vw, calc(100vw - 816px))"
    : "clamp(420px, 42vw, calc(100vw - 816px))";
  const rootClass = fullscreen
    ? "fixed inset-x-0 top-0 z-[60] flex h-[var(--av-vvh,100dvh)] min-w-0 flex-col bg-panel pb-[env(safe-area-inset-bottom)]"
    : "flex min-w-0 shrink-0 flex-col border-l border-line bg-panel " +
      "max-xl:fixed max-xl:inset-x-0 max-xl:top-0 max-xl:z-[55] max-xl:h-[var(--av-vvh,100dvh)] max-xl:border-l-0 max-xl:pb-[env(safe-area-inset-bottom)] " +
      "xl:h-full xl:w-[var(--pc-w)] xl:min-w-[420px]";

  const consoleProps = { steps, request, running, onReply, onRunTask, onStop, onRedirect };

  return (
    <>
    <aside className={rootClass} style={{ "--pc-w": sideWidth } as React.CSSProperties}>
      <div className="flex min-w-0 items-center justify-between gap-2 overflow-hidden border-b border-line px-3 py-3 sm:px-4">
        <button onClick={onClose} className="flex shrink-0 items-center gap-0.5 rounded-full border border-line px-2.5 py-1.5 text-xs font-medium text-ink hover:bg-panel2 xl:hidden" aria-label="Back to chat">
          <ChevronLeft size={14} /> Chat
        </button>
        <div className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden text-sm font-medium text-ink">
          <Globe size={15} className="shrink-0" />
          <span className="min-w-0 truncate">{agentName ? `${agentName}'s computer` : "Computer"}</span>
          <span
            className={`h-1.5 w-1.5 shrink-0 rounded-full ${
              status === "ready" ? "bg-avatar-teal" : busy ? "bg-gold" : "bg-faint"
            }`}
          />
          {status === "paused" && <span className="hidden min-w-0 truncate text-[11px] text-muted sm:block" title="Logins, tabs and files are saved. A paused browser uses no credits.">Paused · saved · no credits used</span>}
          {status === "ready" && <span className="hidden min-w-0 truncate text-[11px] text-muted sm:block" title="Credits are used only while the browser is awake. It pauses itself when idle.">Awake · credits in use</span>}
          <span className="hidden min-w-0 truncate text-[11px] text-faint lg:block" title={machinePlan === "free" ? "Free plan machine. Upgrade to Pro for a bigger, faster machine (4 vCPU · 4 GB RAM)." : machineNotSetUp ? `Your plan includes a ${machineLabel(machinePlan)} machine, but that bigger browser template is not set up on the server yet, so this browser runs at the standard size for now.` : "Your plan's cloud machine size. A saved browser keeps the size it was created with."}>{machineNotSetUp ? "Standard size for now" : machineLabel(machinePlan)}{machinePlan === "free" ? " · Upgrade for bigger" : ""}</span>
          {clock && (
            <span className="ml-1 hidden shrink-0 text-[11px] tabular-nums text-faint md:block" title={Intl.DateTimeFormat().resolvedOptions().timeZone}>
              {clock.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}
            </span>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          {status === "ready" && (
            <>
              {/* Exactly one Take control in this panel: the button under the browser bar. */}
              <button onClick={onReload} title="Reload the view" className="rounded-md p-1.5 text-muted hover:bg-panel2 hover:text-ink">
                <RefreshCw size={14} />
              </button>
              {src && (
                <a href={src} target="_blank" rel="noreferrer" title="Open the browser in its own tab" className="hidden rounded-md p-1.5 text-muted hover:bg-panel2 hover:text-ink sm:block">
                  <ExternalLink size={14} />
                </a>
              )}
              <button
                onClick={onPause}
                disabled={pauseBlocked}
                title={terminalBusy ? "A terminal command is running — stop it or wait for it before putting the computer to sleep" : filesBusy ? "A file transfer is running — wait for it before putting the computer to sleep" : "Put the computer to sleep (logins, tabs and files are saved)"}
                className="rounded-md p-1.5 text-muted hover:bg-panel2 hover:text-ink disabled:opacity-40"
              >
                <Power size={14} />
              </button>
            </>
          )}
          {hasComputer && (
            <button onClick={onToggleFullscreen} title={fullscreen ? "Exit full screen (Esc)" : "Full screen"} className="rounded-md p-1.5 text-muted hover:bg-panel2 hover:text-ink">
              {fullscreen ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
            </button>
          )}
          {hasComputer && (
            <button
              onClick={onDelete}
              disabled={busy || running}
              title="Delete this computer for good"
              className="hidden rounded-md p-1.5 text-muted hover:bg-panel2 hover:text-red-400 disabled:opacity-40 sm:block"
            >
              <Trash2 size={14} />
            </button>
          )}
          <button onClick={onClose} title="Close panel" className="rounded-md p-1.5 text-muted hover:bg-panel2 hover:text-ink">
            <X size={16} />
          </button>
        </div>
      </div>

      {headerSlot}

      {speed && (
        <div className="av-stable-row flex flex-nowrap items-center gap-1.5 overflow-x-auto border-b border-line px-4 py-2 text-[11px] text-muted [scrollbar-width:none]">
          <span className="flex items-center gap-1.5 rounded-full bg-[#ff6b4a] px-2 py-0.5 font-semibold tracking-wide text-white">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-white" /> LIVE
          </span>
          <span className="text-ink">{running ? "Agent working" : status}</span>
          {typeof speed.step === "number" && <span className="rounded-full bg-panel2 px-2 py-0.5 tabular-nums">step {speed.step}</span>}
          {typeof speed.modelMs === "number" && <span className="rounded-full bg-panel2 px-2 py-0.5 tabular-nums" title="Time the model took for the last step">model {fmtMs(speed.modelMs)}</span>}
          {typeof speed.captureMs === "number" && <span className="rounded-full bg-panel2 px-2 py-0.5 tabular-nums" title="Time to capture the screen for the last step">capture {fmtMs(speed.captureMs)}</span>}
          {typeof speed.stepMs === "number" && <span className="rounded-full bg-panel2 px-2 py-0.5 tabular-nums" title="Whole last step, end to end">step time {fmtMs(speed.stepMs)}</span>}
          {speed.unchanged && <span className="rounded-full bg-panel2 px-2 py-0.5">screen unchanged</span>}
        </div>
      )}

      {/* the tab menu: Cloud browser, Changes, Side chat, Terminal, Files, New tab */}
      <div className="relative border-b border-line px-3 py-2">
        <button
          onClick={() => { setMenu((v) => !v); setAdding(false); }}
          className="flex items-center gap-2 rounded-lg bg-panel2 px-3 py-1.5 text-sm text-ink hover:opacity-90"
        >
          <ActiveIcon size={15} />
          {open.length ? TABS[active].label : "No tab open"}
          {running && active !== "chat" && <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#ff6b4a]" />}
          <ChevronDown size={14} className="text-muted" />
        </button>
        {menu && (
          <>
            <div className="fixed inset-0 z-30" onClick={() => { setMenu(false); setAdding(false); }} />
            <div className="absolute left-3 top-full z-40 mt-1 w-64 rounded-xl border border-line bg-panel p-1.5 shadow-2xl">
              {open.map((k) => {
                const { Icon, label } = TABS[k];
                return (
                  <div key={k} className={`flex items-center rounded-lg ${active === k ? "bg-panel2" : "hover:bg-panel2/60"}`}>
                    <button onClick={() => { setActive(k); setMenu(false); }} className="flex flex-1 items-center gap-2.5 px-2.5 py-2 text-left text-sm text-ink">
                      <Icon size={15} className="shrink-0 text-muted" /> {label}
                      {k === "chat" && running && <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#ff6b4a]" />}
                    </button>
                    <button onClick={() => closeTab(k)} title="Close tab" className="mr-1 rounded p-1.5 text-muted hover:text-ink"><X size={14} /></button>
                  </div>
                );
              })}
              <div className="my-1 border-t border-line" />
              <button onClick={() => setAdding((v) => !v)} className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm text-ink hover:bg-panel2/60">
                <Plus size={15} className="shrink-0 text-muted" /> New tab
              </button>
              {adding && (
                <div className="pb-1 pl-3">
                  {ORDER.filter((k) => !open.includes(k) && !ADVANCED.includes(k)).map((k) => {
                    const { Icon, label } = TABS[k];
                    return (
                      <button key={k} onClick={() => openTab(k)} className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm text-ink hover:bg-panel2/60">
                        <Icon size={15} className="shrink-0 text-muted" /> {label}
                      </button>
                    );
                  })}
                  {ADVANCED.some((k) => !open.includes(k)) && <p className="px-2.5 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-wide text-faint">Advanced</p>}
                  {ADVANCED.filter((k) => !open.includes(k)).map((k) => {
                    const { Icon, label } = TABS[k];
                    return (
                      <button key={k} onClick={() => openTab(k)} className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm text-ink hover:bg-panel2/60">
                        <Icon size={15} className="shrink-0 text-muted" /> {label}
                      </button>
                    );
                  })}
                  {ORDER.every((k) => open.includes(k)) && <p className="px-2.5 py-2 text-xs text-muted">All tabs are open.</p>}
                </div>
              )}
            </div>
          </>
        )}
      </div>

      <div className="relative flex min-h-0 flex-1 flex-col">
        {open.length === 0 && (
          <div className="flex h-full flex-col items-center justify-center gap-3 px-8 text-center">
            <p className="text-sm text-ink">No tab open</p>
            <button onClick={() => openTab("browser")} className="rounded-full bg-white px-4 py-2 text-sm font-medium text-bg hover:opacity-90">Open Cloud browser</button>
          </div>
        )}

        {/* ---------- Cloud browser (always kept alive, so the live view never reconnects when you switch tabs) ---------- */}
        <div className={show("browser") ? "flex min-h-0 flex-1 flex-col" : "hidden"}>
          <div className="relative min-h-0 flex-1 bg-bg">
            {busy && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 px-8 text-center text-xs text-muted">
                <Loader2 size={20} className="animate-spin" />
                {status === "creating" ? "Opening your computer…" : "Waking the computer…"}
              </div>
            )}

            {!busy && !hasComputer && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-8 text-center">
                <Globe size={26} className="text-faint" />
                <p className="text-sm text-ink">Open your computer</p>
                <p className="max-w-xs text-xs leading-relaxed text-muted">
                  Its own Cloud browser, terminal and files. Watch the agent work live, and use it yourself like any normal browser: sign in, open tabs, take over any time.
                </p>
                <button onClick={onStart} className="rounded-full bg-white px-4 py-2 text-sm font-medium text-bg hover:opacity-90">
                  Open computer
                </button>
                {status === "error" && error && <p className="max-w-sm break-words text-xs leading-relaxed text-muted">{pcCalmStatus(error).text || friendlyErrorText(error)}</p>}
              </div>
            )}

            {!busy && hasComputer && status === "paused" && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-8 text-center">
                <Power size={26} className="text-faint" />
                <p className="text-sm text-ink">The computer is asleep</p>
                <p className="max-w-xs text-xs leading-relaxed text-muted">
                  Your tabs, logins and files are saved. Wake it up and it continues exactly where it stopped.
                </p>
                <button onClick={onReload} className="flex items-center gap-1.5 rounded-full bg-white px-4 py-2 text-sm font-medium text-bg hover:opacity-90">
                  <Play size={14} /> Wake up
                </button>
              </div>
            )}

            {!busy && hasComputer && status === "error" && (() => {
              // Off / asleep / closed is a calm state with a Wake button, never an error.
              const calm = pcCalmStatus(error ?? "");
              return (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-8 text-center">
                  <Power size={26} className="text-faint" />
                  <p className="text-sm text-ink">{calm.state === "closed" ? "That computer has closed" : calm.state === "asleep" ? "The computer is asleep" : "The computer needs a moment"}</p>
                  <p className="max-w-sm break-words text-xs leading-relaxed text-muted">{calm.text || friendlyErrorText(error ?? "", "Please try again in a moment — your tabs, logins and files are saved.")}</p>
                  <button onClick={onReload} className="flex items-center gap-1.5 rounded-full bg-white px-4 py-2 text-sm font-medium text-bg hover:opacity-90">
                    <Play size={14} /> {calm.action ?? "Try again"}
                  </button>
                </div>
              );
            })()}

            {status === "ready" && !src && !localView && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-panel2 px-8 text-center">
                <Loader2 size={20} className="animate-spin text-muted" />
                <p className="text-sm text-ink">Connecting to the live browser…</p>
                <p className="max-w-xs text-xs leading-relaxed text-muted">Your task keeps running in the background even if this view is slow.</p>
                <button onClick={onReload} className="rounded-full border border-line px-4 py-2 text-sm text-ink hover:bg-panel">Retry</button>
              </div>
            )}

            {status === "ready" && localView && viewKey && (
              <LocalScreen key={screenUrl} apiKey={viewKey} url={screenUrl as string} control={takeControl} />
            )}

            {status === "ready" && src && (
              <div className="absolute inset-0 flex flex-col p-2 sm:p-3">
                {apiKey && sandboxId && (
                  <BrowserBar
                    key={sandboxId}
                    apiKey={apiKey}
                    sandboxId={sandboxId}
                    agentName={agentName}
                    cleanView={cleanView}
                    onCleanView={setCleanView}
                    onScreen={onScreen}
                  />
                )}
                <div className="av-stable-row mt-2 flex min-w-0 shrink-0 items-center justify-between gap-2">
                  {running && !takeControl ? (
                    <span className="flex min-w-0 max-w-[62%] items-center gap-2 overflow-hidden rounded-full bg-[#ff6b4a] py-1 pl-1 pr-3 text-[11px] font-medium text-white shadow">
                      {agentColor && <BotAvatar color={avatarFor(getActiveChat(), agentColor)} size={22} working animate />}
                      <span className="truncate">{agentName ? `${agentName} is working` : "Working"}</span>
                    </span>
                  ) : (
                    <span className="truncate text-[11px] text-muted">{takeControl ? "You have control" : "Watch only"}</span>
                  )}
                  <button
                    onClick={() => setTakeControl((v) => !v)}
                    className={`shrink-0 rounded-full px-3 py-1 text-[11px] font-medium ${takeControl ? "bg-[#ff6b4a] text-white hover:opacity-90" : "bg-ink text-bg hover:opacity-90"}`}
                  >
                    {takeControl ? "Return control" : "Take control"}
                  </button>
                </div>
                <div
                  ref={setBoxEl}
                  className={`relative mt-2 flex min-h-0 w-full flex-1 items-center justify-center overflow-hidden rounded-2xl border-[3px] bg-white shadow-lg ${
                    running ? "border-[#ff6b4a]" : takeControl ? "border-avatar-teal" : "border-line"
                  }`}
                >
                  {crop && fill.width > 0 ? (
                    <div className="av-browser-frame relative shrink-0 overflow-hidden bg-white" style={{ width: fill.width, height: fill.height }}>
                      <iframe
                        key={src + frameKey}
                        src={src}
                        title="Browser"
                        allow="clipboard-read; clipboard-write"
                        onLoad={() => setFrameLoaded(true)}
                        className="absolute left-0 border-0"
                        style={{ top: -CHROME_BARS * scale, width: fill.width, height: Math.ceil(screen.h * scale) }}
                      />
                    </div>
                  ) : (
                    <iframe key={src + frameKey} src={src} title="Browser" allow="clipboard-read; clipboard-write" onLoad={() => setFrameLoaded(true)} className="av-browser-frame h-full w-full border-0 bg-white" />
                  )}
                  {liveView.state === "fallback" && fallbackShot && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={fallbackShot} alt="Live browser (screenshot view)" className="absolute inset-0 h-full w-full object-cover" />
                  )}
                  {liveView.state === "fallback" && (
                    <div className="absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full bg-black/70 px-3 py-1 text-[11px] text-white">Reconnecting the live view…</div>
                  )}
                  {liveView.state === "unavailable" && (
                    <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-panel2 px-8 text-center">
                      <p className="text-sm text-ink">The live view is not available right now</p>
                      <p className="max-w-xs text-xs leading-relaxed text-muted">Your task keeps running in the background. Wake the computer or retry the view.</p>
                      <button onClick={() => { setLiveView(liveViewStep(liveView, { type: "retry", at: Date.now() })); setFrameKey((k) => k + 1); onReload(); }} className="rounded-full border border-line px-4 py-2 text-sm text-ink hover:bg-panel">Retry the view</button>
                    </div>
                  )}
                  {!frameLoaded && liveView.state !== "fallback" && liveView.state !== "unavailable" && (
                    <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-panel2 px-8 text-center">
                      <Loader2 size={20} className="animate-spin text-muted" />
                      <p className="text-sm text-ink">{frameSlow ? "The live view is taking a while" : "Loading the live browser…"}</p>
                      <p className="max-w-xs text-xs leading-relaxed text-muted">
                        {running ? "Your task is still running in the background — you can close the app and it keeps going." : "One moment…"}
                      </p>
                      {frameSlow && (
                        <button onClick={() => { setFrameKey((k) => k + 1); onReload(); }} className="rounded-full border border-line px-4 py-2 text-sm text-ink hover:bg-panel">
                          Retry the view
                        </button>
                      )}
                    </div>
                  )}
                </div>
                {/* No Files/Type buttons under the browser (Prince, 23 Dec):
                    files live in the Files tab, typing via Take control. */}
              </div>
            )}
          </div>
          {hasComputer && status === "ready" && request && request.kind !== "login" && (
            <div className="border-t border-line py-2">
              <RequestCard key={JSON.stringify(request)} request={request} onReply={onReply} />
            </div>
          )}
          {hasComputer && status === "ready" && request?.kind === "login" && (
            <div className="flex items-center justify-between gap-3 border-t border-line px-4 py-3">
              <p className="text-sm text-ink">The secure login card is in your chat.</p>
              <button onClick={onClose} className="shrink-0 rounded-full bg-white px-4 py-2 text-sm font-semibold text-bg hover:opacity-90">Open chat</button>
            </div>
          )}
        </div>

        {/* ---------- Side chat: the agent's work log and a box to give it a task ---------- */}
        {visited.has("chat") && (
          <div className={show("chat") ? "min-h-0 flex-1" : "hidden"}>
            {hasComputer && status === "ready" ? <TaskConsole {...consoleProps} /> : <NotReady busy={busy} onStart={onStart} what="The side chat" />}
          </div>
        )}

        {/* ---------- Terminal: the person and the agent can run commands; not connected to the browser ---------- */}
        {visited.has("terminal") && (
          <div className={show("terminal") ? "min-h-0 flex-1" : "hidden"}>
            <TerminalSwitch key={chatId} chatId={chatId} apiKey={ready ? apiKey : undefined} sandboxId={ready ? sandboxId : undefined} onBusyChange={setTerminalBusy} />
          </div>
        )}

        {/* ---------- Files ---------- */}
        {visited.has("files") && (
          <div className={show("files") ? "min-h-0 flex-1" : "hidden"}>
            {ready ? <FilesTab key={sandboxId} apiKey={apiKey as string} sandboxId={sandboxId as string} onBusyChange={setFilesBusy} /> : <NotReady busy={busy} onStart={onStart} what="Files" />}
          </div>
        )}

        {/* ---------- Changes ---------- */}
        {visited.has("changes") && (
          <div className={show("changes") ? "min-h-0 flex-1" : "hidden"}>
            {ready ? <ChangesTab key={sandboxId} apiKey={apiKey as string} sandboxId={sandboxId as string} /> : <NotReady busy={busy} onStart={onStart} what="Changes" />}
          </div>
        )}
      </div>
    </aside>
    </>
  );
}
