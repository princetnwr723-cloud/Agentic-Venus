"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, ArrowDown, Check, CheckCircle2, Copy, CornerUpLeft, MoreHorizontal, Pencil, Plus, Repeat, Reply, RotateCcw, Share, TextSelect, ThumbsDown, ThumbsUp, Wrench, XCircle } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type { ChatMessage } from "@/lib/chats";
import Markdown from "@/components/Markdown";
import { splitSuggestions } from "@/lib/suggest";
import { redactSecretsInText } from "@/lib/form-field-core";
import { extractToolCalls } from "@/lib/tools/prompt";
import { splitAttachmentBlock, type AttachKind } from "@/lib/attachments";
import { previewFor } from "@/lib/attach-client";
import { parseWork } from "@/lib/chat-files";
import AttachCard from "@/components/dashboard/AttachCard";
import FileCard from "@/components/dashboard/FileCard";
import { ReplayCard } from "@/components/dashboard/WorkCards";
import { fountFeedback, getFountStatus, subscribeFount } from "@/lib/fount/client";
import { useSyncExternalStore } from "react";
import { anchoredHoldMenu, isHorizontalDrag, longPressCancelled, LONG_PRESS_MS, menuActions, MORE_REACTIONS, REACTIONS, replyPreview, swipeOffset, swipeTriggersReply, toggleReaction, type AnchorRect, type MenuActionId } from "@/lib/message-gestures";
import { haptic } from "@/lib/haptics";
import VRunCard from "@/components/rich/VRunCard";
import VFeedCard from "@/components/rich/VFeedCard";
import VShopCard, { VShopSkeleton } from "@/components/rich/VShopCard";
import { hasShop, splitShop, type ShopPiece } from "@/lib/shop";
import VHandoffCard from "@/components/rich/VHandoffCard";
import { hasHandoff, splitHandoff, type HandoffPiece } from "@/lib/handoff-core";
import { hasRich, splitRich, type Seg } from "@/lib/rich-feed";
import ConnectCard, { extractConnectCards } from "@/components/dashboard/ConnectCard";
import { fallbackReply } from "@/lib/reply-guard-core";
import PayCards from "@/components/dashboard/PayCard";
import { FixItButton } from "@/components/autorepair/AutoRepair";
import BotAvatar from "@/components/BotAvatar";
import { avatarFor, useAvatarStore } from "@/lib/avatar-activity";
import type { AvatarColor } from "@/lib/bots";

// runs before the screen is painted (so a chat never flashes at its top), and falls back to useEffect where there is no screen
const useIsoLayoutEffect = typeof window !== "undefined" ? useLayoutEffect : useEffect;

type MenuState = { index: number; at: number; rect: AnchorRect } | null;

/**
 * One message, Muse style: no button row under it.
 * Swipe right to reply, hold (or right-click) for the copy / select / reply menu.
 * Vertical scrolling and text selection stay untouched: horizontal intent must be clear first.
 */
function MessageShell({ label, onReplySwipe, onOpenMenu, reaction, mine, children }: {
  label: string;
  onReplySwipe?: () => void;
  onOpenMenu: (rect: AnchorRect) => void;
  reaction?: string;
  mine?: boolean;
  children: React.ReactNode;
}) {
  const [dx, setDx] = useState(0);
  const [pressing, setPressing] = useState(false);
  const drag = useRef<{ x: number; y: number; id: number; horizontal: boolean; timer: number } | null>(null);
  const suppressClick = useRef(false);
  const shellRef = useRef<HTMLDivElement>(null);
  // anchor = the bubble itself, so the menu opens right next to this message, in place
  const openMenu = () => {
    const host = shellRef.current;
    const bubble = host?.querySelector(".vw-me, .vw-bot") ?? host;
    const r = bubble?.getBoundingClientRect();
    onOpenMenu(r ? { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height }
                 : { top: 120, bottom: 180, left: 16, right: 320, width: 304, height: 60 });
  };

  const clearTimer = () => { if (drag.current) window.clearTimeout(drag.current.timer); };
  useEffect(() => () => { if (drag.current) window.clearTimeout(drag.current.timer); }, []);
  const interactive = (e: React.PointerEvent) => Boolean((e.target as HTMLElement).closest("a,button,input,textarea,select,[data-no-gesture]"));

  return (
    <div className="group/msg relative w-full" style={{ touchAction: "pan-y" }}>
      {/* reply icon revealed behind the bubble while swiping */}
      <div aria-hidden="true" className="pointer-events-none absolute left-1 top-1/2 -translate-y-1/2 transition-opacity" style={{ opacity: dx > 14 ? Math.min(1, dx / 56) : 0 }}>
        <span className="flex h-9 w-9 items-center justify-center rounded-full bg-goldSoft text-gold"><Reply size={17} /></span>
      </div>
      <div
        ref={shellRef}
        role="article"
        aria-label={label}
        tabIndex={0}
        className="vw-msg-shell relative outline-none focus-visible:ring-1 focus-visible:ring-gold/60 rounded-[22px]"
        style={{ transform: `${dx ? `translateX(${dx}px) ` : ""}${pressing && !dx ? "scale(0.98)" : ""}`.trim() || undefined, transition: drag.current?.horizontal ? "none" : "transform 180ms ease" }}
        onPointerDown={(e) => {
          if (drag.current) return; // a second finger must not hijack the first one's gesture
          if (interactive(e) || (e.pointerType === "mouse" && e.button !== 0)) return;
          if (window.getSelection()?.toString()) return; // selecting text: leave it alone
          setPressing(true);
          const timer = window.setTimeout(() => {
            if (drag.current && !drag.current.horizontal) {
              suppressClick.current = true;
              haptic("hold");
              openMenu();
            }
          }, LONG_PRESS_MS);
          drag.current = { x: e.clientX, y: e.clientY, id: e.pointerId, horizontal: false, timer };
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d || e.pointerId !== d.id) return;
          const mx = e.clientX - d.x, my = e.clientY - d.y;
          if (!d.horizontal) {
            if (longPressCancelled(mx, my)) { clearTimer(); setPressing(false); }
            if (onReplySwipe && isHorizontalDrag(mx, my)) {
              d.horizontal = true;
              suppressClick.current = true;
              try { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); } catch { /* capture is best-effort */ }
            } else return;
          }
          setDx(swipeOffset(mx));
        }}
        onPointerUp={(e) => {
          const d = drag.current;
          if (!d || e.pointerId !== d.id) return;
          clearTimer();
          if (d?.horizontal && swipeTriggersReply(e.clientX - d.x)) {
            haptic("swipe");
            onReplySwipe?.();
          }
          drag.current = null;
          setDx(0);
          setPressing(false);
        }}
        onPointerCancel={(e) => { if (drag.current && e.pointerId !== drag.current.id) return; clearTimer(); drag.current = null; setDx(0); setPressing(false); }}
        onPointerLeave={(e) => {
          // mouse released outside the bubble: the press is over, do not let the hold timer fire later
          if (e.pointerType === "mouse" && drag.current && !drag.current.horizontal) { clearTimer(); drag.current = null; setPressing(false); }
        }}
        onContextMenu={(e) => { if (!interactive(e as unknown as React.PointerEvent)) { e.preventDefault(); openMenu(); } }}
        onClickCapture={(e) => { if (suppressClick.current) { suppressClick.current = false; e.preventDefault(); e.stopPropagation(); } }}
        onKeyDown={(e) => {
          if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) { e.preventDefault(); openMenu(); }
        }}
      >
        {children}
        {reaction && (
          <span aria-label={`Your reaction: ${reaction}`} className={`pointer-events-none absolute -bottom-3 ${mine ? "right-2" : "left-2"} z-10 flex h-7 min-w-7 items-center justify-center rounded-full border border-line bg-panel2 px-1.5 text-[15px] shadow-panel`}>{reaction}</span>
        )}
      </div>
      {/* desktop-only subtle affordance: one small dots button on hover, never a row */}
      <button
        type="button"
        aria-label="Message options"
        title="Message options"
        onClick={openMenu}
        className="vw-msg-dots absolute -top-2 right-1 h-7 w-7 items-center justify-center rounded-full border border-line bg-panel2 text-muted opacity-0 shadow-panel transition-opacity hover:text-ink focus-visible:opacity-100 group-hover/msg:opacity-100"
      >
        <MoreHorizontal size={15} />
      </button>
    </div>
  );
}

/** What to show for one message: the text without any tool-call markers, the next-step chips, and whether it is just noise. */
async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(text); return true; }
  } catch { /* fall through to the old way */ }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  } catch { return false; }
}

function viewOf(m: ChatMessage) {
  if (m.role !== "assistant") return { body: redactSecretsInText(m.content), next: [] as string[], empty: false, toolName: "" };
  const split = splitSuggestions(m.content);
  // Legacy internal noise never renders: "🧠 Learned: …" notes, and the old alarming "⚠️ Verifier (fail): …" banner.
  const cleaned = split.body.replace(/^\s*⚠️\s*\*\*Verifier \((?:fail|partial)\):\*\*[^\n]*\n+/, "");
  const noRawJson = cleaned.replace(/```(?:json)?\s*\n?\s*\{\s*"tool_calls"[\s\S]*?```/gi, ""); // old messages: raw tool-call JSON never shows
  const body = redactSecretsInText(extractToolCalls(noRawJson).clean); // old messages: raw [[TOOL:...]] and any plain-text secret show clean/hidden
  const tool = /^🔧\s*Using\s+(.+?)…?$/.exec(body.trim());
  return { body, next: split.next, empty: /^[.\u2026\s]*$/.test(body), toolName: tool ? tool[1] : "" };
}

// A reply that starts with ✅ / ⚠️ / ❌ gets a clear status line on top instead of a loose emoji.
const STATUS: Array<{ re: RegExp; label: string; cls: string; Icon: LucideIcon }> = [
  { re: /^\s*(?:✅|✔️|☑️)\s*/u, label: "Done", cls: "border-avatar-teal/30 bg-avatar-teal/10 text-avatar-teal", Icon: CheckCircle2 },
  { re: /^\s*(?:⚠️|⚠)\s*/u, label: "Needs your attention", cls: "border-avatar-amber/30 bg-avatar-amber/10 text-avatar-amber", Icon: AlertTriangle },
  { re: /^\s*(?:❌|⛔|🚫)\s*/u, label: "Could not finish", cls: "border-red-400/30 bg-red-400/10 text-red-300", Icon: XCircle },
];

function statusOf(text: string): { text: string; s: (typeof STATUS)[number] | null } {
  for (const s of STATUS) {
    const m = s.re.exec(text);
    if (m && text.length > m[0].length + 2) return { text: text.slice(m[0].length), s };
  }
  return { text, s: null };
}

export default function ChatThread({
  chatId,
  messages,
  pending,
  busy,
  onSaveAsRoutine,
  onSuggest,
  onReply,
  onRetry,
  onEdit,
  replyingAt,
  onReact,
  agentName,
  agentColor,
}: {
  chatId?: string;
  messages: ChatMessage[];
  pending?: boolean;
  busy?: boolean;
  onSaveAsRoutine?: (text: string) => void;
  onSuggest?: (text: string) => void;
  onReply?: (preview: string, at: number) => void;
  onRetry?: (text: string) => void;
  /** puts the owner's earlier message back in the message box to change and send again */
  onEdit?: (text: string) => void;
  replyingAt?: number | null;
  /** save (or clear, with undefined) the emoji reaction on the message sent at `at` */
  onReact?: (at: number, reaction: string | undefined) => Promise<boolean> | boolean | void;
  agentName?: string;
  /** the agent's avatar, shown beside its replies */
  agentColor?: AvatarColor;
}) {
  useAvatarStore();
  const [copied, setCopied] = useState<number | null>(null);
  const [menu, setMenu] = useState<MenuState>(null);
  const [selectable, setSelectable] = useState<number | null>(null); // message index whose text selection is turned back on (menu > Select)
  const [moreEmoji, setMoreEmoji] = useState(false);
  // Render window: a long chat used to mount EVERY message (markdown parse,
  // cards, gestures) — the main iPad hang on open/scroll. Only the latest
  // 60 mount; "Show earlier" widens by 60. Indices stay global (menu,
  // reactions, retry all key off the real index).
  const [windowSize, setWindowSize] = useState(60);
  useEffect(() => { setWindowSize(60); }, [chatId]);
  const startIndex = Math.max(0, messages.length - windowSize);
  const [viewport, setViewport] = useState<{ w: number; h: number }>({ w: 390, h: 700 });
  useEffect(() => {
    if (!menu) return;
    const read = () => setViewport({ w: window.innerWidth, h: window.visualViewport?.height ?? window.innerHeight });
    read();
    window.addEventListener("resize", read);
    window.visualViewport?.addEventListener("resize", read);
    return () => { window.removeEventListener("resize", read); window.visualViewport?.removeEventListener("resize", read); };
  }, [menu]);
  const [localReactions, setLocalReactions] = useState<Record<number, string | undefined>>({});
  const reactionOf = (m: ChatMessage) => (m.at in localReactions ? localReactions[m.at] : m.reaction);
  useEffect(() => {
    setLocalReactions((cur) => {
      const keys = Object.keys(cur);
      if (!keys.length) return cur;
      const next = { ...cur };
      let changed = false;
      for (const m of messages) if (m.at in next && next[m.at] === m.reaction) { delete next[m.at]; changed = true; }
      return changed ? next : cur;
    });
  }, [messages]);
  const fount = useSyncExternalStore(subscribeFount, getFountStatus, getFountStatus);
  useEffect(() => {
    if (!menu) return;
    setMoreEmoji(false);
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setMenu(null); };
    // aas-paas tap/scroll = band: scrolling the chat closes it (menu's own scroll does not)
    const onScroll = (e: Event) => { if (!(e.target as HTMLElement)?.closest?.('[role="menu"]')) setMenu(null); };
    window.addEventListener("keydown", onKey);
    window.addEventListener("scroll", onScroll, true);
    return () => { window.removeEventListener("keydown", onKey); window.removeEventListener("scroll", onScroll, true); };
  }, [menu]);
  const [showDown, setShowDown] = useState(false); // true = the reader scrolled up, so the "scroll to latest" button is shown

  // ---- the chat always opens at its LATEST message, and follows new ones while you are at the bottom
  const root = useRef<HTMLDivElement>(null);
  const stick = useRef(true); // true = the reader is at (or near) the bottom, so new content keeps the view at the bottom
  const seen = useRef(0);
  const smoothing = useRef(false); // true while the button's smooth scroll is running (so it is not mistaken for the reader scrolling up)

  const scroller = useCallback((): HTMLElement | null => {
    let el = root.current?.parentElement ?? null;
    while (el) {
      const oy = getComputedStyle(el).overflowY;
      if (oy === "auto" || oy === "scroll") return el;
      el = el.parentElement;
    }
    return null;
  }, []);
  const toBottom = useCallback(() => {
    const el = scroller();
    if (el) el.scrollTop = el.scrollHeight;
  }, [scroller]);

  // the round button: glide down to the latest message and follow new ones again
  const goLatest = useCallback(() => {
    const el = scroller();
    if (!el) return;
    stick.current = true;
    smoothing.current = true;
    setShowDown(false);
    el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
    window.setTimeout(() => { smoothing.current = false; if (stick.current) toBottom(); }, 600);
  }, [scroller, toBottom]);

  // another chat was opened: jump to the bottom at once, and once more while cards, images and long replies finish drawing
  useIsoLayoutEffect(() => {
    stick.current = true;
    seen.current = messages.length;
    toBottom();
    const timers = [60, 220, 600, 1300].map((ms) => window.setTimeout(() => { if (stick.current) toBottom(); }, ms));
    return () => timers.forEach((id) => window.clearTimeout(id));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chatId]);

  // remember whether the reader scrolled up (then new content must not pull them down) or is back at the bottom
  useEffect(() => {
    const el = scroller();
    if (!el) return;
    let ticking = false;
    const onScroll = () => {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(() => {
        ticking = false;
        const gap = el.scrollHeight - el.scrollTop - el.clientHeight;
        if (!smoothing.current) stick.current = gap < 140;
        setShowDown((cur) => { const next = smoothing.current ? false : gap > 240; return cur === next ? cur : next; });
      });
    };
    onScroll();
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => el.removeEventListener("scroll", onScroll);
  }, [chatId, scroller]);

  // the content grows after the first paint (markdown, cards, the live computer, the run bar): stay at the bottom while it does
  useEffect(() => {
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      if (stick.current) toBottom();
      else { const el = scroller(); if (el && !smoothing.current) setShowDown(el.scrollHeight - el.scrollTop - el.clientHeight > 240); }
    });
    if (root.current) ro.observe(root.current);
    const wrap = scroller()?.firstElementChild;
    if (wrap) ro.observe(wrap);
    return () => ro.disconnect();
  }, [chatId, scroller, toBottom]);

  // a new message (or a streaming reply): sending a message always brings you down to it
  useIsoLayoutEffect(() => {
    const n = messages.length;
    if (n > seen.current && messages[n - 1]?.role === "user") stick.current = true;
    seen.current = n;
    if (stick.current) toBottom();
  }, [messages, pending, busy, toBottom]);

  return (
    <div ref={root} className="space-y-5">
      {startIndex > 0 && (
        <div className="flex justify-center">
          <button type="button" onClick={() => setWindowSize((n) => n + 60)}
            className="press rounded-full border border-line bg-panel px-4 py-2 text-xs font-medium text-muted hover:text-ink">
            Show earlier messages ({startIndex} more)
          </button>
        </div>
      )}
      {messages.slice(startIndex).map((m, rel) => {
        const i = startIndex + rel;
        const isAssistant = m.role === "assistant";
        if (isAssistant && /^\s*🧠\s*Learned:/.test(m.content)) return null; // internal learning note, not for the user
        const { body, next, empty, toolName } = viewOf(m);
        const isLast = i === messages.length - 1;
        // an empty "…" bubble or an old "Using tool…" line is only a placeholder: once anything follows it, it is gone
        if (isAssistant && toolName && !(isLast && (busy || pending))) return null;
        if (isAssistant && empty && !isLast) return null; // old empty placeholder, superseded
        // last message is an empty reply and nothing is running: say so honestly, never silence
        const emptyFinal = isAssistant && empty && isLast && !busy && !pending;
        if (isAssistant && toolName) {
          return (
            <div key={i} data-msg={i} className="flex flex-col items-start">
              <div className="flex w-fit items-center gap-2 rounded-2xl border border-line bg-panel px-3.5 py-2 text-xs text-muted">
                <Wrench size={13} className="text-gold" aria-hidden="true" />
                <span>Using <span className="font-mono text-ink">{toolName}</span>…</span>
              </div>
            </div>
          );
        }
        // legacy team-system messages stay readable as plain notes (the team system is removed)
        const mark = isAssistant ? m.team : undefined;
        if (mark && (mark.kind === "task" || mark.kind === "handoff" || mark.kind === "wait")) {
          return <div key={i} data-msg={i} className="w-full"><p className="my-2 rounded-2xl border border-line bg-panel px-4 py-2.5 text-[13px] text-muted">{m.content}</p></div>;
        }
        // group chat: which member agent is speaking (buddy + name above the bubble)
        const from = isAssistant && m.from ? { name: m.from.name, color: m.from.color as AvatarColor, kind: m.kind } : null;
        const active = replyingAt != null && replyingAt === m.at;
        // Connect cards: proper ```composio blocks AND composio.connect({...}) written as text by
        // the model (also in old saved messages) become real cards; the raw code never shows.
        const extracted = isAssistant ? extractConnectCards(body, chatId ?? "") : { text: body, cards: [] };
        const cards = extracted.cards;
        const card = cards[0] ?? null;
        // Finished work and files: the text is cleaned and the files / video / replay / code preview become cards of their own.
        const work = isAssistant ? parseWork(extracted.text) : null;
        const st = work ? statusOf(work.text) : { text: "", s: null };
        const shownText = emptyFinal
          ? fallbackReply([...messages.slice(0, i)].reverse().find((x) => x.role === "user")?.content ?? "")
          : work ? st.text : extracted.text;
        const cardCount = work ? work.files.length + (work.replay ? 1 : 0) : 0;
        const showBubble = Boolean(shownText.trim()) || (cards.length === 0 && cardCount === 0);
        const fresh = Date.now() - (m.at ?? 0) < 10 * 60_000;
        const sameSpeaker = !from && i > 0 && messages[i - 1].role === "assistant" && !messages[i - 1].team && !messages[i - 1].from;
        // a reply with tool chips (vrun) or a findings list (vfeed): the prose stays in bubbles, the cards sit under it like in a team chat
        // shopping cards (vshop) sit under the prose the same way; a block still being written shows a skeleton
        const plainText = m.role === "user" ? (splitAttachmentBlock(m.content).text || m.content) : (work ? work.text : body);
        const actions = menuActions({
          role: m.role === "user" ? "user" : "assistant",
          canReply: Boolean(onReply),
          canRetry: Boolean(onRetry) && !busy,
          canEdit: Boolean(onEdit),
          canRoutine: Boolean(onSaveAsRoutine),
          canFeedback: Boolean(isLast && chatId && !empty && fount.episodeByChat[chatId] && !fount.feedbackByChat[chatId]),
        });
        const runAction = (a: MenuActionId) => {
          setMenu(null);
          if (a === "reply") onReply?.(replyPreview(plainText), m.at);
          else if (a === "copy") { void copyText(plainText).then((ok) => { if (ok) { setCopied(i); setTimeout(() => setCopied((v) => (v === i ? null : v)), 1400); } }); }
          else if (a === "select") {
            // bubbles suppress native selection so hold shows only our menu; Select turns it back on for this message
            setSelectable(i);
            requestAnimationFrame(() => {
              const host = root.current?.querySelector(`[data-msg="${i}"] .vw-msg-shell`);
              const sel = window.getSelection();
              if (host && sel) { const r = document.createRange(); r.selectNodeContents(host); sel.removeAllRanges(); sel.addRange(r); }
            });
          }
          else if (a === "share") {
            if (navigator.share) void navigator.share({ text: plainText }).catch(() => { /* sheet dismissed */ });
            else void copyText(plainText).then((ok) => { if (ok) { setCopied(i); setTimeout(() => setCopied((v) => (v === i ? null : v)), 1400); } });
          }
          else if (a === "edit") onEdit?.(plainText);
          else if (a === "routine") onSaveAsRoutine?.(m.content);
          else if (a === "good" && chatId) void fountFeedback(chatId, 1);
          else if (a === "bad" && chatId) void fountFeedback(chatId, -1);
          else if (a === "retry") {
            if (m.role === "user") onRetry?.(m.content);
            else for (let k = i - 1; k >= 0; k--) if (messages[k].role === "user") { onRetry?.(messages[k].content); break; }
          }
        };
        const baseSegs = isAssistant && (hasRich(shownText) || hasShop(shownText) || hasHandoff(shownText)) ? splitRich(shownText) : null;
        const segs: Array<Seg | ShopPiece | HandoffPiece> | null = baseSegs ? baseSegs.flatMap((sg): Array<Seg | ShopPiece | HandoffPiece> => (sg.kind === "text" ? splitShop(sg.text).flatMap((sp): Array<ShopPiece | HandoffPiece> => (sp.kind === "text" ? splitHandoff(sp.text) : [sp])) : [sg])) : null;
        return (
          <div key={i} data-msg={i} className={`flex flex-col ${m.role === "user" ? "items-end" : "items-start"} ${selectable === i ? "vw-selectable" : ""}`}>
            <MessageShell
              label={m.role === "user" ? "Your message. Swipe to reply, hold for options." : "Agent reply. Swipe to reply, hold for options."}
              onReplySwipe={onReply ? () => onReply(replyPreview(plainText), m.at) : undefined}
              onOpenMenu={(rect) => setMenu({ index: i, at: m.at, rect })}
              reaction={reactionOf(m)}
              mine={m.role === "user"}
            >
            {m.role === "user" ? (
              <div className="ml-auto flex w-fit max-w-[88%] flex-col items-end gap-1 sm:max-w-[76%]">
                {m.replyTo && (
                  <div className="flex max-w-full items-start gap-1.5 rounded-lg border-l-2 border-gold/70 bg-panel px-2.5 py-1.5 text-[11px] text-muted">
                    <CornerUpLeft size={12} className="mt-0.5 shrink-0 text-gold" />
                    <span className="line-clamp-2 break-words">{m.replyTo.preview}</span>
                  </div>
                )}
                {(() => {
                  const sent = splitAttachmentBlock(m.content);
                  return (
                    <>
                      {sent.files.length > 0 && (
                        <div className="flex flex-wrap justify-end gap-2">
                          {sent.files.map((f, k) => <AttachCard key={k} name={f.name} kind={f.kind as AttachKind} preview={f.id ? previewFor(f.id) : undefined} />)}
                        </div>
                      )}
                      {(sent.text.trim() || sent.files.length === 0) && <div className="vw-me whitespace-pre-wrap break-words rounded-[22px] bg-accent px-4 py-2.5 text-[15px] leading-relaxed text-white shadow-[0_6px_18px_rgba(91,76,245,0.28)]">{sent.text}</div>}
                    </>
                  );
                })()}
              </div>
            ) : (
              <div className="flex w-full max-w-full items-start gap-3">
                <div className="min-w-0 flex-1">
                {from && (
                  <div className="grp-speaker">
                    <BotAvatar color={from.color} size={26} animate="hover" />
                    <span>{from.name}</span>
                    {from.kind && from.kind !== "note" && <span className="grp-kind">{from.kind === "task" ? "task assigned" : from.kind === "handoff" ? "hand-off" : from.kind === "report" ? "final" : "result"}</span>}
                  </div>
                )}
                <div className="flex flex-wrap items-end gap-x-1.5 gap-y-0.5">
                {segs ? (
                  <div className="w-full min-w-0 space-y-2.5">
                    {segs.map((sg, k) => {
                      if (sg.kind === "vrun") return <div key={k}><VRunCard code={sg.code} fallback={null} /></div>;
                      if (sg.kind === "vfeed") return <VFeedCard key={k} code={sg.code} fallback={null} />;
                      if (sg.kind === "vshop") return <VShopCard key={k} code={sg.code} fallback={null} />;
                      if (sg.kind === "vhandoff") return <VHandoffCard key={k} code={sg.code} fallback={null} />;
                      if (sg.kind === "shoploading") return <VShopSkeleton key={k} />;
                      if (sg.kind === "loading") return <div key={k} className="vrun-skel h-24 w-72 max-w-full rounded-2xl" role="status" aria-label={sg.what} />;
                      return (
                        <div key={k} className="flex">
                          <div className={`w-fit min-w-0 max-w-[94%] rounded-[22px] text-[15px] leading-relaxed text-ink transition-colors sm:max-w-[88%] ${active ? "bg-gold/10 px-4 py-3 ring-1 ring-gold/50" : "vw-bot border border-line bg-panel px-4 py-3 shadow-panel"}`}>
                            {k === 0 && st.s && (
                              <div className={`mb-2.5 inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold ${st.s.cls}`}>
                                <st.s.Icon size={13} /> {st.s.label}
                              </div>
                            )}
                            <Markdown text={sg.text} />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : showBubble && (
                  <div className={`w-fit min-w-0 max-w-[94%] rounded-[22px] text-[15px] leading-relaxed text-ink transition-colors sm:max-w-[88%] ${active ? "bg-gold/10 px-4 py-3 ring-1 ring-gold/50" : "vw-bot border border-line bg-panel px-4 py-3 shadow-panel"}`}>
                    {st.s && (
                      <div className={`mb-2.5 inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold ${st.s.cls}`}>
                        <st.s.Icon size={13} /> {st.s.label}
                      </div>
                    )}
                    <Markdown text={shownText || "…"} />
                  </div>
                )}

                </div>

                {work && cardCount > 0 && (
                  <div className={`${showBubble ? "mt-2.5" : ""} space-y-2.5`}>
                    {work.replay && <ReplayCard path={work.replay.path} />}
                    {work.files.map((f) => <FileCard key={f.path} file={f} />)}
                  </div>
                )}
                {cards.length > 0 && (
                  <div className={`${showBubble || cardCount > 0 ? "mt-2.5" : ""} space-y-2.5`}>
                    {cards.map((c) => (
                      <div key={c.app} className="vw-bot w-fit max-w-[94%] rounded-[22px] border border-line bg-panel px-4 py-3 shadow-panel sm:max-w-[88%]">
                        <ConnectCard card={c} />
                      </div>
                    ))}
                  </div>
                )}

                {/* A reply that says it could not finish (or a warning) gets the self-repair button: the agent diagnoses and fixes it by itself */}
                {chatId && onRetry && st.s && st.s.label !== "Done" && i >= messages.length - 3 && (
                  <FixItButton
                    chatId={chatId}
                    text={shownText}
                    onResend={(followUp) => {
                      if (followUp) { onRetry(followUp); return; }
                      for (let k = i - 1; k >= 0; k--) if (messages[k].role === "user") { onRetry(messages[k].content); return; }
                    }}
                  />
                )}

                </div>
              </div>
            )}
            </MessageShell>
            {menu?.index === i && menu.at === m.at && (() => {
              const meta: Record<MenuActionId, { label: string; Icon: LucideIcon }> = {
                reply: { label: "Reply", Icon: Reply },
                copy: { label: "Copy", Icon: Copy },
                select: { label: "Select", Icon: TextSelect },
                share: { label: "Share", Icon: Share },
                edit: { label: "Edit and send again", Icon: Pencil },
                retry: { label: m.role === "user" ? "Try again" : "Ask again", Icon: RotateCcw },
                routine: { label: "Repeat this on a schedule", Icon: Repeat },
                good: { label: "This worked", Icon: ThumbsUp },
                bad: { label: "This did not work", Icon: ThumbsDown },
              };
              const primary = actions.filter((a) => ["reply", "copy", "select", "share"].includes(a));
              const extra = actions.filter((a) => !primary.includes(a));
              const pick = (emoji: string) => {
                const before = reactionOf(m);
                const next = toggleReaction(before, emoji);
                setLocalReactions((cur) => ({ ...cur, [m.at]: next }));
                void Promise.resolve(onReact?.(m.at, next)).then((ok) => {
                  if (ok === false) setLocalReactions((cur) => ({ ...cur, [m.at]: before }));
                }).catch(() => setLocalReactions((cur) => ({ ...cur, [m.at]: before })));
                haptic("reaction");
                setMenu(null);
              };
              const row = (a: MenuActionId) => {
                const { label, Icon } = meta[a];
                return (
                  <button key={a} type="button" role="menuitem" autoFocus={a === primary[0]} onClick={() => runAction(a)}
                    className="flex min-h-[52px] w-full items-center gap-4 rounded-2xl px-4 text-left text-[17px] font-medium text-ink transition-colors hover:bg-panel focus:bg-panel">
                    <Icon size={22} strokeWidth={1.8} /> {label}
                  </button>
                );
              };
              const layout = anchoredHoldMenu(viewport.w, viewport.h, menu.rect, m.role === "user", actions.length + (extra.length ? 1 : 0));
              const emojiBtn = (emoji: string) => (
                <button key={emoji} type="button" aria-label={`React with ${emoji}`} aria-pressed={reactionOf(m) === emoji} onClick={() => pick(emoji)}
                  style={{ width: layout.emojiBtn, height: layout.emojiBtn, fontSize: layout.emojiBtn - 15 }}
                  className={`vw-react-btn flex shrink-0 items-center justify-center rounded-full leading-none ${reactionOf(m) === emoji ? "bg-gold/25 ring-1 ring-gold" : ""}`}>{emoji}</button>
              );
              // In place, Muse style: message stays bright where it is, rest dims,
              // emoji pill directly above it, menu card directly below on its own side.
              // Portal to <body> so the chat scroller never clips it. Tap anywhere around = band.
              return createPortal(
              <div className="fixed inset-0 z-[90] bg-black/55" role="presentation" onClick={() => setMenu(null)}>
                <div className="vw-lift" onClick={(e) => e.stopPropagation()}>
                  {/* emoji pill, directly above the message */}
                  <div role="group" aria-label="React to this message"
                    style={{ left: layout.emojiLeft, top: layout.emojiTop, width: layout.emojiW, height: layout.emojiH }}
                    className="fixed flex items-center justify-between gap-0.5 rounded-full bg-panel2 px-2 shadow-panel">
                    {REACTIONS.map(emojiBtn)}
                    <button type="button" aria-label="More reactions" aria-expanded={moreEmoji} onClick={() => setMoreEmoji((v) => !v)}
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-panel text-muted transition-colors hover:text-ink"><Plus size={18} /></button>
                  </div>
                  {moreEmoji && (
                    <div role="group" aria-label="More reactions"
                      style={{ left: layout.emojiLeft, top: Math.max(layout.pad, layout.emojiTop - 140), width: layout.emojiW }}
                      className="fixed flex max-h-[132px] flex-wrap items-center gap-0.5 overflow-y-auto rounded-[26px] bg-panel2 px-2 py-2 shadow-panel">
                      {MORE_REACTIONS.map(emojiBtn)}
                    </div>
                  )}
                  {/* the message itself, bright, in its own place */}
                  <div style={{ left: layout.cloneLeft, top: layout.cloneTop, width: layout.cloneW, maxHeight: layout.cloneMaxH }}
                    className={`fixed overflow-y-auto rounded-[22px] px-4 py-3 text-[15px] leading-relaxed shadow-panel ${m.role === "user" ? "vw-me text-white" : "vw-bot text-ink"}`}>
                    <Markdown text={plainText} />
                  </div>
                  {/* menu card directly below the message, same side; scrolls instead of clipping */}
                  <div role="menu" aria-label="Message options"
                    style={{ left: layout.menuLeft, top: layout.menuTop, width: layout.menuW, maxHeight: layout.menuMaxH }}
                    className="fixed overflow-y-auto overscroll-contain rounded-[28px] bg-panel2 p-2 shadow-panel">
                    {primary.map(row)}
                    {extra.length > 0 && <div className="mx-3 my-1.5 border-t border-line" aria-hidden="true" />}
                    {extra.map(row)}
                  </div>
                </div>
              </div>
              , document.body);
            })()}
            {isAssistant && isLast && next.length > 0 && onSuggest && (
              <div className="mt-2 flex max-w-full flex-wrap gap-2">
                {next.map((n) => (
                  <button
                    key={n}
                    disabled={busy}
                    onClick={() => onSuggest(n)}
                    className="rounded-full border border-line bg-panel px-3 py-1.5 text-left text-xs text-ink transition-colors hover:border-gold hover:bg-panel2 disabled:opacity-40"
                  >
                    {n}
                  </button>
                ))}
              </div>
            )}
          </div>
        );
      })}

      {copied !== null && (
        <div role="status" className="pointer-events-none fixed bottom-24 left-1/2 z-50 flex -translate-x-1/2 items-center gap-1.5 rounded-full border border-line bg-panel2 px-3.5 py-2 text-xs font-medium text-ink shadow-panel">
          <Check size={13} className="text-avatar-teal" /> Copied
        </div>
      )}
      {pending && (
        <div className="flex justify-start">
          <div className="flex items-center gap-1.5 px-1 py-3">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-faint" />
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-faint [animation-delay:150ms]" />
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-faint [animation-delay:300ms]" />
          </div>
        </div>
      )}


      {/* The browser is only shown in the browser panel, never in the chat. */}

      {/* The agent wants to pay: its message and the order card (product, card, total, Allow / Deny) right here in the chat */}
      {chatId && <PayCards chatId={chatId} agentName={agentName} />}

      {/* "scroll to latest" button: sticks to the bottom of the chat window while the reader is up in older messages */}
      <div className="pointer-events-none sticky bottom-2 z-10 !mt-0 h-0">
        <button
          type="button"
          onClick={goLatest}
          title="Scroll to latest"
          aria-label="Scroll to latest message"
          tabIndex={showDown ? 0 : -1}
          className={`pointer-events-auto absolute bottom-0 left-1/2 flex h-9 w-9 -translate-x-1/2 items-center justify-center rounded-full border border-line bg-panel2 text-ink shadow-panel transition-all duration-200 hover:border-gold hover:text-gold ${showDown ? "translate-y-0 opacity-100" : "pointer-events-none translate-y-2 opacity-0"}`}
        >
          <ArrowDown size={16} />
        </button>
      </div>
    </div>
  );
}
