"use client";

import { renderToStaticMarkup } from "react-dom/server";
import BotAvatar from "@/components/BotAvatar";
import { avatarFor } from "@/lib/avatar-activity";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import { signOut } from "firebase/auth";
import { FieldPath, deleteField, doc, getDoc, onSnapshot, updateDoc } from "firebase/firestore";
import { auth, db } from "@/lib/firebase";
import { useAuth } from "@/lib/auth-context";
import { useKeys, type SavedLogin } from "@/lib/keys-context";
import { announce, fetchAccess } from "@/lib/billing-client";
import { groupFullMessage, groupMaxFor } from "@/lib/plan-limits";
import { diveContextFromChat } from "@/lib/in-chat-dive-core";
import { readChatsCache, writeChatsCache, withTimeoutRetry } from "@/lib/chat-cache";
import { friendlyErrorText } from "@/lib/friendly-error";
import { lastActivity, listChats, createChat, appendChatMessages, deleteChatThread, reactToMessage, updateChatModel, updateChatArchived, updateChatPc, updateChatThreads, updateChatWorkspace, deleteChat, updateGroupChat, type Chat, type ChatMessage, type ThreadMeta } from "@/lib/chats";
import { MAIN, messagesOf, newThreadId, otherThreadsBrief, readSelectedThread, saveSelectedThread, threadsOf } from "@/lib/threads";
import { getActiveWorkspace, wsOf } from "@/lib/workspaces";
import { listCustomAgents, createCustomAgent, type CustomAgent } from "@/lib/agents";
import { listRoutinesForChat, createRoutine, setRoutineEnabled, deleteRoutine, recordManualRun, type Routine } from "@/lib/routines";
import { setModelPref } from "@/lib/model-pref";
import { getPowerPref, setPowerPref, powerModel, powerPrompt, type PowerLevel } from "@/lib/power";
import { PRESET_AGENTS, parseAvatar, type AvatarColor } from "@/lib/bots";
import { MAIN_CHAT_NAME, isMainChat } from "@/lib/main-chat";
import { PROVIDERS, type ProviderId } from "@/lib/providers";
import { addMemory, brainPrompt, forgetMemory, loadBrain, rankSkills, reflect, setRole, type Brain, type Verdict } from "@/lib/brain";
import { acquire } from "@/lib/computers";
import { pickModel, fallbackChain, type Role } from "@/lib/router";
import { beginTrace, addUsage, traceOf } from "@/lib/trace";
import { boundEvidence, needsVerification, userNoteFor, verifyResult } from "@/lib/critic";
import { strategize, preferLighter, strategyPrompt } from "@/lib/strategy";
import { understand, forcePc, type Understanding } from "@/lib/intent";
import { attachmentBlock, attachmentIdsIn, MAX_ATTACH_FILES, type Attachment } from "@/lib/attachments";
import { attachmentLinks, localAttachment, rememberPreview, revokePreview, uploadAttachment } from "@/lib/attach-client";
import { describeStep, listRecipes, markRecipe, matchRecipes, replayRecipe, saveRecipe, type RecipeStep } from "@/lib/recipes";
import { ensureNode, followPcJob, proofUrl, redirectPcJob, startPcJob, type HealCtx, type PcOutcome, type PcPending, type PcSpeed } from "@/lib/pc-agent";
import { SUGGEST_PROMPT, splitSuggestions, withNext } from "@/lib/suggest";
import { attachRunBlock, plainRich, type Call as RunCall } from "@/lib/rich-feed";
import { looksLikeSkillInstall } from "@/lib/skills-core";
import { extractDeclaredSecrets, redactSecretsInText } from "@/lib/form-field-core";
import { repoFileIntent } from "@/lib/repo-intent";
import { connectIntent, type ConnectIntent } from "@/lib/connect-intent";
import type { ToolSpec } from "@/lib/tools/types";
import { toolPrompt, extractToolCalls } from "@/lib/tools/prompt";
import { ARTIFACT_PROMPT } from "@/lib/artifact-prompt";
import {
  EMPTY_SESSION, IDLE_PAUSE_MS, RUN_CYCLE_MS, analyzePcMessage, defaultProviderAndModel,
  extractCommands, normSite, readJson, type Cmd, type PcSession,
} from "@/lib/dashboard/helpers";
import Sidebar from "@/components/dashboard/Sidebar";
import LoadingScreen from "../loading";
import ChatThread from "@/components/dashboard/ChatThread";
import ChatHeader from "@/components/dashboard/ChatHeader";
import { closeDrawer, openDrawer, useDrawer } from "@/lib/mobile-ui";
import { setWorkspaceView, useWorkspaceView } from "@/lib/workspace-view";
import dynamic from "next/dynamic";
// Side surfaces live INSIDE the workspace: the rail swaps the right side,
// the chat stays mounted underneath exactly as it was left.
const HomeView = dynamic(() => import("@/components/surfaces/views/HomeView"), { ssr: false });
const LibraryView = dynamic(() => import("@/components/surfaces/views/LibraryView"), { ssr: false });
const PlanningView = dynamic(() => import("@/components/surfaces/views/PlanningView"), { ssr: false });
const WorkflowsView = dynamic(() => import("@/components/surfaces/views/WorkflowsView"), { ssr: false });
const UsageView = dynamic(() => import("@/components/surfaces/views/UsageView"), { ssr: false });
const MarketplaceHub = dynamic(() => import("@/components/marketplace/MarketplaceHub"), { ssr: false });
import ChatComposer, { type Mentionable } from "@/components/dashboard/ChatComposer";
import NewChatScreen from "@/components/dashboard/NewChatScreen";
import RunBar from "@/components/dashboard/RunBar";
const IdentityPanel = dynamic(() => import("@/components/dashboard/IdentityPanel"), { ssr: false });
import ModelPicker from "@/components/dashboard/ModelPicker";
import { fountBegin } from "@/lib/fount/client";
import NewChatModal from "@/components/dashboard/NewChatModal";
import type { SettingsSection } from "@/components/dashboard/SettingsModal";
const SettingsModal = dynamic(() => import("@/components/dashboard/SettingsModal"), { ssr: false });
import { applyUiPrefs } from "@/lib/ui-prefs";
import { toast } from "@/lib/toast";
import ToastHost from "@/components/ui/ToastHost";
import { useReplyNotifications } from "@/lib/notify";
import { useShortcuts } from "@/lib/shortcuts";
import { getPref } from "@/lib/prefs";
const RoutinesPanel = dynamic(() => import("@/components/dashboard/RoutinesPanel"), { ssr: false });
import FirstKeyGate from "@/components/dashboard/FirstKeyGate";
import type { MemberStatus } from "@/components/dashboard/GroupSheet";
const GroupSheet = dynamic(() => import("@/components/dashboard/GroupSheet"), { ssr: false });
import { autoGroupName, cleanGroupSteps, cleanMemberIds, createBrowserGate, fallbackSteps, groupTranscript, isFailedResult, isGroupChat, isSimpleGroupMessage, needsBrowser, parseGroupMentions, planMerge, unknownMentions, GROUP_MAX, type GroupStep } from "@/lib/agent-group-core";
import GateBanner from "@/components/coworker/GateBanner";
const ConnectorsModal = dynamic(() => import("@/components/connectors/ConnectorsModal"), { ssr: false });
const ComposioHub = dynamic(() => import("@/components/connectors/ComposioHub"), { ssr: false });
import ViewErrorBoundary from "@/components/ViewErrorBoundary";
const ArtifactViewer = dynamic(() => import("@/components/artifacts/ArtifactViewer"), { ssr: false });
import { DOCK_EVENT, type DockDetail } from "@/lib/artifact-dock";
import type { AgentRequest, RequestReply } from "@/components/dashboard/PcPanel";
const PcPanel = dynamic(() => import("@/components/dashboard/PcPanel"), { ssr: false });
const RequestCard = dynamic(() => import("@/components/dashboard/PcPanel").then((m) => m.RequestCard), { ssr: false });
import { PENDING_TURN_KEY, parsePendingTurn, serializePendingTurn, resumeDecision, newStopGate, pressStop, acceptStepLine, type StopGate } from "@/lib/always-on-core";
import { cleanStepLine } from "@/lib/browser-stability-core";
import { loginCardTtl, loginSiteMatches, normalizeLoginFields } from "@/lib/login-card-core";
import AgentDock from "@/components/agent/AgentDock";
import { agentApi, startServerRun, type RunView } from "@/lib/agent/client";
import { meetingJoinRequest } from "@/lib/meeting-link";
import { MAX_CHAT_MESSAGE_CHARS, endWork, mergeServerMessages, pushWork, setWorkLabel, uniqueMessageTimes, type WorkEntry } from "@/lib/chat-run-core";
import { ensureReply, fallbackReply, isBlankReply } from "@/lib/reply-guard-core";
import { embedConnectCards } from "@/lib/connect-card-core";
import { signInPath } from "@/lib/app-home";
import CloudJobDock from "@/components/dashboard/CloudJobDock";
import { bridgeConfigured, enqueueJob, stopJob, CloudAgentUnavailable } from "@/lib/cloud-agent/client";
import { shouldUseCloudJob } from "@/lib/cloud-agent/job-core";

/** The same buddy as in the chat, as plain SVG markup, for the browser's new-tab page. */
function buddyForBrowser(chat: { id: string; agentName: string; agentColor: AvatarColor } | undefined) {
  if (!chat) return undefined;
  const value = avatarFor(chat.id, chat.agentColor);
  let svg = "";
  try { svg = renderToStaticMarkup(<BotAvatar color={value} size={168} />); } catch { /* the page falls back to a simple round buddy */ }
  return { name: chat.agentName, hex: parseAvatar(value).hex, svg };
}


const toRequest = (p: PcPending): AgentRequest =>
  p.kind === "login" ? { kind: "login", site: p.site ?? "", fields: normalizeLoginFields(p.fields), reason: p.reason || p.message, error: p.error, askedAt: p.at }
  : p.kind === "choice" ? { kind: "choice", question: p.question ?? "", options: p.options ?? [] }
  : p.kind === "handoff" ? { kind: "handoff", message: p.message ?? "" }
  : { kind: "text", question: p.question ?? "" };

// Chat mode can only do light things. Heavy work (computer) goes through "understand first".
const MEMORY_PROMPT = `

To save a durable fact about the user for THIS chat, end your reply with [[MEMORY:add|<fact>]]. To forget something: [[MEMORY:forget|<keyword>]]. To install a skill the user shared: [[SKILL:install|<link or text>]]. Use these only when really needed and never explain the syntax.
If a connected tool can answer or do the request, call the tool instead of guessing.`;

const INTENT_LABEL: Record<string, string> = {
  chat: "answering", set_role: "saving the role", pc: "computer work", remember: "remembering", forget: "forgetting", clarify: "asking a question",
};


/** What the model sees for a message: a user message that replies to an earlier agent reply carries that reply with it. */
const histText = (m: ChatMessage) => {
  const body = splitSuggestions(m.content).body;
  return m.role === "user" && m.replyTo ? `[In reply to this earlier message: "${m.replyTo.preview}"]\n${body}` : body;
};

type Work = WorkEntry;

export default function DashboardPage() {
  const { user, loading: authLoading } = useAuth();
  const { apiKeys, e2bKey, pcCredentials, savePcCredential, loading: keysLoading } = useKeys();
  const router = useRouter();
  const drawerOpen = useDrawer();
  const workspaceView = useWorkspaceView();
  useEffect(() => {
    const on = (e: Event) => { const id = (e as CustomEvent<string>).detail; if (id) setActiveId(id); };
    window.addEventListener("venus:open-chat", on);
    return () => window.removeEventListener("venus:open-chat", on);
  }, []);

  const [chats, setChats] = useState<Chat[]>([]);
  const [customAgents, setCustomAgents] = useState<CustomAgent[]>([]);
  const [chatsLoaded, setChatsLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadSlow, setLoadSlow] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);
  // loading longer than a few seconds: say so instead of leaving a silent spinner
  useEffect(() => {
    if (chatsLoaded) { setLoadSlow(false); return; }
    const id = setTimeout(() => setLoadSlow(true), 4000);
    return () => clearTimeout(id);
  }, [chatsLoaded, reloadTick]);
  const [activeId, setActiveId] = useState<string | null>(null);
  // the message box belongs to the open chat: a draft typed for one coworker must not be
  // carried into (and sent to) another when you switch chats mid-typing
  const [draft, setDraftState] = useState("");
  const draftsRef = useRef<Record<string, string>>({});
  const draftChatRef = useRef<string | null>(null);
  const setDraft = (v: string | ((d: string) => string)) => {
    setDraftState((cur) => {
      const next = typeof v === "function" ? (v as (d: string) => string)(cur) : v;
      if (draftChatRef.current) draftsRef.current[draftChatRef.current] = next;
      return next;
    });
  };
  const draftRef = useRef("");
  useEffect(() => { draftRef.current = draft; }, [draft]);
  useEffect(() => {
    if (draftChatRef.current === activeId) return;
    const first = draftChatRef.current === null && draftRef.current; // a prompt carried over from the landing page
    draftChatRef.current = activeId;
    if (activeId && first && !draftsRef.current[activeId]) draftsRef.current[activeId] = draftRef.current;
    setDraftState(activeId ? draftsRef.current[activeId] ?? "" : "");
  }, [activeId]);
  // sending/streaming are per chat: one coworker starting work must not block (or mark) another
  const [sendingByChat, setSendingByChat] = useState<Record<string, boolean>>({});
  const [streamingByChat, setStreamingByChat] = useState<Record<string, boolean>>({});
  const submitLockRef = useRef<Set<string>>(new Set()); // taken synchronously, before any await
  const submitQueueRef = useRef<Map<string, string[]>>(new Map()); // messages sent while a submit is in flight: queued, never dropped
  const setSendingFor = (chatId: string, v: boolean) => setSendingByChat((cur) => (Boolean(cur[chatId]) === v ? cur : { ...cur, [chatId]: v }));
  const setStreamingFor = (chatId: string, v: boolean) => setStreamingByChat((cur) => (Boolean(cur[chatId]) === v ? cur : { ...cur, [chatId]: v }));
  const [attach, setAttach] = useState<Attachment[]>([]);
  useEffect(() => { setAttach((cur) => { cur.forEach(revokePreview); return []; }); }, [activeId]);
  // a prompt typed on the landing page is waiting: put it in the message box once (never sent by itself)
  useEffect(() => {
    try { const t = sessionStorage.getItem("av:landing-prompt"); if (t) { sessionStorage.removeItem("av:landing-prompt"); setDraft((d) => d || t.slice(0, 2000)); } } catch { /* storage blocked */ }
  }, []);
  const [newChatOpen, setNewChatOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [connectorsOpen, setConnectorsOpen] = useState(false);
  const [identityOpen, setIdentityOpen] = useState(false);
  const [pcNote, setPcNote] = useState<{ chatId: string | null; text: string } | null>(null);
  const setPcMessage = (text: string | null, chatId?: string | null) =>
    setPcNote(text ? { chatId: chatId === undefined ? activeIdRef.current : chatId, text } : null);
  const [focusMode, setFocusMode] = useState(false);
  const [computerMode, setComputerMode] = useState(false);
  const [pcOpen, setPcOpen] = useState(false);
  // groups: members sheet open, per-member live status, which member's browser the panel shows
  const [groupSheetOpen, setGroupSheetOpen] = useState(false);
  const [groupStatus, setGroupStatus] = useState<Record<string, Record<string, MemberStatus>>>({});
  const [pcMemberId, setPcMemberId] = useState<string | null>(null);
  const [pcFullscreen, setPcFullscreen] = useState(false);
  const [artDock, setArtDock] = useState<(DockDetail & { k: number }) | null>(null);
  useEffect(() => {
    const on = (e: Event) => { const d = (e as CustomEvent<DockDetail>).detail; if (d) { setArtDock({ ...d, k: Date.now() }); setPcOpen(false); setPcFullscreen(false); } };
    window.addEventListener(DOCK_EVENT, on);
    return () => window.removeEventListener(DOCK_EVENT, on);
  }, []);
  useEffect(() => { setArtDock(null); }, [activeId]);
  const [sessions, setSessions] = useState<Record<string, PcSession>>({});
  const [work, setWork] = useState<Record<string, Work>>({});
  // a background (server) run of the open chat that the message box's square button can stop;
  // AgentDock registers it while such a run is live
  const [serverWorking, setServerWorking] = useState(false);
  const serverStopRef = useRef<(() => void) | null>(null);
  const handleServerWorking = useCallback((working: boolean, stop: (() => void) | null) => {
    serverStopRef.current = stop;
    setServerWorking(working);
  }, []);
  // a cloud job (bridge + E2B sandbox) in the open chat, same stop contract;
  // only live when NEXT_PUBLIC_BRIDGE_URL is configured, else never set
  const [cloudWorking, setCloudWorking] = useState(false);
  const cloudStopRef = useRef<(() => void) | null>(null);
  const handleCloudWorking = useCallback((working: boolean, stop: (() => void) | null) => {
    cloudStopRef.current = stop;
    setCloudWorking(working);
  }, []);
  const [cloudJobByChat, setCloudJobByChat] = useState<Record<string, string>>({});
  const cloudJobRef = useRef<Record<string, string>>({});
  const handleCloudTerminal = useCallback((jobId: string) => {
    for (const [cid, jid] of Object.entries(cloudJobRef.current)) {
      if (jid === jobId) delete cloudJobRef.current[cid];
    }
  }, []);
  // reopen: remember this chat's last cloud job so a bare "stop" still finds it
  useEffect(() => {
    if (!activeId || cloudJobRef.current[activeId]) return;
    try {
      const jid = localStorage.getItem(`venus.cloudJob.${activeId}`);
      if (jid) { cloudJobRef.current[activeId] = jid; setCloudJobByChat((cur) => ({ ...cur, [activeId]: jid })); }
    } catch { /* private mode */ }
  }, [activeId]);
  // conversations of one coworker: which one is open per coworker, and which one the running task belongs to
  const [threadSel, setThreadSel] = useState<Record<string, string>>({});
  const threadSelRef = useRef<Record<string, string>>({});
  const turnThread = useRef<Record<string, string>>({});
  const [, setBrainTick] = useState(0);
  // a queue, not one slot: a second approval must never overwrite (and hang) the first
  const [approvalQueue, setApprovalQueue] = useState<Array<{ id: number; chatId: string; chatName: string; summary: string; warn: string; resolve: (ok: boolean) => void }>>([]);
  const approvalSeq = useRef(0);
  // the agent reply the owner clicked the reply icon on (the next message is about THAT reply)
  const [replyTo, setReplyTo] = useState<{ at: number; preview: string } | null>(null);

  const sessionsRef = useRef<Record<string, PcSession>>({});
  const sandboxRef = useRef<Record<string, string | null>>({});
  const runningRef = useRef<Record<string, boolean>>({});
  // the current PC job per chat (for mid-task redirect), its last reported speed, and sandboxes already pre-warmed
  const pcJobRef = useRef<Record<string, { jobId: string; sandboxId: string }>>({});
  const warmedRef = useRef<Set<string>>(new Set());
  const [pcSpeed, setPcSpeed] = useState<Record<string, PcSpeed & { step?: number }>>({});
  const stopRef = useRef<Record<string, boolean>>({});
  const stopGateRef = useRef<Record<string, StopGate>>({}); // Stop halts the steps bar at once
  const resolverRef = useRef<Record<string, { resolve: (r: RequestReply) => void; timer: ReturnType<typeof setTimeout> } | null>>({});
  const lastTouchRef = useRef<Record<string, number>>({});
  const runStartRef = useRef<Record<string, number>>({});
  const beatRef = useRef<Record<string, number>>({});
  const busyChats = useRef<Set<string>>(new Set());
  const chatsRef = useRef<Chat[]>([]);
  const activeIdRef = useRef<string | null>(null);
  // Locks are scoped per chat so one conversation cannot block unrelated work in another.
  const groupBusyRef = useRef<Set<string>>(new Set());
  const groupStopRef = useRef<Record<string, boolean>>({});
  const groupGoalRef = useRef<Record<string, string>>({}); // running goal, for double-send dedupe
  const creatingGroupRef = useRef(false);
  const brains = useRef<Record<string, Brain>>({});
  const toolCache = useRef<Record<string, { sig: string; specs: ToolSpec[] }>>({});
  const pickedRef = useRef<Record<string, string>>({}); // "@UI_Agent" -> chat id (chosen in the @ menu)

  const [routines, setRoutines] = useState<Routine[]>([]);
  const [routinesOpen, setRoutinesOpen] = useState(false);
  const [settingsSection, setSettingsSection] = useState<SettingsSection | undefined>(undefined);
  const openSettings = (section: SettingsSection) => { setSettingsSection(section); setSettingsOpen(true); };
  const [routinePrefill, setRoutinePrefill] = useState<string | null>(null);
  const [runningRoutineId, setRunningRoutineId] = useState<string | null>(null);

  // ---- "Working…" bar: what the agent is doing right now + timer.
  // Several owners can work in one chat at once (chat turn, computer, group): they stack, the bar
  // shows the newest, and ending one never erases another that is still running.
  const workStacksRef = useRef<Record<string, Work[]>>({});
  const showWorkTop = (chatId: string) => {
    const stack = workStacksRef.current[chatId] ?? [];
    setWork((w) => {
      const top = stack[stack.length - 1];
      if (!top) { if (!w[chatId]) return w; const n = { ...w }; delete n[chatId]; return n; }
      return w[chatId] === top ? w : { ...w, [chatId]: top };
    });
  };
  const workStart = (chatId: string, label: string, owner: string) => {
    workStacksRef.current[chatId] = pushWork(workStacksRef.current[chatId] ?? [], { label, startedAt: Date.now(), steps: [label], owner });
    showWorkTop(chatId);
  };
  const workSet = (chatId: string, label: string, owner: string) => {
    const next = setWorkLabel(workStacksRef.current[chatId] ?? [], owner, label);
    if (next === workStacksRef.current[chatId]) return;
    workStacksRef.current[chatId] = next;
    showWorkTop(chatId);
  };
  const clearPendingTurn = (chatId: string) => {
    try {
      for (const store of [localStorage, sessionStorage]) {
        const p = parsePendingTurn(store.getItem(PENDING_TURN_KEY) ?? store.getItem("venus.pendingTurn"));
        if (!p || p.chatId === chatId) { store.removeItem(PENDING_TURN_KEY); store.removeItem("venus.pendingTurn"); }
      }
    } catch { /* ignore */ }
  };
  /** keepTurn: a pre-phase (reading mentions, connecting an app) ends, but the turn itself goes on. */
  const workEnd = (chatId: string, owner: string, opts?: { keepTurn?: boolean }) => {
    const { stack, empty } = endWork(workStacksRef.current[chatId] ?? [], owner);
    workStacksRef.current[chatId] = stack;
    showWorkTop(chatId);
    if (empty && !opts?.keepTurn) {
      delete turnThread.current[chatId];
      clearPendingTurn(chatId);
    }
  };

  useEffect(() => { chatsRef.current = chats; for (const c of chats) if (!(c.id in sandboxRef.current)) sandboxRef.current[c.id] = c.pcSandboxId ?? null; }, [chats]);
  useEffect(() => { activeIdRef.current = activeId; setReplyTo(null); }, [activeId]);
  useEffect(() => { applyUiPrefs(); }, []);

  // Things the SERVER changed appear live and are never overwritten: messages (agent updates, mission reports, call summaries,
  // the Connect card) and connections (the agent connected a service from the chat, or a sign-in finished in another tab).
  useEffect(() => {
    if (!user || !activeId) return;
    return onSnapshot(doc(db, "users", user.uid, "chats", activeId), (s) => {
      const d = s.data() as { messages?: ChatMessage[]; connectors?: Record<string, string> } | undefined;
      if (!d || s.metadata.hasPendingWrites) return;
      const cur = chatsRef.current.find((c) => c.id === activeId);
      if (!cur) return;
      // connections: take the server's list and forget the cached tool list, so the very next message already sees the new tools
      if (d.connectors && typeof d.connectors === "object") {
        const fromServer = Object.keys(d.connectors).sort().join("|");
        const here = Object.keys(cur.connectors ?? {}).sort().join("|");
        if (fromServer !== here) {
          chatsRef.current = chatsRef.current.map((c) => (c.id === activeId ? { ...c, connectors: d.connectors as Record<string, string> } : c));
          patchChat(activeId, { connectors: d.connectors });
          delete toolCache.current[activeId];
        }
      }
      // messages: add every server message this screen does not have yet, wherever the agent is in
      // its work. Matched by time + role + text, not time alone: two messages in the same
      // millisecond are different messages, and a reaction from another device is taken over.
      if (Array.isArray(d.messages)) {
        const live = turnThread.current[activeId];
        const tagged = live && live !== MAIN
          ? d.messages.map((m) => (m.thread || m.role === "user" ? m : { ...m, thread: live }))
          : d.messages;
        const merged = mergeServerMessages(cur.messages, tagged);
        if (merged.changed) {
          chatsRef.current = chatsRef.current.map((c) => (c.id === activeId ? { ...c, messages: merged.messages } : c));
          patchChat(activeId, { messages: merged.messages });
        }
      }
    }, () => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, activeId]);

  useEffect(() => { if (!authLoading && !user) router.replace(signInPath()); }, [authLoading, user, router]);

  // ---- every chat has its OWN memory + skills (nothing is shared between chats) ----
  const brainOf = (id: string): Brain => brains.current[id] ?? { memories: [], skills: [] };
  async function loadChatBrain(chatId: string) {
    if (!user) return;
    brains.current[chatId] = await loadBrain({ uid: user.uid, chatId }).catch(() => brainOf(chatId));
    setBrainTick((n) => n + 1);
  }
  const roleOf = (id: string) => brainOf(id).memories.find((m) => m.kind === "role")?.text ?? "";
  useEffect(() => { if (activeId && user) void loadChatBrain(activeId); /* eslint-disable-next-line */ }, [activeId, user]);

  const loadGenRef = useRef(0);
  useEffect(() => {
    if (!user) return;
    const gen = ++loadGenRef.current;
    const uid = user.uid;
    setLoadError(null);
    // Cached chats paint instantly; the live fetch replaces them. Loading can
    // never hang: each attempt times out and retries with backoff, and the
    // skeleton only shows when there is no cache at all.
    const cached = readChatsCache(uid);
    if (cached.length) {
      chatsRef.current = cached;
      setChats(cached); setChatsLoaded(true);
      const openCached = cached.filter((c) => !c.archived);
      if (openCached.length && !cached.some((c) => c.id === activeIdRef.current)) setActiveId((openCached.find((c) => isMainChat(c)) ?? openCached[0]).id);
    } else {
      setChatsLoaded(false);
    }
    withTimeoutRetry(() => Promise.all([listChats(uid), listCustomAgents(uid)]), { timeoutMs: 10000, attempts: 3, backoffMs: 900 })
      .then(([loadedChats, loadedAgents]) => {
        if (loadGenRef.current !== gen) return;
        writeChatsCache(uid, loadedChats);
        chatsRef.current = loadedChats;
        setChats(loadedChats); setCustomAgents(loadedAgents); setChatsLoaded(true); setLoadError(null);
        const open = loadedChats.filter((c) => !c.archived);
        if (open.length > 0 && !loadedChats.some((c) => c.id === activeIdRef.current)) {
          let want = "";
          try { want = new URLSearchParams(window.location.search).get("chat") || ""; } catch { /* ignore */ }
          setActiveId((loadedChats.find((c) => c.id === want) ?? open.find((c) => isMainChat(c)) ?? open[0]).id);
        }
        for (const c of loadedChats) if (c.pcSandboxId && c.pcPaused) patchSession(c.id, { status: "paused" });
        // A group run lives in this tab: if the tab was closed/reloaded mid-run, say so
        // in the group instead of leaving a half-finished silence.
        try {
          const rawMark = window.localStorage.getItem("venus.groupRun");
          if (rawMark) {
            window.localStorage.removeItem("venus.groupRun");
            const mark = JSON.parse(rawMark) as { groupId?: string; at?: number };
            const g = loadedChats.find((c) => c.id === mark.groupId && isGroupChat(c));
            if (g && mark.at && Date.now() - mark.at > 3000) {
              const lead = (g.groupMembers ?? []).map((id) => loadedChats.find((c) => c.id === id)).find(Boolean);
              if (lead) setTimeout(() => groupSay(g.id, lead, "⚠️ The previous group task was interrupted (the app tab was closed or reloaded while we were working). What finished is above — send the task again and we will continue from there.", "report"), 600);
            }
          }
        } catch { /* private mode */ }
      })
      .catch((err) => {
        if (loadGenRef.current !== gen) return;
        console.error("[dashboard] chat load failed", err);
        setChatsLoaded(true);
        // plain English only; cached chats (if any) stay on screen
        setLoadError(friendlyErrorText(err, "Your chats could not load just now. Check your connection and try again — nothing is lost."));
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, reloadTick]);

  const activeChat = useMemo(() => chats.find((c) => c.id === activeId) ?? null, [chats, activeId]);

  // Always-on resume: a turn interrupted by closing the app is persisted in
  // localStorage (sessionStorage died with the tab). On reopen it resumes on the
  // server with the SAME request id, so it is never lost and never doubled. Work
  // that already reached the server never stopped: its live progress shows instead.
  const resumedRef = useRef(false);
  useEffect(() => {
    if (!user || !chatsLoaded || resumedRef.current) return;
    resumedRef.current = true;
    try {
      const raw = localStorage.getItem(PENDING_TURN_KEY) ?? sessionStorage.getItem("venus.pendingTurn");
      const p = parsePendingTurn(raw);
      if (!p) { localStorage.removeItem(PENDING_TURN_KEY); sessionStorage.removeItem("venus.pendingTurn"); return; }
      const chat = chatsRef.current.find((c) => c.id === p.chatId);
      if (!chat) return;
      const last = chat.messages[chat.messages.length - 1];
      const decision = resumeDecision({
        pending: p,
        lastMessageRole: last?.role,
        lastMessageAt: last?.at,
        browserJobRunning: Boolean(runningRef.current[p.chatId]),
      });
      if (decision.action !== "resume_server") {
        if (decision.action !== "already_running") clearPendingTurn(p.chatId);
        return;
      }
      clearPendingTurn(p.chatId);
      void handOverToServer(chat, p.text, p.requestId).then((ok) => {
        if (ok) toast("Resumed your last task on the server — it kept working while you were away.");
      });
    } catch { /* ignore */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, chatsLoaded]);

  // No before-unload warning: tasks run on the server / cloud computer and keep
  // going when the app closes. Progress is persisted and shown again on return,
  // with a push when the work finishes or needs the owner.
  // the open conversation of the open coworker (a saved choice that no longer exists falls back to "main")
  const threadList = useMemo(() => (activeChat ? threadsOf(activeChat) : []), [activeChat]);
  const wantThread = activeChat ? threadSel[activeChat.id] ?? readSelectedThread(activeChat.id) : MAIN;
  const activeThread = threadList.some((t) => t.id === wantThread) ? wantThread : MAIN;
  const viewMessages = useMemo(() => (activeChat ? messagesOf(activeChat, activeThread) : []), [activeChat, activeThread]);
  useEffect(() => { if (activeId) threadSelRef.current[activeId] = activeThread; }, [activeId, activeThread]);
  // a coworker writes back while you are elsewhere: browser notification + sound (Settings → Notifications)
  useReplyNotifications(chats, activeId, setActiveId);
  // keyboard shortcuts (Settings → Keyboard shortcuts). Search, Inbox and "go to coworker N" live in the Sidebar.
  useShortcuts({
    newCoworker: () => setNewChatOpen(true),
    newThread: () => { if (activeChat && activeChat.messages.length > 0) startThread(); },
    settings: () => openSettings("general"),
    focus: () => setFocusMode((v) => !v),
  });
  // auto-archive: coworkers that were idle for the chosen number of days are tucked away once per visit
  const autoArchived = useRef(false);
  useEffect(() => {
    if (!chatsLoaded || autoArchived.current || !user) return;
    autoArchived.current = true;
    const days = getPref("archive.days");
    if (days <= 0) return;
    const cutoff = Date.now() - days * 86_400_000;
    const idle = chatsRef.current.filter((c) => !c.archived && !isMainChat(c) && c.id !== activeIdRef.current && lastActivity(c) < cutoff).slice(0, 30);
    if (idle.length === 0) return;
    void Promise.all(idle.map((c) => handleArchive(c.id, { quiet: true }))).then(() =>
      toast(`Archived ${idle.length} idle coworker${idle.length === 1 ? "" : "s"}.`, { action: { label: "Undo", run: () => idle.forEach((c) => void handleRestore(c.id)) } }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chatsLoaded]);
  // The @ menu exists only inside a group: its members + @everyone.
  // A single agent works alone — there is nobody to @ until the owner makes a group.
  const mentionables = useMemo<Mentionable[]>(() => {
    const active = chats.find((c) => c.id === activeId);
    if (!active || !isGroupChat(active)) return [];
    const members = (active.groupMembers ?? []).map((id) => chats.find((c) => c.id === id)).filter((c): c is Chat => Boolean(c));
    return [
      ...members.map((c) => ({
        id: c.id, name: c.agentName, color: c.agentColor,
        hint: PRESET_AGENTS.find((a) => a.name === c.agentName)?.role ?? "group member",
        preview: "Give the task to this agent",
      })),
      { id: "__everyone", name: "everyone", color: members[0]?.agentColor ?? active.agentColor, hint: "the whole group", preview: "Everyone works on it together" },
    ];
  }, [chats, activeId]);

  useEffect(() => {
    if (!user || !activeChat) { setRoutines([]); return; }
    listRoutinesForChat(user.uid, activeChat.id).then(setRoutines);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, activeChat?.id]);

  // Re-attach to a background job that was started earlier (app closed / reloaded),
  // and show live progress for running jobs in OTHER chats too: always-on work is
  // visible on return, not only in the chat it started in.
  useEffect(() => {
    if (!user || !chatsLoaded) return;
    let cancelled = false;
    void (async () => {
      for (const chat of chatsRef.current.slice(0, 30)) {
        if (cancelled || runningRef.current[chat.id]) continue;
        const s = await getDoc(doc(db, "users", user.uid, "pcJobs", chat.id)).catch(() => null);
        const d = s?.data() as { running?: boolean; task?: string; job?: { id: string; sandboxId: string }; progress?: { label?: string; state?: string } } | undefined;
        if (!d?.running || !d.job || runningRef.current[chat.id]) continue;
        if (chat.id === activeIdRef.current && e2bKey) {
          void runPcTask(chat, d.task ?? "Background task", false, { resume: { jobId: d.job.id, sandboxId: d.job.sandboxId } });
        } else if (!(workStacksRef.current[chat.id]?.length)) {
          workStart(chat.id, d.progress?.label || "Working — you can close the app, it keeps going", "pc");
        }
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, chatsLoaded, activeChat?.id, e2bKey]);

  const hasAnyKey = Object.values(apiKeys).some(Boolean);
  const patchChat = (id: string, patch: Partial<Chat>) => {
    chatsRef.current = chatsRef.current.map((c) => (c.id === id ? { ...c, ...patch } : c));
    setChats((prev) => prev.map((c) => (c.id === id ? { ...c, ...patch } : c)));
  };

  function appendMessages(chatId: string, rawMsgs: ChatMessage[]) {
    if (!user) return;
    // A password/OTP/key written in chat is hidden everywhere (••••) before it is stored or shown,
    // and a value the user declared is scrubbed from the agent's reply too. The private login
    // card (need_login / vault) is the only way a secret should travel.
    const known = rawMsgs.flatMap((m) => extractDeclaredSecrets(m.content));
    const msgs = rawMsgs.map((m) => ({ ...m, content: redactSecretsInText(m.content, known) }));
    const base = chatsRef.current.find((c) => c.id === chatId)?.messages ?? [];
    // a running task writes into the conversation it was started in, even if you switched to another one meanwhile
    const tid = turnThread.current[chatId] ?? threadSelRef.current[chatId];
    const inThread = tid && tid !== MAIN ? msgs.map((m) => (m.thread ? m : { ...m, thread: tid })) : msgs;
    // every message gets its own time: `at` is its identity for reactions, reply quotes and the
    // server merge, and Firestore arrayUnion would drop an exact duplicate of a same-ms message
    const tagged = uniqueMessageTimes(base, inThread);
    const next = [...base, ...tagged];
    chatsRef.current = chatsRef.current.map((c) => (c.id === chatId ? { ...c, messages: next } : c));
    patchChat(chatId, { messages: next });
    appendChatMessages(user.uid, chatId, tagged).catch(() => {});
  }
  /** the thread tag for a message that is only shown while it streams */
  const tagOf = (chatId: string): { thread?: string } => {
    const t = turnThread.current[chatId] ?? threadSelRef.current[chatId];
    return t && t !== MAIN ? { thread: t } : {};
  };
  /** the messages of the conversation a task is running in (this is what the model gets as history) */
  const threadMsgs = (chatId: string): ChatMessage[] => {
    const c = chatsRef.current.find((x) => x.id === chatId);
    return c ? messagesOf(c, turnThread.current[chatId] ?? threadSelRef.current[chatId] ?? MAIN) : [];
  };
  const say = (chatId: string, content: string) => appendMessages(chatId, [{ role: "assistant", content: ensureReply(embedConnectCards(content, chatId), content), at: Date.now() }]); // never an empty bubble, never raw connect code

  // ---- Two tappable next steps under every agent reply ----
  async function suggestNext(chat: Chat, text: string): Promise<string[]> {
    try {
      const raw = await Promise.race([
        callLLM(chat, "", `Here is what an AI agent just told its owner:\n\n${text.slice(0, 1500)}\n\nWrite exactly two SHORT follow-up commands (max 8 words each) the owner could tap next, as direct commands in plain English. Reply with JSON only: {"next":["...","..."]}`, [], "report"),
        new Promise<string>((_, rej) => setTimeout(() => rej(new Error("slow")), 7000)),
      ]);
      const a = raw.indexOf("{"), b = raw.lastIndexOf("}");
      const j = JSON.parse(raw.slice(a, b + 1)) as { next?: unknown };
      return (Array.isArray(j.next) ? j.next : []).map((x) => String(x).replace(/[|[\]]/g, " ").trim().slice(0, 80)).filter((x) => x.length >= 3).slice(0, 2);
    } catch { return []; }
  }
  /** Posts a reply with its next-step buttons. `fixed` = suggestions we already know; otherwise a fast model writes them. */
  async function sayNext(chat: Chat, text: string, fixed?: string[]) {
    const next = fixed && fixed.length ? fixed : await suggestNext(chat, text);
    say(chat.id, withNext(text, next));
  }

  function patchSession(chatId: string, patch: Partial<PcSession> | ((s: PcSession) => Partial<PcSession>)) {
    const cur = sessionsRef.current[chatId] ?? EMPTY_SESSION;
    const p = typeof patch === "function" ? patch(cur) : patch;
    const next = { ...sessionsRef.current, [chatId]: { ...cur, ...p } };
    sessionsRef.current = next;
    setSessions(next);
  }
  const pushStep = (chatId: string, line: string) => {
    // Internal lines ([12] element numbers, install logs) never reach the owner,
    // and after Stop no late step line moves the bar again.
    if (!acceptStepLine(stopGateRef.current[chatId] ?? newStopGate())) return;
    const clean = cleanStepLine(line);
    if (!clean) return;
    traceOf(chatId)?.add("step", clean);
    patchSession(chatId, (s) => ({ steps: [...s.steps, clean] }));
    workSet(chatId, clean, "pc");
  };

  const beat = (chatId: string) => {
    if (!user || Date.now() - (beatRef.current[chatId] ?? 0) < 50_000) return;
    beatRef.current[chatId] = Date.now();
    updateDoc(doc(db, "users", user.uid, "chats", chatId), { pcActiveAt: Date.now() }).catch(() => {});
  };
  const touch = (chatId: string) => { lastTouchRef.current[chatId] = Date.now(); beat(chatId); };

  function setSandboxId(chatId: string, id: string | null, paused = false) {
    sandboxRef.current[chatId] = id;
    patchChat(chatId, { pcSandboxId: id, pcPaused: paused });
    if (user) updateChatPc(user.uid, chatId, id, paused).catch(() => {});
  }
  function setPausedFlag(chatId: string, paused: boolean) {
    const id = sandboxRef.current[chatId] ?? null;
    patchChat(chatId, { pcPaused: paused });
    if (user && id) updateChatPc(user.uid, chatId, id, paused).catch(() => {});
  }

  async function handlePickAgent(agent: { name: string; color: AvatarColor }) {
    if (!user) return;
    const { provider, model } = defaultProviderAndModel(apiKeys);
    const workspace = getActiveWorkspace();
    const chat = await createChat(user.uid, { agentName: agent.name, agentColor: agent.color, provider, model, ...(workspace ? { workspace } : {}) });
    setChats((prev) => [chat, ...prev]); setActiveId(chat.id); setNewChatOpen(false);
  }
  /** Main chat: the owner's personal agent. One real chat, created once. It works alone, like every agent, until the owner puts it in a group. */
  async function handleMainChat() {
    if (!user) return;
    const existing = chatsRef.current.find((c) => isMainChat(c) && !c.archived);
    if (existing) { setActiveId(existing.id); return; }
    const { provider, model } = defaultProviderAndModel(apiKeys);
    const chat = await createChat(user.uid, { agentName: MAIN_CHAT_NAME, agentColor: "bd.cw-orb:#7c6cff" as AvatarColor, provider, model, main: true });
    chatsRef.current = [chat, ...chatsRef.current];
    setChats((prev) => [chat, ...prev]);
    setActiveId(chat.id);
  }
  /** a coworker moves to another workspace (shown at once, saved on the chat) */
  async function handleMoveChat(chatId: string, workspace: string) {
    if (!user) return;
    patchChat(chatId, { workspace });
    try { await updateChatWorkspace(user.uid, chatId, workspace); } catch { toast("Could not move it. Check your connection and try again."); }
  }
  /** renaming a workspace renames it on every coworker inside it */
  async function handleRenameWorkspace(from: string, to: string) {
    if (!user) return;
    const ids = chats.filter((c) => wsOf(c) === from).map((c) => c.id);
    setChats((prev) => prev.map((c) => (wsOf(c) === from ? { ...c, workspace: to } : c)));
    try { await Promise.all(ids.map((id) => updateChatWorkspace(user.uid, id, to))); } catch { toast("Could not rename it everywhere. Try again."); }
  }
  // ---- archive ----
  async function handleArchive(chatId: string, opts: { quiet?: boolean } = {}) {
    if (!user) return;
    const c = chatsRef.current.find((x) => x.id === chatId);
    if (!c || c.archived) return;
    if ((workStacksRef.current[chatId]?.length ?? 0) > 0 || submitLockRef.current.has(chatId) || runningRef.current[chatId]) { toast(`${c.agentName} is working. Archive it when it has finished.`); return; }
    chatsRef.current = chatsRef.current.map((x) => (x.id === chatId ? { ...x, archived: true } : x));
    patchChat(chatId, { archived: true });
    if (activeIdRef.current === chatId) setActiveId(chatsRef.current.find((x) => !x.archived)?.id ?? null);
    try { await updateChatArchived(user.uid, chatId, true); }
    catch {
      chatsRef.current = chatsRef.current.map((x) => (x.id === chatId ? { ...x, archived: false } : x));
      patchChat(chatId, { archived: false });
      toast(`Could not archive ${c.agentName}. Check your connection and try again.`);
      return;
    }
    if (!opts.quiet) toast(`Archived ${c.agentName}.`, { action: { label: "Undo", run: () => void handleRestore(chatId) } });
  }
  async function handleRestore(chatId: string) {
    if (!user) return;
    const c = chatsRef.current.find((x) => x.id === chatId);
    if (!c) return;
    chatsRef.current = chatsRef.current.map((x) => (x.id === chatId ? { ...x, archived: false } : x));
    patchChat(chatId, { archived: false });
    try { await updateChatArchived(user.uid, chatId, false); } catch { toast(`Could not restore ${c.agentName}. Try again.`); return; }
    if (!activeIdRef.current) setActiveId(chatId);
    toast(`${c.agentName} is back in the sidebar.`);
  }
  async function handleDeleteChat(chatId: string) {
    if (!user) return;
    const c = chatsRef.current.find((x) => x.id === chatId);
    if (!c) return;
    if ((workStacksRef.current[chatId]?.length ?? 0) > 0 || submitLockRef.current.has(chatId) || runningRef.current[chatId]) {
      toast(`${c.agentName} is working. Stop the task and wait for it to finish, then delete it.`);
      return;
    }
    try { await deleteChat(user.uid, chatId); } catch { toast(`Could not delete ${c.agentName}. Try again.`); return; }
    chatsRef.current = chatsRef.current.filter((x) => x.id !== chatId);
    setChats((prev) => prev.filter((x) => x.id !== chatId));
    if (activeIdRef.current === chatId) setActiveId(chatsRef.current.find((x) => !x.archived)?.id ?? null);
    toast(`Deleted ${c.agentName}.`);
  }

  // ---- conversations of the open coworker ----
  function selectThread(id: string) {
    if (!activeChat) return;
    if (!work[activeChat.id]) delete turnThread.current[activeChat.id];
    threadSelRef.current[activeChat.id] = id;
    setThreadSel((s) => ({ ...s, [activeChat.id]: id }));
    saveSelectedThread(activeChat.id, id);
    setReplyTo(null);
  }
  function startThread() {
    if (!user || !activeChat) return;
    const meta: ThreadMeta = { id: newThreadId(), title: "", at: Date.now() };
    const threads = [...(activeChat.threads ?? []), meta];
    patchChat(activeChat.id, { threads });
    updateChatThreads(user.uid, activeChat.id, threads).catch(() => {});
    selectThread(meta.id);
  }
  function renameThread(id: string, title: string) {
    if (!user || !activeChat || id === MAIN) return;
    const clean = title.replace(/\s+/g, " ").trim().slice(0, 60);
    const known = activeChat.threads ?? [];
    const threads = known.some((t) => t.id === id) ? known.map((t) => (t.id === id ? { ...t, title: clean } : t)) : [...known, { id, title: clean, at: Date.now() }];
    patchChat(activeChat.id, { threads });
    updateChatThreads(user.uid, activeChat.id, threads).catch(() => {});
  }
  async function deleteThread(id: string) {
    if (!user || !activeChat || id === MAIN) return;
    if (work[activeChat.id] || submitLockRef.current.has(activeChat.id)) { toast("Wait until the coworker has finished its task, then delete the conversation."); return; }
    const chatId = activeChat.id;
    const before = chatsRef.current.find((c) => c.id === chatId);
    const messages = (before?.messages ?? []).filter((m) => m.thread !== id);
    const threads = (before?.threads ?? []).filter((t) => t.id !== id);
    patchChat(chatId, { messages, threads });
    if (activeThread === id) selectThread(MAIN);
    try {
      // over the freshest chat, so a message that arrived meanwhile is not erased with the thread
      const done = await deleteChatThread(user.uid, chatId, id);
      if (done) patchChat(chatId, done);
    } catch {
      if (before) patchChat(chatId, { messages: before.messages, threads: before.threads });
      toast("Could not delete it. Check your connection and try again.");
    }
  }
  async function handleCreateAgent(name: string, color: AvatarColor) {
    if (!user) return;
    const agent = await createCustomAgent(user.uid, name, color);
    setCustomAgents((prev) => [...prev, agent]);
    await handlePickAgent(agent);
  }
  async function handleModelChange(provider: ProviderId, model: string) {
    if (!user || !activeChat) return;
    patchChat(activeChat.id, { provider, model });
    setModelPref(provider, model);
    await updateChatModel(user.uid, activeChat.id, provider, model);
  }

  // Power adjuster (Instant / Balanced / High): kept per device, read after mount so the server render matches.
  const [power, setPower] = useState<PowerLevel>("balanced");
  useEffect(() => { setPower(getPowerPref()); }, []);
  function handlePowerChange(level: PowerLevel) {
    setPower(level);
    setPowerPref(level);
  }

  // ---- Groups (Prince, 21 Dec): an agent is ALONE until the owner makes a group.
  // Drag a buddy onto another buddy (or New Group) and the members work together in
  // one group chat — each with its own memory, connected tools and OWN browser. ----

  const groupMembersOf = (group: Chat): Chat[] =>
    (group.groupMembers ?? []).map((id) => chatsRef.current.find((c) => c.id === id)).filter((c): c is Chat => Boolean(c) && !isGroupChat(c));
  const memberRefs = (members: Chat[]) => members.map((m) => ({
    id: m.id, name: m.agentName,
    role: roleOf(m.id) || PRESET_AGENTS.find((a) => a.name === m.agentName)?.role || "",
  }));
  const setMemberStatus = (groupId: string, memberId: string, status: MemberStatus) =>
    setGroupStatus((cur) => ({ ...cur, [groupId]: { ...(cur[groupId] ?? {}), [memberId]: status } }));
  /** A member speaks in the group chat: buddy + name above the bubble, never an empty reply. */
  const groupSay = (groupId: string, member: Chat, content: string, kind: ChatMessage["kind"] = "result") =>
    appendMessages(groupId, [{
      role: "assistant",
      content: ensureReply(embedConnectCards(content, member.id), content),
      at: Date.now(),
      from: { chatId: member.id, name: member.agentName, color: avatarFor(member.id, member.agentColor) },
      kind,
    }]);

  async function createGroup(memberIds: string[], name: string): Promise<Chat | null> {
    if (!user || creatingGroupRef.current) return null; // double drag/drop or double tap makes ONE group
    creatingGroupRef.current = true;
    try { return await createGroupInner(memberIds, name); } finally { creatingGroupRef.current = false; }
  }
  async function createGroupInner(memberIds: string[], name: string): Promise<Chat | null> {
    if (!user) return null;
    const ids = cleanMemberIds(memberIds).filter((id) => {
      const c = chatsRef.current.find((x) => x.id === id);
      return c && !isGroupChat(c) && !c.archived;
    });
    if (ids.length < 2) { toast("A group needs at least 2 agents."); return null; }
    const planId = (await fetchAccess(user.uid).catch(() => null))?.plan ?? "free";
    if (ids.length > groupMaxFor(planId)) { toast(groupFullMessage(planId)); return null; }
    const members = ids.map((id) => chatsRef.current.find((c) => c.id === id)!);
    const { provider, model } = defaultProviderAndModel(apiKeys);
    const group = await createChat(user.uid, {
      agentName: name.trim() || autoGroupName(members.map((m) => m.agentName)),
      agentColor: members[0].agentColor, provider, model,
      kind: "group", groupMembers: ids,
      ...(getActiveWorkspace() ? { workspace: getActiveWorkspace() } : {}),
    });
    chatsRef.current = [group, ...chatsRef.current];
    setChats((prev) => [group, ...prev]);
    setActiveId(group.id);
    appendMessages(group.id, [{
      role: "assistant", at: Date.now(), kind: "note",
      from: { chatId: members[0].id, name: members[0].agentName, color: avatarFor(members[0].id, members[0].agentColor) },
      content: `👥 **Group created!** ${members.map((m) => m.agentName).join(", ")} will now work together — each agent with its own memory, its own connected tools and **its own separate browser**.\n\nGive us a task: just write it and we will split it ourselves, write **@${members[0].agentName}** to give it to one agent, or **@everyone** to give it to all of them.`,
    }]);
    toast(`Group created: ${group.agentName}`);
    return group;
  }

  /** Drag-and-drop merge from the list: agent+agent = new group, agent+group = add member. */
  async function handleMergeChats(dragId: string, targetId: string) {
    if (!user) return;
    const drag = chatsRef.current.find((c) => c.id === dragId);
    const target = chatsRef.current.find((c) => c.id === targetId);
    if (!drag || !target) return;
    const plan = planMerge(drag, target);
    if (plan.action === "create") { await createGroup(plan.memberIds, ""); return; }
    if (plan.action === "full") { toast(`The group is full (${GROUP_MAX} agents max).`); return; }
    if (plan.action === "noop") { toast(plan.reason === "already-member" ? "This agent is already in the group." : ""); return; }
    const group = chatsRef.current.find((c) => c.id === plan.groupId);
    if (!group) return;
    const mergePlanId = (await fetchAccess(user.uid).catch(() => null))?.plan ?? "free";
    if (plan.memberIds.length > groupMaxFor(mergePlanId)) { toast(groupFullMessage(mergePlanId)); return; }
    const before = new Set(group.groupMembers ?? []);
    const prevMembers = group.groupMembers;
    patchChat(group.id, { groupMembers: plan.memberIds });
    try { await updateGroupChat(user.uid, group.id, { groupMembers: plan.memberIds }); }
    catch { patchChat(group.id, { groupMembers: prevMembers }); toast("The group could not be updated — please try again."); return; }
    const added = plan.memberIds.filter((id) => !before.has(id)).map((id) => chatsRef.current.find((c) => c.id === id)).filter((c): c is Chat => Boolean(c));
    for (const m of added) groupSay(group.id, m, `👋 I have joined the group — ready with my own browser and tools.`, "note");
    setActiveId(group.id);
    const droppedNames = plan.dropped.map((id) => chatsRef.current.find((c) => c.id === id)?.agentName ?? "an agent");
    toast(`${added.map((m) => m.agentName).join(", ")} added to the group.${droppedNames.length ? ` ${droppedNames.join(", ")} did not fit (${GROUP_MAX} max).` : ""}${plan.fromGroup ? " The other group still exists as it was." : ""}`);
  }

  async function handleGroupPatch(group: Chat, patch: { groupMembers?: string[]; groupGoal?: string; agentName?: string }) {
    if (!user) return;
    if (patch.groupMembers) {
      const planId = (await fetchAccess(user.uid).catch(() => null))?.plan ?? "free";
      if (patch.groupMembers.length > groupMaxFor(planId)) { toast(groupFullMessage(planId)); return; }
    }
    const prev = chatsRef.current.find((c) => c.id === group.id);
    patchChat(group.id, patch);
    try { await updateGroupChat(user.uid, group.id, patch); }
    catch {
      if (prev) patchChat(group.id, { groupMembers: prev.groupMembers, groupGoal: prev.groupGoal, agentName: prev.agentName });
      toast("That change could not be saved — please try again.");
    }
  }

  /** Delete the GROUP only. The agents are never deleted — they work alone again. */
  async function handleDeleteGroup(group: Chat) {
    if (!user) return;
    if (groupBusyRef.current.has(group.id)) { toast("The group is working — let it stop first, then delete it."); return; }
    try { await deleteChat(user.uid, group.id); } catch { toast("The group could not be deleted. Please try again."); return; }
    chatsRef.current = chatsRef.current.filter((c) => c.id !== group.id);
    setChats((prev) => prev.filter((c) => c.id !== group.id));
    setGroupSheetOpen(false);
    if (activeIdRef.current === group.id) setActiveId(chatsRef.current.find((c) => !c.archived)?.id ?? null);
    toast("Group deleted. The agents will keep working on their own.");
  }

  // ---- This chat's computer (for computer tasks). ----

  async function backupPc(chatId: string, force = false): Promise<string | null> {
    if (!user || !e2bKey) return null;
    const chat = chatsRef.current.find((c) => c.id === chatId);
    const sandboxId = sandboxRef.current[chatId] ?? chat?.pcSandboxId ?? null;
    if (!sandboxId) return null;
    if (!force && chat?.pcLastBackupAt && Date.now() - chat.pcLastBackupAt < 45_000) return chat.pcRecoveryPath ?? null;
    try {
      const res = await fetch("/api/e2b/backup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ apiKey: e2bKey, sandboxId, uid: user.uid, chatId }),
      });
      const data = await readJson(res);
      if (!res.ok) throw new Error(data?.error || "Backup failed.");
      const path = String(data.path || "");
      patchChat(chatId, { pcRecoveryPath: path, pcLastBackupAt: Date.now() });
      await updateChatPc(user.uid, chatId, sandboxId, Boolean(chat?.pcPaused), { recoveryPath: path, backup: true });
      return path || null;
    } catch (err) {
      // Backup is a resilience layer; never turn a successful user task into a failure.
      patchSession(chatId, { error: `Durable backup skipped: ${friendlyErrorText(err, "backup unavailable")}` });
      return null;
    }
  }

  async function loadScreen(chatId: string, sandboxId: string): Promise<"ok" | "gone" | "error"> {
    if (!e2bKey) { openSettings("keys"); return "error"; }
    const wasPaused = sessionsRef.current[chatId]?.status === "paused";
    patchSession(chatId, { status: "loading", error: null });
    try {
      const res = await fetch("/api/e2b/screen", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ apiKey: e2bKey, sandboxId, agent: buddyForBrowser(chatsRef.current.find((c) => c.id === chatId)) }) });
      const data = await readJson(res);
      if (!res.ok) throw new Error(data?.error || "Could not open the computer's screen.");
      patchSession(chatId, { screenUrl: data.url, status: "ready" });
      touch(chatId);
      if (chatsRef.current.find((c) => c.id === chatId)?.pcPaused) setPausedFlag(chatId, false);
      if (wasPaused || !runStartRef.current[chatId]) runStartRef.current[chatId] = Date.now();
      return "ok";
    } catch (err) {
      const raw = err instanceof Error ? err.message : String(err ?? "");
      if (/SANDBOX_GONE|sandbox (not found|expired)/i.test(raw)) {
        // closed computer = calm state, never an error screen
        setSandboxId(chatId, null);
        patchSession(chatId, { status: "idle", screenUrl: null, error: null });
        return "gone";
      }
      const msg = friendlyErrorText(err, "The computer is asleep. Wake it up and it continues where it stopped.");
      patchSession(chatId, { status: "error", error: msg });
      return "error";
    }
  }

  async function createPc(chatId: string): Promise<string | null> {
    if (!user) return null;
    if (!e2bKey) { openSettings("keys"); return null; }
    if (sessionsRef.current[chatId]?.status === "creating") return null;
    if (activeIdRef.current === chatId) setPcOpen(true);
    patchSession(chatId, { status: "creating", error: null, screenUrl: null });
    try {
      const recoveryPath = chatsRef.current.find((c) => c.id === chatId)?.pcRecoveryPath ?? "";
      const res = await fetch("/api/e2b/create", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ agent: buddyForBrowser(chatsRef.current.find((c) => c.id === chatId)), timezone: Intl.DateTimeFormat().resolvedOptions().timeZone, lang: navigator.language, apiKey: e2bKey, uid: user.uid, recoveryPath: recoveryPath || undefined }) });
      const data = await readJson(res);
      if (!res.ok) throw new Error(data?.error || "Could not create a computer.");
      setSandboxId(chatId, data.sandboxId);
      if (user) {
        updateChatPc(user.uid, chatId, data.sandboxId as string, false, { persistence: data.persistence, recoveryPath: recoveryPath || undefined }).catch(() => {});
        patchChat(chatId, { pcPersistence: data.persistence, pcRecoveryPath: recoveryPath || (chatsRef.current.find((c) => c.id === chatId)?.pcRecoveryPath ?? null) });
      }
      runStartRef.current[chatId] = Date.now();
      const r = await loadScreen(chatId, data.sandboxId);
      return r === "ok" ? (data.sandboxId as string) : null;
    } catch (err) {
      patchSession(chatId, { status: "error", error: friendlyErrorText(err, "Could not create a computer.") });
      return null;
    }
  }

  async function startOrResumePc(chatId: string): Promise<string | null> {
    if (!e2bKey) { openSettings("keys"); return null; }
    const id = sandboxRef.current[chatId] ?? null;
    if (!id) return createPc(chatId);
    if (sessionsRef.current[chatId]?.status === "ready") return id;
    const r = await loadScreen(chatId, id);
    if (r === "ok") {
      if (user && chatsRef.current.find((c) => c.id === chatId)?.pcPaused) {
        updateChatPc(user.uid, chatId, id, false, { recovery: true }).catch(() => {});
      }
      return id;
    }
    if (r === "gone") return createPc(chatId);
    return null;
  }

  async function pausePc(chatId: string): Promise<{ ok: boolean; error?: string }> {
    const id = sandboxRef.current[chatId] ?? null;
    if (!user || !e2bKey || !id) return { ok: false, error: "This chat has no computer yet." };
    if (runningRef.current[chatId]) { const error = "Stop the running task first, then turn the computer off."; setPcMessage(error, chatId); return { ok: false, error }; }
    const prev = sessionsRef.current[chatId]?.status ?? "idle";
    patchSession(chatId, { status: "loading", error: null });
    try {
      await backupPc(chatId, true);
      const res = await fetch("/api/e2b/pause", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ apiKey: e2bKey, sandboxId: id }) });
      const data = await readJson(res);
      if (!res.ok) throw new Error(data?.error || "Could not turn the computer off.");
      patchSession(chatId, { screenUrl: null, status: "paused" });
      setPausedFlag(chatId, true);
      return { ok: true };
    } catch (err) {
      const raw = err instanceof Error ? err.message : String(err ?? "");
      if (/SANDBOX_GONE|sandbox (not found|expired)/i.test(raw)) { setSandboxId(chatId, null); patchSession(chatId, { status: "idle", screenUrl: null, error: null }); return { ok: true }; }
      const msg = friendlyErrorText(err, "Could not turn the computer off.");
      patchSession(chatId, { status: prev === "loading" ? "ready" : prev, error: msg });
      setPcMessage(msg, chatId);
      return { ok: false, error: msg };
    }
  }

  /** The agent switches the computer off as soon as its work is finished (saves your E2B credits). */
  async function autoOff(chatId: string) {
    if (!user || !e2bKey || !sandboxRef.current[chatId]) return;
    const busy = () => runningRef.current[chatId] || groupBusyRef.current.size > 0 && chatsRef.current.some((g) => isGroupChat(g) && groupBusyRef.current.has(g.id) && (g.groupMembers ?? []).includes(chatId));
    if (busy() || sessionsRef.current[chatId]?.status === "paused") return;
    await new Promise((r) => setTimeout(r, 4000)); // let you see the final screen
    if (busy()) return;
    const r = await pausePc(chatId);
    if (r.ok) say(chatId, "🔌 Task finished — I turned the computer off to save credits. Everything is saved; it switches on by itself for the next task.");
  }

  async function deletePc(chatId: string) {
    const id = sandboxRef.current[chatId] ?? null;
    if (!user || !e2bKey || !id) return;
    if (!window.confirm("Delete this chat's computer for good? Everything saved on it will be lost.")) return;
    patchSession(chatId, { status: "loading", error: null });
    try {
      const res = await fetch("/api/e2b/delete", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ apiKey: e2bKey, sandboxId: id }) });
      const data = await readJson(res);
      if (!res.ok) throw new Error(data?.error || "Could not delete the computer.");
      setSandboxId(chatId, null);
      patchSession(chatId, { screenUrl: null, steps: [], status: "idle", error: null });
      setPcFullscreen(false);
    } catch (err) {
      patchSession(chatId, { status: "error", error: friendlyErrorText(err, "Could not delete the computer.") });
    }
  }

  function handlePcClick() {
    setPcMessage(null);
    if (pcOpen) { setPcOpen(false); setPcFullscreen(false); return; }
    if (!e2bKey) { setPcMessage("Add an E2B API key first — opening settings."); openSettings("keys"); return; }
    setPcOpen(true); setArtDock(null);
  }

  useEffect(() => {
    if (!pcOpen || !activeChat || !e2bKey) return;
    const id = activeChat.pcSandboxId ?? null;
    const s = sessionsRef.current[activeChat.id] ?? EMPTY_SESSION;
    if (id && s.status === "idle" && !activeChat.pcPaused) void loadScreen(activeChat.id, id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pcOpen, activeChat?.id]);

  // Pre-warm: the active chat already has a computer -> wake/extend it once per sandbox so the first
  // task or screen open skips the resume wait. Fire-and-forget; no stream is started (see /api/e2b/warm).
  useEffect(() => {
    const sandboxId = activeChat?.pcSandboxId;
    if (!sandboxId || !e2bKey || warmedRef.current.has(sandboxId)) return;
    warmedRef.current.add(sandboxId);
    void fetch("/api/e2b/warm", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ apiKey: e2bKey, sandboxId }) })
      .then((r) => { if (!r.ok) warmedRef.current.delete(sandboxId); })
      .catch(() => { warmedRef.current.delete(sandboxId); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeChat?.id, activeChat?.pcSandboxId, e2bKey]);

  useEffect(() => {
    if (!user || !e2bKey) return;
    const iv = setInterval(() => {
      busyChats.current.forEach((id) => beat(id));
      for (const [chatId, s] of Object.entries(sessionsRef.current)) {
        if (s.status !== "ready" || s.running || runningRef.current[chatId]) continue;
        const last = lastTouchRef.current[chatId] ?? 0;
        const started = runStartRef.current[chatId] ?? 0;
        if ((last > 0 && Date.now() - last > IDLE_PAUSE_MS) || (started > 0 && Date.now() - started > RUN_CYCLE_MS)) {
          void pausePc(chatId).then((r) => { if (r.ok) setPcMessage("💾 A computer was safe-paused. Your data is saved — press Turn on to continue.", chatId); });
        }
      }
    }, 60_000);
    return () => clearInterval(iv);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, e2bKey]);

  // A login card belongs in the chat first: on phone/tablet (panel is a
  // full-screen layer there) close the panel so the card is what the owner
  // sees, then scroll it into view. On PC split view both stay visible.
  const loginCardSeenRef = useRef("");
  useEffect(() => {
    const reqs = Object.entries(sessions).filter(([, s]) => s.request?.kind === "login");
    if (!reqs.length) { loginCardSeenRef.current = ""; return; }
    const key = reqs.map(([id, s]) => id + JSON.stringify(s.request)).join("|");
    if (loginCardSeenRef.current === key) return;
    loginCardSeenRef.current = key;
    if (typeof window !== "undefined" && window.innerWidth < 1280) { setPcOpen(false); setPcFullscreen(false); }
    const t = setTimeout(() => {
      document.querySelector("[data-av-login-card]")?.scrollIntoView({ block: "center", behavior: "smooth" });
    }, 120);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessions]);

  function askUser(chatId: string, req: AgentRequest): Promise<RequestReply> {
    return new Promise((resolve) => {
      const previous = resolverRef.current[chatId];
      // A card nobody answers must not hang the task for ever: a login card lives as long
      // as its countdown says (30 min, 5 for a code), any other card 30 min — the same
      // deadline the runner itself waits to. On timeout the waiter is cancelled and the
      // card cleared, exactly as if the owner had pressed cancel.
      const ttl = req.kind === "login" ? loginCardTtl(normalizeLoginFields(req.fields)) : 30 * 60_000;
      const timer = setTimeout(() => {
        if (resolverRef.current[chatId]?.resolve !== resolve) return; // already answered or replaced
        resolverRef.current[chatId] = null;
        patchSession(chatId, { request: null });
        resolve({ type: "cancel" });
      }, ttl);
      resolverRef.current[chatId] = { resolve, timer };
      patchSession(chatId, { request: req });
      if (previous) { clearTimeout(previous.timer); previous.resolve({ type: "cancel" }); } // a new card replaces the old one; its waiter must not hang
    });
  }
  function handleReply(chatId: string, r: RequestReply) {
    const pending = resolverRef.current[chatId];
    resolverRef.current[chatId] = null;
    if (pending) clearTimeout(pending.timer);
    patchSession(chatId, { request: null });
    pending?.resolve(r);
  }
  function handleStop(chatId: string) {
    // Stop means stop NOW on screen: the bar says Stopped and accepts no more
    // step lines, while the server winds the current step down behind it.
    stopRef.current[chatId] = true;
    stopGateRef.current[chatId] = pressStop(stopGateRef.current[chatId] ?? newStopGate());
    workSet(chatId, "Stopped", "pc");
    patchSession(chatId, (s) => ({ steps: [...s.steps, "Stopped."] }));
    handleReply(chatId, { type: "answer", text: "" });
    setApprovalQueue((q) => { q.filter((x) => x.chatId === chatId).forEach((x) => x.resolve(false)); return q.filter((x) => x.chatId !== chatId); });
    const job = pcJobRef.current[chatId];
    if (job && user && e2bKey) {
      void user.getIdToken().then((token) => fetch("/api/runner", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
        body: JSON.stringify({ uid: user.uid, e2bKey, action: "stop", sandboxId: job.sandboxId, jobId: job.jobId }),
      })).catch(() => {});
    }
  }
  function findCredential(site: string): SavedLogin | null {
    // Exact site only, however it was named ("X" = "x.com") — the old substring match
    // offered a saved login to any look-alike name containing the saved name, and could
    // also miss the real one when the saved key carried the domain ("xcom" vs "X").
    for (const [k, v] of Object.entries(pcCredentials)) if (loginSiteMatches(k, site)) return v;
    return null;
  }

  // ---- Models: router + fallback + streaming ----

  // ---- Server agent: the work continues on the server, so closing this tab does not stop it ----
  // On by default. A person (or a test) can switch it off with localStorage "venus.serverAgent" = "off": the old in-browser loop then runs.
  function serverAgentOn(): boolean {
    try { return typeof window === "undefined" || window.localStorage.getItem("venus.serverAgent") !== "off"; } catch { return true; }
  }

  // Automatic (default) or Manual. Automatic: the agent does ordinary work without asking (it still asks for money, deletions and untrusted content).
  const [autoMode, setAutoMode] = useState(true);
  useEffect(() => { try { if (window.localStorage.getItem("venus.autoMode") === "off") setAutoMode(false); } catch { /* ignore */ } }, []);
  function toggleAuto() {
    const next = !autoMode;
    setAutoMode(next);
    try { window.localStorage.setItem("venus.autoMode", next ? "on" : "off"); } catch { /* ignore */ }
    // tasks that are already running in this chat switch too (a waiting ordinary approval is answered right away)
    if (user && activeChat) void agentApi(user.uid, { action: "set_mode", chatId: activeChat.id, autoApprove: next }).catch(() => {});
  }

  /** Starts a server run for this request. true = the server has it (or told the owner why not); false = start the old browser loop. */
  async function handOverToServer(chat: Chat, task: string, requestId?: string, placeholderAt?: number): Promise<boolean> {
    if (!user) return false;
    const key = apiKeys[chat.provider];
    if (!key) return false;
    const fallbacks = (Object.keys(apiKeys) as ProviderId[])
      .filter((p) => p !== chat.provider && apiKeys[p])
      .slice(0, 2)
      .map((p) => ({ provider: p, model: PROVIDERS.find((x) => x.id === p)?.models[0] ?? "", apiKey: String(apiKeys[p]) }))
      .filter((f) => f.model);
    const start = () => startServerRun(user.uid, { chatId: chat.id, task, provider: chat.provider, model: powerModel(power, chat.provider, chat.model), apiKey: key, fallbacks, autoApprove: autoMode, locale: navigator.language, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone, ...(requestId ? { clientRequestId: requestId } : {}) });
    try {
      try {
        await start();
      } catch (first) {
        const e = first as { status?: number };
        // a dropped connection (or a server error) may mean the run DID start and only the answer
        // was lost: ask once more with the same request id, which returns that same run
        if (e.status && e.status < 500) throw first;
        await start();
      }
      if (placeholderAt !== undefined) {
        // the streamed first draft goes away; anything that arrived meanwhile stays
        const cur = chatsRef.current.find((c) => c.id === chat.id)?.messages ?? [];
        patchChat(chat.id, { messages: cur.filter((m) => m.at !== placeholderAt) });
      }
      return true;
    } catch (err) {
      const e = err as { latched?: boolean; status?: number; message?: string };
      // a limit, a budget stop, "too many tasks" or a refused start (apps not connected, no key)
      // is an answer, not a reason to run the same work in the browser around it
      if (e.latched || (e.status && e.status >= 400 && e.status < 500)) { say(chat.id, `⚠️ ${friendlyErrorText(e.message ?? "", "The background agent could not start.")}`); return true; }
      if (!e.status) {
        // no answer at all, twice: the run may already be working. Starting it again in this tab
        // could do the same work twice, so say so instead.
        say(chat.id, "⚠️ The connection dropped while starting this task. It may already be running on the server — check the working bar above the message box before sending it again.");
        return true;
      }
      return false; // the server itself failed before starting: the browser loop below takes over
    }
  }

  /** A server run ended: learn from it like from any other answer. */
  function onServerRunDone(run: RunView) {
    if (!activeChat || run.chatId !== activeChat.id || run.status !== "done") return;
    void fetch("/api/learn", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ chatId: run.chatId, user: run.task, reply: plainRich(String(run.result ?? "")).slice(0, 1500) }) }).then(() => loadChatBrain(run.chatId)).catch(() => {});
  }

  async function callLLM(chat: Chat, system: string, prompt: string, history: Array<{ role: "user" | "assistant"; content: string }> = [], role: Role = "act"): Promise<string> {
    const run = async (pick: ReturnType<typeof pickModel>) => {
      if (!pick.apiKey) throw new Error("No API key saved for this chat's model.");
      const res = await fetch("/api/chat", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider: pick.provider, apiKey: pick.apiKey, model: pick.model, fallbacks: fallbackChain(apiKeys, pick.provider),
          systemPrompt: system || undefined, messages: [...history, { role: "user", content: prompt }],
        }),
      });
      const data = await readJson(res);
      if (!res.ok) throw new Error(data?.error || "Request failed.");
      const reply = String(data.reply ?? "").trim();
      addUsage(chat.id, pick.model, system.length + prompt.length + history.reduce((n, m) => n + m.content.length, 0), reply.length);
      return reply;
    };
    const base = pickModel(role, apiKeys, chat);
    const pick = role === "act" ? { ...base, model: powerModel(power, base.provider, base.model) } : base;
    try {
      return await run(pick);
    } catch (e) {
      const own = pickModel("act", apiKeys, chat);
      if (pick.provider === own.provider && pick.model === own.model) throw e;
      return run(own); // a helper model your key cannot use must never break the agent
    }
  }

  async function streamLLM(chat: Chat, system: string, prompt: string, history: Array<{ role: "user" | "assistant"; content: string }>, onText: (t: string) => void, image?: { mediaType: string; data: string }): Promise<string> {
    const key = apiKeys[chat.provider];
    if (!key) throw new Error("No API key saved for this chat's model.");
    const res = await fetch("/api/chat/stream", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ provider: chat.provider, apiKey: key, model: powerModel(power, chat.provider, chat.model), systemPrompt: system || undefined, messages: [...history, { role: "user", content: prompt, ...(image ? { image } : {}) }] }),
    });
    if (!res.ok || !res.body) throw new Error((await readJson(res))?.error || "Stream failed.");
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let full = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      full += dec.decode(value, { stream: true });
      onText(full);
    }
    const i = full.indexOf("[[ERROR]]");
    if (i < 0) { addUsage(chat.id, chat.model, system.length + prompt.length, full.length); return full.trim(); }
    const partial = full.slice(0, i).trim();
    const msg = full.slice(i + 9).trim();
    if (!partial) throw new Error(msg);
    return `${partial}\n\n⚠️ ${msg}`;
  }

  async function composeReport(chat: Chat, m: { task: string; summary: string; steps: string[] }): Promise<string | null> {
    try {
      return await callLLM(chat, "", [
        "You are writing the FINAL message to the user after a browser agent finished their task.",
        "Rules: write in clear English. Use markdown. Start with ONE line for the outcome (✅ done / ⚠️ partly done / ❌ failed). Then short bullets of what was done. Then the concrete results: facts, names, numbers, versions, file paths, and links with their source names. If anything failed or is unfinished, say exactly what and the next step. Never invent anything that is not in the material below. Be concise — no filler. If the agent's result starts with a VERIFIED line, keep that line, the table and the download link exactly as they are.",
        "", `USER'S TASK:\n${m.task}`, "", `AGENT'S RESULT:\n${m.summary}`, "", `LAST STEPS:\n${m.steps.slice(-25).join("\n")}`,
      ].join("\n"), [], "report");
    } catch { return null; }
  }

  function learnFrom(chat: Chat, input: { task: string; outcome: string; steps: string; verdict: Verdict; skillsUsed: string[] }) {
    if (!user) return;
    const rp = pickModel("act", apiKeys, chat);
    reflect({ uid: user.uid, chatId: chat.id }, { apiKeys, provider: rp.provider, model: rp.model }, brainOf(chat.id), input)
      .then(async (l) => { if (l.length) await loadChatBrain(chat.id); }) // learned notes stay internal — never shown in chat
      .catch(() => {});
  }

  // ---- Tools (free pack + plugins + MCP + API) ----

  async function loadTools(chat: Chat): Promise<ToolSpec[]> {
    if (!user) return [];
    const sig = JSON.stringify(Object.keys((chatsRef.current.find((c) => c.id === chat.id) ?? chat).connectors ?? {}).sort());
    const hit = toolCache.current[chat.id];
    if (hit && hit.sig === sig) return hit.specs;
    try {
      const r = await readJson(await fetch("/api/tools", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "list", chatId: chat.id }) }));
      const specs = Array.isArray(r.specs) ? (r.specs as ToolSpec[]) : [];
      toolCache.current[chat.id] = { sig, specs };
      return specs;
    } catch { return []; }
  }

  async function execTool(chat: Chat, name: string, args: Record<string, unknown>, force: boolean): Promise<{ text: string; flagged: boolean }> {
    if (!user) return { text: "ERROR: not signed in.", flagged: false };
    const post = async (approved: boolean) =>
      readJson(await fetch("/api/tools", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "call", chatId: chat.id, name, args, approved, force }) }));
    if (name.startsWith("meeting.")) window.setTimeout(() => window.dispatchEvent(new Event("venus-meeting")), 1500); // the status bar at the top picks the meeting up at once
    let r = await post(false);
    if (r.needsApproval) {
      const why = force ? "\n\n⚠️ Something the agent just read tried to give it instructions, so even auto-approved actions need your OK." : "";
      const summary = String(r.needsApproval.summary);
      const grp = chatsRef.current.find((c) => isGroupChat(c) && groupBusyRef.current.has(c.id) && (c.groupMembers ?? []).includes(chat.id));
      if (grp) setMemberStatus(grp.id, chat.id, "waiting");
      const okay = await new Promise<boolean>((resolve) =>
        setApprovalQueue((q) => [...q, { id: ++approvalSeq.current, chatId: chat.id, chatName: chat.agentName, summary, warn: why.trim(), resolve }]));
      if (grp) setMemberStatus(grp.id, chat.id, "working");
      if (!okay) return { text: "The user declined this action. Do not retry it.", flagged: false };
      r = await post(true);
    }
    return { text: r.ok ? String(r.text) : `ERROR: ${r.text || r.error || "tool failed"}`, flagged: Array.isArray(r.flagged) && r.flagged.length > 0 };
  }

  /** An unfinished checklist from earlier (the server keeps it), so "continue" resumes exactly where it stopped. */
  async function openPlanNote(chat: Chat): Promise<string> {
    try {
      const r = await readJson(await fetch("/api/tools", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "call", chatId: chat.id, name: "plan.status", args: {}, approved: false, force: false }) }));
      const t = String(r.text ?? "").replace(/<\/?untrusted[^>]*>/g, "").trim();
      return /PLAN OPEN:\s*\d+/.test(t) ? `\n\nUNFINISHED PLAN from earlier. Continue it if the owner's message is about it; if it is a different task or the steps are obsolete, call plan.clear first:\n${t}` : "";
    } catch { return ""; }
  }


  async function finishPcRun(chat: Chat, task: string, out: PcOutcome, opts?: { quiet?: boolean; verify?: boolean; heal?: HealCtx }): Promise<string> {
    if (!user || !e2bKey) return out.summary;
    const chatId = chat.id;
    const env = { uid: user.uid, token: () => user.getIdToken(), e2bKey };
    const steps = sessionsRef.current[chatId]?.steps ?? [];
    const summary = out.summary || "Finished.";
    const skillsUsed = rankSkills(brainOf(chatId).skills, task, 3).map((s) => s.name);
    if (out.status === "stopped") { pushStep(chatId, "■ Stopped."); return "Stopped before finishing."; }
    if (out.status !== "done") {
      if (!opts?.quiet && steps.length >= 3) learnFrom(chat, { task, outcome: summary, steps: steps.join("\n"), verdict: "fail", skillsUsed });
      return `⚠️ ${summary}`;
    }

    let replay = "";
    if (out.proof) { const url = await proofUrl(env, out.proof).catch(() => ""); if (url) replay = `\n\n🎥 [Watch the replay](${url}) (link works for 6 hours)`; }
    if (opts?.quiet && !opts?.verify) return summary + replay;

    // The verifier runs only where the task needs it (lists, facts, numbers, messages / payments ...). Plain build / test / open tasks are not failed by it.
    const mustVerify = Boolean(opts?.verify) || needsVerification(task);
    let v: { verdict: "pass" | "partial" | "fail"; reason: string; unsupported?: string[] } = { verdict: "pass", reason: "Verification not needed for this task." };
    if (mustVerify) {
      pushStep(chatId, "🔎 Checking the result against the pages I opened…");
      // Real evidence first: page text / observations / URLs / tool outputs from the run, then the step log.
      // (Step lines alone made the verifier fail correct browser work it could not see.)
      const evidence = boundEvidence([...(out.evidence ?? []), ...steps]);
      v = await verifyResult((s, p) => callLLM(chat, s, p, [], "verify"), { task, summary, evidence });
      traceOf(chatId)?.add("verify", `${v.verdict}: ${v.reason}`);
      if (v.verdict === "pass") pushStep(chatId, "✓ Checked against the pages I opened");
      else if (v.verdict === "fail" && v.unsupported?.length) pushStep(chatId, "Note: I could not fully verify this result.");
      // partial (often just "checker unavailable") stays silent — nothing alarming for the user.
    } else {
      traceOf(chatId)?.add("verify", "skipped: not needed for this task");
    }

    pushStep(chatId, "✍️ Writing the final report…");
    let text = (await composeReport(chat, { task, summary, steps })) ?? summary;
    const note = userNoteFor(v); // "" for pass/partial; one calm line only for a genuine, unsupported fail
    if (note) text += `\n\n${note}`;
    text += replay;

    if (v.verdict === "pass" && out.recipe && out.recipe.length) {
      const all: RecipeStep[] = opts?.heal ? [...opts.heal.keep, ...out.recipe] : out.recipe;
      const first = all.find((s) => (s.kind ?? "browse") === "browse" && "url" in s && s.url) as { url?: string } | undefined;
      let site = "";
      try { site = new URL(/^https?:/i.test(first?.url ?? "") ? (first?.url as string) : `https://${first?.url}`).hostname; } catch { /* no site */ }
      const name = opts?.heal ? opts.heal.recipe.name : task.slice(0, 60);
      saveRecipe(user.uid, { name, task: opts?.heal ? opts.heal.recipe.task : task, site, steps: all })
        .then(() => say(chatId, opts?.heal ? `🩹 Recipe **${name}** repaired — only the broken part was re-learned.` : `💾 Saved as a recipe. Next time run it again (no AI needed): \`/recipe ${task.slice(0, 30)}\``))
        .catch(() => {});
    }
    if (steps.length >= 3) learnFrom(chat, { task, outcome: summary, steps: steps.join("\n"), verdict: v.verdict, skillsUsed });
    return text;
  }

  async function runPcTask(
    chat: Chat, task: string, logTask: boolean,
    opts?: { quiet?: boolean; showPanel?: boolean; heal?: HealCtx; resume?: { jobId: string; sandboxId: string }; onLine?: (line: string) => void }
  ): Promise<string> {
    const chatId = chat.id;
    if (!user || !e2bKey) return "";
    if (runningRef.current[chatId]) { const m = "This chat's computer is already running a task — one at a time."; setPcMessage(m, chatId); return m; }
    const key = apiKeys[chat.provider];
    if (!key) { openSettings("keys"); return "No API key for this chat's model."; }

    runningRef.current[chatId] = true;
    stopRef.current[chatId] = false;
    stopGateRef.current[chatId] = newStopGate();
    busyChats.current.add(chatId);
    patchSession(chatId, { running: true, steps: [`▶ ${task.slice(0, 300)}`], request: null });
    const showWork = !opts?.quiet;
    const showPanel = !opts?.quiet || Boolean(opts?.showPanel);
    if (showWork) workStart(chatId, opts?.resume ? "Reconnecting to the running task…" : "Working in the browser…", "pc");
    if (showPanel) {
      const active = chatsRef.current.find((c) => c.id === activeIdRef.current);
      // own browser per agent: a member's browser opens in the group panel, on that member's tab
      if (activeIdRef.current === chatId) setPcOpen(true);
      else if (active && isGroupChat(active) && (active.groupMembers ?? []).includes(chatId)) { setPcMemberId(chatId); setPcOpen(true); }
    }
    const trace = beginTrace(user.uid, chatId, task.slice(0, 80), "computer");
    const env = { uid: user.uid, token: () => user.getIdToken(), e2bKey };
    let finalText = "";

    try {
      const sid = opts?.resume?.sandboxId ?? (await startOrResumePc(chatId));
      if (!sid) throw new Error(sessionsRef.current[chatId]?.error || "The browser could not be started — see the panel for the reason.");
      let jobId = opts?.resume?.jobId;
      if (!jobId) {
        // the browser setup check and the contract step run at the same time; the agent starts the moment both are done
        jobId = await startPcJob(env, { sandboxId: sid, chatId, task, provider: chat.provider, model: chat.model, apiKey: key, context: brainPrompt(brainOf(chatId), task), heal: opts?.heal, before: ensureNode(env, sid, (l) => pushStep(chatId, l)) });
      } else pushStep(chatId, "🔗 Re-attached to the running task.");
      pcJobRef.current[chatId] = { jobId, sandboxId: sid };
      setPcSpeed((prev) => { if (!(chatId in prev)) return prev; const n = { ...prev }; delete n[chatId]; return n; });

      const out = await followPcJob({
        env, chatId, sandboxId: sid, jobId,
        onStep: (l) => { pushStep(chatId, l); opts?.onLine?.(l); touch(chatId); },
        onSpeed: (speed, step) => {
          if (!speed) return;
          setPcSpeed((prev) => {
            const cur = prev[chatId];
            if (cur && cur.captureMs === speed.captureMs && cur.modelMs === speed.modelMs && cur.stepMs === speed.stepMs && cur.unchanged === speed.unchanged && cur.step === step) return prev;
            return { ...prev, [chatId]: { ...speed, step } };
          });
        },
        cancelled: () => Boolean(stopRef.current[chatId]),
        onAsk: async (p) => {
          if (p.kind === "login") {
            const saved = findCredential(p.site ?? "");
            const want = normalizeLoginFields(p.fields);
            // already saved and covers every box the site asks for (never a one-time code): log in directly, no card
            if (saved && want.every((f) => f !== "otp" && saved[f])) return { type: "login_saved", site: p.site ?? "" };
          }
          const reply = await askUser(chatId, toRequest(p));
          if (stopRef.current[chatId]) return { type: "answer", text: "" };
          if (reply.type === "login") {
            const { otp, ...savable } = reply.values;
            if (Object.keys(savable).length) {
              // encrypted on the server; unticked "Save for next time" = one-time, deleted after first use
              await savePcCredential(normSite(p.site ?? ""), savable, !reply.remember);
            }
            // A one-time code is never saved: it rides only this answer to the runner, which types it
            // into the code box itself. It never enters the chat, the steps or the model.
            return { type: "login_saved", site: p.site ?? "", ...(otp ? { otp } : {}) };
          }
          if (reply.type === "cancel") return { type: "answer", text: "" };
          if (reply.type === "self") return { type: "self" };
          if (reply.type === "answer") return { type: "answer", text: reply.text };
          return { type: "handoff_done" };
        },
      });
      finalText = await finishPcRun(chat, task, out, opts);
    } catch (err) {
      finalText = `⚠️ ${friendlyErrorText(err, "The task failed.")}`;
      pushStep(chatId, finalText);
    } finally {
      await trace.end(stopRef.current[chatId] ? "stopped" : finalText.startsWith("⚠️") ? "error" : "done");
      runningRef.current[chatId] = false;
      delete pcJobRef.current[chatId];
      setPcSpeed((prev) => { if (!(chatId in prev)) return prev; const n = { ...prev }; delete n[chatId]; return n; });
      { const pending = resolverRef.current[chatId]; resolverRef.current[chatId] = null; if (pending) { clearTimeout(pending.timer); pending.resolve({ type: "cancel" }); } }
      busyChats.current.delete(chatId);
      patchSession(chatId, { running: false, request: null });
      if (showWork) workEnd(chatId, "pc");
    }

    if (!opts?.quiet) {
      const at = Date.now();
      const shown = withNext(finalText || "Finished.", await suggestNext(chat, finalText || "Finished."));
      appendMessages(chatId, logTask
        ? [{ role: "user", content: `🌐 Browser task: ${task.slice(0, 600)}`, at }, { role: "assistant", content: shown, at }]
        : [{ role: "assistant", content: shown, at }]);
    }
    // Quiet/background/group tasks also get the same persistence + credit-saving lifecycle.
    // A running group keeps its members' browsers awake between dependent steps (autoOff checks).
    void autoOff(chatId);
    return finalText;
  }

  // ---- Recipes: replay with no AI, heal only the broken part ----

  const recipeBusyRef = useRef<Set<string>>(new Set());
  async function runRecipeCmd(chat: Chat, arg: string) {
    if (!user) return;
    if (arg.trim() && (recipeBusyRef.current.has(chat.id) || runningRef.current[chat.id])) {
      return say(chat.id, "A task is already running in this chat. Wait for it to finish, then run the recipe.");
    }
    if (arg.trim()) recipeBusyRef.current.add(chat.id);
    try {
      return await runRecipeInner(chat, arg);
    } finally { recipeBusyRef.current.delete(chat.id); }
  }
  async function runRecipeInner(chat: Chat, arg: string) {
    if (!user) return;
    const list = await listRecipes(user.uid);
    if (!arg.trim()) {
      return say(chat.id, list.length
        ? "📒 **Your recipes**\n" + list.map((r) => `- **${r.name}** — ${r.steps.length} steps · ran ${r.runs}×${r.fails ? ` · ${r.fails} broke` : ""}`).join("\n") + "\n\nRun one with `/recipe <name>`."
        : "No recipes yet. Finish a task on the computer and it is saved automatically.");
    }
    const hit = matchRecipes(list, arg)[0];
    if (!hit) return say(chat.id, "No recipe matches that. Send `/recipe` to see the list.");
    say(chat.id, `▶️ Running recipe **${hit.name}** (${hit.steps.length} steps) — no AI model used.`);
    workStart(chat.id, `Running recipe: ${hit.name}`, "recipe");
    try {
      const r = await replayRecipe({
        token: () => user.getIdToken(), uid: user.uid, chatId: chat.id, connectors: {},
        recipe: hit, creds: undefined,
        onLine: (l) => workSet(chat.id, l, "recipe"),
        shell: async (command) => {
          if (!e2bKey) return { ok: false, text: "Add an E2B key first." };
          const id = await startOrResumePc(chat.id);
          if (!id) return { ok: false, text: "The computer could not be started." };
          const res = await readJson(await fetch("/api/e2b/shell", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ e2bKey, sandboxId: id, command }) }));
          return { ok: !res.error && (res.done ? res.exitCode === 0 : true), text: String(res.error ?? res.output ?? "") };
        },
        approve: async (summary) => window.confirm(`Approve this recipe action?\n\n${summary}`),
      });
      await markRecipe(user.uid, hit, r.ok);
      if (r.ok) return say(chat.id, `✅ Recipe finished.\n\n${r.snapshot.slice(0, 1500)}`);

      const k = r.failedAt ?? 0;
      if (!e2bKey) return say(chat.id, `⚠️ Recipe broke at step ${k + 1}. Add an E2B key and I can repair it.\n\n${r.snapshot.slice(0, 400)}`);
      say(chat.id, `🩹 Step ${k + 1} of ${hit.steps.length} broke (${describeStep(hit.steps[k])}). I will re-learn only that part on the computer and keep the steps before it.`);
      const healTask =
        `A saved recipe "${hit.name}" (original goal: ${hit.task}) broke at step ${k + 1} of ${hit.steps.length} because the site changed.\n` +
        `The browser is open${r.url ? ` on ${r.url}` : ""}. Do what the broken step intended, then finish the rest of the goal. Steps still to do, for reference:\n` +
        hit.steps.slice(k).map((s, i) => `${k + i + 1}. ${describeStep(s)}`).join("\n");
      workEnd(chat.id, "recipe", { keepTurn: true });
      await runPcTask(chat, healTask, true, { heal: { recipe: hit, keep: hit.steps.slice(0, k), session: r.session, snapshot: r.snapshot, url: r.url } });
    } catch (e) {
      say(chat.id, `⚠️ Recipe failed: ${friendlyErrorText(e, "unknown error")}`);
    } finally { workEnd(chat.id, "recipe"); }
  }


  /**
   * "connect gmail" / "disconnect notion": done by code, so it works in the middle of other work
   * and is never mixed into the task the agent was busy with. Every app comes from Composio. If it cannot finish, the agent gets the reason and takes over.
   */
  async function runConnectCommand(chat: Chat, cmd: ConnectIntent): Promise<{ handled: boolean; hint: string }> {
    if (!user) return { handled: false, hint: "" };
    const verb = cmd.kind === "remove" ? "disconnect" : "connect";
    if (!cmd.name) return { handled: false, hint: `\n\nThe owner asked to ${verb} an app but did not say which one. Ask which app (Gmail, Notion, Slack, GitHub ...).` };
    workStart(chat.id, cmd.kind === "remove" ? `Disconnecting ${cmd.name}…` : `Connecting ${cmd.name}…`, "connect");
    try {
      const api = async (body: Record<string, unknown>) => readJson(await fetch("/api/composio", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }));
      if (cmd.kind === "remove") {
        const found = await api({ action: "toolkits", q: cmd.name, size: 6 });
        const hit = Array.isArray(found.items) ? (found.items[0] as { slug: string; name: string } | undefined) : undefined;
        if (!hit) { say(chat.id, `I could not find an app called “${cmd.name}”.`); return { handled: true, hint: "" }; }
        await api({ action: "disconnect", app: hit.slug, chatId: chat.id });
        delete toolCache.current[chat.id];
        say(chat.id, `✅ Disconnected ${hit.name}.`);
        return { handled: true, hint: "" };
      }
      const r = await execTool(chat, "composio.connect", { app: cmd.name }, false);
      delete toolCache.current[chat.id]; // the next message sees the new tool list
      if (/^ERROR:/.test(r.text)) return { handled: false, hint: `\n\nThe owner just asked to connect "${cmd.name}". composio.connect answered: ${r.text.slice(0, 500)}\nTell the owner what happened and what to do next.` };
      if (/already signed in/i.test(r.text)) say(chat.id, "✅ Already connected. The agent can use it now.");
      else say(chat.id, "👆 Press **Connect** on the card above and sign in. The tools appear on their own when you are done.");
      return { handled: true, hint: "" };
    } catch (err) {
      return { handled: false, hint: `\n\nThe owner just asked to ${verb} "${cmd.name}" but the call failed: ${friendlyErrorText(err, "unknown error")}. Try composio.connect yourself and tell the owner what happened.` };
    } finally { workEnd(chat.id, "connect", { keepTurn: true }); }
  }

  /**
   * "Add this file to my repo" is NOT a coding task: it never opens the computer.
   * Repo cloned in the workspace → repo.write_file + repo.push. Not cloned → github.put_files straight through the GitHub API.
   */
  async function repoHint(chat: Chat): Promise<string> {
    let repo = "";
    try {
      const r = await readJson(await fetch("/api/repo", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "info", ws: chat.id }) }));
      if (r?.repo?.owner) repo = `${r.repo.owner}/${r.repo.name}`;
    } catch { /* no info: treated as not cloned */ }
    const live = chatsRef.current.find((c) => c.id === chat.id) ?? chat;
    const hasGithub = Boolean(live.connectors?.["composio:github"]);
    const noGithub = hasGithub ? "" : " GitHub is NOT connected for this chat: call composio.connect with app github so the owner gets a Connect button, then continue.";
    if (repo) {
      return `\n\nREPO TASK: the repository ${repo} is already cloned in the owner's workspace. Make the file change with repo.write_file (one call per file) and then repo.push. Do NOT open the computer. If the owner means a DIFFERENT repository, use github.put_files for that one instead.${noGithub}`;
    }
    return `\n\nREPO TASK: no repository is cloned in the workspace. Make the file change DIRECTLY through the GitHub API with github.put_files (all files in ONE call). Do NOT open the computer. If the owner did not name the repository (owner/name), ask which one.${noGithub}`;
  }


  /** Calls the template API of the account (list, get, save, delete). */
  // ---- Artifacts ----

  /** A member builds a website / app (one html page) as an artifact in the group chat. */
  async function makeArtifactFor(chat: Chat, task: string): Promise<string> {
    const system = `You are ${chat.agentName}. ${roleOf(chat.id)}${ARTIFACT_PROMPT}`;
    return callLLM(chat, system, task);
  }

  // ---- Group brain: split by role, parallel where independent, visible hand-offs,
  // each member on its OWN memory/tools/browser, lead writes the final answer. ----

  /** Fast payload for a member run: relevant tools only (full catalog stays reachable via search tools). */
  function selectSpecs(specs: ToolSpec[], task: string): ToolSpec[] {
    if (specs.length <= 60) return specs;
    const words = new Set(task.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 3));
    const score = (sp: ToolSpec) => {
      const name = sp.name.toLowerCase();
      let n = 0;
      if (/^(composio|plan|web|memory|connect)/.test(name)) n += 3;
      for (const w of words) if (name.includes(w) || sp.description?.toLowerCase().includes(w)) n += 2;
      return n;
    };
    return [...specs].sort((a, b) => score(b) - score(a)).slice(0, 60);
  }

  /** One member does one step: own browser for live-site work, own tools otherwise. Approvals gate per member. */
  async function runMemberStep(group: Chat, member: Chat, step: GroupStep, context: string, history = ""): Promise<string> {
    if (groupStopRef.current[group.id]) return "Stopped by the owner.";
    setMemberStatus(group.id, member.id, "working");
    const task = `${step.task}\n\n(Group: ${group.agentName}${group.groupGoal ? ` · Shared goal: ${group.groupGoal}` : ""}. You are ${member.agentName} in this group. Do ONLY your part, completely, with proof/evidence. ${context})${history ? `\n\nRECENT GROUP CHAT (context — "the same / that / it" may refer to this):\n${history}` : ""}`;
    try {
      if (step.browser && e2bKey) {
        // OWN browser: the member's own chat computer — its tabs/logins, nobody else's.
        // Do not flip the panel away from another member who is mid-browser-work.
        setPcMemberId((cur) => (cur && cur !== member.id && runningRef.current[cur] ? cur : member.id));
        const out = await runPcTask(member, task, false, { quiet: true, showPanel: true });
        return out || "Browser work finished with no report.";
      }
      if (!brains.current[member.id]) await loadChatBrain(member.id);
      const specs = selectSpecs(await loadTools(member), step.task);
      const liveSvc = Object.keys(chatsRef.current.find((c) => c.id === member.id)?.connectors ?? {})
        .filter((k) => k.startsWith("composio:")).map((k) => k.slice(9));
      const system =
        `You are ${member.agentName}, an AI agent in the group "${group.agentName}" inside AgenticVenus. ` +
        `You keep your own memory, role and connected tools. Do your part completely and report concrete results with evidence (names, numbers, links). ` +
        `CONNECTED-FIRST: if a connected app fits (email/Gmail, calendar, sheets...), use its tool, never open that app in a browser. ` +
        `If an app is not connected, call composio.connect for it so the owner gets a Connect card — never claim the tool does not exist. ` +
        `Send/post/pay/delete actions ask the owner for approval automatically; never claim you did them before the tool result says so.` +
        brainPrompt(brainOf(member.id), step.task) + MEMORY_PROMPT + toolPrompt(specs) +
        `\n\nYOUR CONNECTED APPS (via Composio, 2,500 tools reachable): ${liveSvc.length ? liveSvc.join(", ") : "none switched on for you yet"}. ` +
        `Not connected for you: ${["gmail", "googlecalendar", "googlesheets", "googledrive", "github", "slack", "notion"].filter((a) => !liveSvc.includes(a)).join(", ")} — need one, CALL composio.connect for it.` +
        (step.browser && !e2bKey ? `\nNOTE: the cloud browser is not set up on this account yet, so do this part with your tools/web search and say plainly in your result that the browser was not available.` : "") +
        ARTIFACT_PROMPT + powerPrompt(power);
      let reply = await callLLM(member, system, task);
      const convo: Array<{ role: "user" | "assistant"; content: string }> = [{ role: "user", content: task }];
      let tainted = false;
      for (let round = 0; round < 10; round++) {
        if (groupStopRef.current[group.id]) return "Stopped by the owner.";
        const tc = extractToolCalls(reply);
        if (!tc.calls.length) break;
        const results: string[] = [];
        for (const c of tc.calls.slice(0, 8)) {
          setMemberStatus(group.id, member.id, "working");
          const t = await execTool(member, c.name, c.args, tainted); // approval card names this member
          if (t.flagged) tainted = true;
          results.push(`### ${c.name}\n${t.text}`);
        }
        const msg = `TOOL RESULTS:\n${results.join("\n\n")}\n\nIs your part fully done and proven by these results? If not, continue with the next tool call now. If done, give your final result with evidence.`;
        const prev = reply;
        reply = await callLLM(member, system, msg, [...convo, { role: "assistant", content: prev }]);
        convo.push({ role: "assistant", content: prev }, { role: "user", content: msg });
        if (convo.length > 18) convo.splice(1, convo.length - 17);
      }
      const clean = extractToolCalls(reply).clean.trim();
      if (!isBlankReply(clean)) return clean;
      const retry = await callLLM(member, system, "Your last reply was empty. Give your result NOW in plain words, with evidence, no tool calls.", convo).catch(() => "");
      return isBlankReply(retry) ? fallbackReply(step.task) : retry.trim();
    } catch (err) {
      return `⚠️ ${friendlyErrorText(err, "This part failed.")}`;
    } finally {
      // status is set by the caller from the actual result (done/failed/idle)
    }
  }

  async function runGroup(group: Chat, goal: string, preferMemberId?: string) {
    if (!user) return;
    const members = groupMembersOf(group);
    if (members.length < 2) {
      say(group.id, "This group no longer has 2 agents. Drag a buddy onto the group in the list to add a member, then give us a task.");
      return;
    }
    if (groupBusyRef.current.has(group.id) && groupGoalRef.current[group.id] === goal.trim()) {
      say(group.id, "I am already working on exactly that — watch the status above, no need to send it twice.");
      return;
    }
    if (groupBusyRef.current.has(group.id)) {
      // redirect mid-run: stop the current round, the new instruction runs next
      groupStopRef.current[group.id] = true;
      for (const m of members) handleStop(m.id);
      say(group.id, "↪ Stopped — starting the new task now.");
      for (let i = 0; i < 40 && groupBusyRef.current.has(group.id); i++) await new Promise((r) => setTimeout(r, 500));
      if (groupBusyRef.current.has(group.id)) { say(group.id, "The previous task is stopping — please send that again in a moment."); return; }
    }
    groupBusyRef.current.add(group.id);
    groupStopRef.current[group.id] = false;
    groupGoalRef.current[group.id] = goal.trim();
    try { window.localStorage.setItem("venus.groupRun", JSON.stringify({ groupId: group.id, at: Date.now() })); } catch { /* private mode */ }
    workStart(group.id, "The group is splitting the work…", "group");
    const lead = members[0];
    try {
      const refs = memberRefs(members);
      const mentions = parseGroupMentions(goal, refs);
      // picked from the @ menu counts too
      for (const [token, id] of Object.entries(pickedRef.current)) {
        if (goal.includes(token) && members.some((m) => m.id === id) && !mentions.ids.includes(id)) mentions.ids.push(id);
      }
      const history = groupTranscript((chatsRef.current.find((c) => c.id === group.id)?.messages ?? []).slice(0, -1));
      const unknown = unknownMentions(goal, refs);
      if (unknown.length && !mentions.everyone) {
        groupSay(group.id, lead, `ℹ️ ${unknown.map((u) => "@" + u).join(", ")} ${unknown.length === 1 ? "is" : "are"} not in this group, so ${unknown.length === 1 ? "that name was" : "those names were"} ignored. Members: ${members.map((m) => "@" + m.agentName).join(", ")}, or @everyone.`, "note");
      }
      let steps: GroupStep[];
      if (isSimpleGroupMessage(goal) && !mentions.ids.length && !mentions.everyone) {
        // greeting / tiny question: lead answers directly, no planner wait
        steps = [{ memberId: lead.id, task: `${goal}\n\n(Reply warmly and briefly as the group lead. Mention who is in the group only if it fits.)`, after: [], browser: false }];
      } else if (preferMemberId && members.some((m) => m.id === preferMemberId) && !mentions.ids.length && !mentions.everyone) {
        const m = members.find((x) => x.id === preferMemberId)!;
        steps = [{ memberId: m.id, task: goal, after: [], browser: needsBrowser(goal) }];
        groupSay(group.id, lead, `🎯 Task assigned to **${m.agentName}** (you replied to their message).`, "task");
      } else if (mentions.everyone) {
        steps = members.map((m) => ({
          memberId: m.id,
          task: `${goal}\n\n(@everyone: do YOUR part of this by your role — do not duplicate the others.)`,
          after: [], browser: needsBrowser(goal),
        }));
        groupSay(group.id, lead, `👥 **@everyone** — everyone is doing their own part, in parallel. Each agent on its own browser and tools.`, "task");
      } else if (mentions.ids.length) {
        steps = mentions.ids.map((id) => ({
          memberId: id,
          task: mentions.ids.length > 1 ? `${goal}\n\n(You were mentioned together with ${mentions.ids.filter((x) => x !== id).map((x) => members.find((m) => m.id === x)?.agentName).join(", ")} — do YOUR role's part, do not duplicate theirs.)` : goal,
          after: [], browser: needsBrowser(goal),
        }));
        const names = mentions.ids.map((id) => members.find((m) => m.id === id)?.agentName).join(", ");
        groupSay(group.id, lead, `🎯 Task assigned to **${names}**.`, "task");
      } else {
        // group decides owners: lead plans, validated against real members; fallback split if planner fails
        setMemberStatus(group.id, lead.id, "thinking");
        let planned: GroupStep[] = [];
        try {
          const roster = refs.map((r) => `- ${r.name}${r.role ? ` (${r.role})` : ""}`).join("\n");
          const raw = await Promise.race([
            callLLM(lead,
              "You plan group work. Reply with ONE JSON object only, no prose: {\"steps\":[{\"member\":\"Name\",\"task\":\"self-contained part\",\"after\":[step indexes it depends on],\"browser\":true/false}]}. " +
              "Rules: 1-7 steps, one owner per step, only members from the roster, independent steps have after:[], browser=true only for live websites/logins/lists/downloads. " +
              "A simple one-person job = 1 step. Never drop a part the owner listed. Keep the owner's language in tasks.",
              `GROUP: ${group.agentName}${group.groupGoal ? `\nSHARED GOAL: ${group.groupGoal}` : ""}\nMEMBERS:\n${roster}${history ? `\n\nRECENT GROUP CHAT:\n${history}` : ""}\n\nOWNER'S MESSAGE:\n${goal.slice(0, 3000)}`,
              [], "plan"),
            new Promise<string>((_, rej) => setTimeout(() => rej(new Error("slow planner")), 25_000)),
          ]);
          const i = raw.indexOf("{"), j = raw.lastIndexOf("}");
          if (i >= 0 && j > i) planned = cleanGroupSteps(JSON.parse(raw.slice(i, j + 1)), refs, goal);
        } catch { planned = []; }
        steps = planned.length ? planned : fallbackSteps(goal, refs);
        setMemberStatus(group.id, lead.id, "idle");
        if (steps.length > 1) {
          const plan = steps.map((s, i) => `${i + 1}. **${members.find((m) => m.id === s.memberId)?.agentName}** — ${s.task.split("\n")[0].slice(0, 110)}${s.browser ? " 🌐 (own browser)" : ""}`).join("\n");
          groupSay(group.id, lead, `🗂️ Work split:\n${plan}\n\nIndependent parts will run in parallel.`, "task");
        }
      }

      // execute: dependencies respected, independent steps concurrent,
      // one job per member at a time, browsers capped at 3 (FIFO, cancellable)
      const results: string[] = new Array(steps.length).fill("");
      const done = new Array(steps.length).fill(false);
      const gate = createBrowserGate(3);
      const memberBusy = new Set<string>();
      const stillMember = (id: string) => {
        const g = chatsRef.current.find((c) => c.id === group.id);
        const m = chatsRef.current.find((c) => c.id === id);
        return Boolean(g && (g.groupMembers ?? []).includes(id) && m && !m.archived);
      };
      const runStep = async (i: number): Promise<void> => {
        const step = steps[i];
        const member = members.find((m) => m.id === step.memberId) ?? lead;
        const depContext = step.after.length
          ? `Hand-off from earlier step(s):\n${step.after.map((d) => `- ${members.find((m) => m.id === steps[d].memberId)?.agentName}: ${results[d].slice(0, 1200)}`).join("\n")}`
          : "No dependency: start right away.";
        if (!stillMember(member.id)) {
          results[i] = `⚠️ ${member.agentName} is no longer in this group, so this part was skipped.`;
          done[i] = true;
          groupSay(group.id, lead, results[i], "note");
          return;
        }
        if (step.after.length) groupSay(group.id, member, `↪ Hand-off received — starting my part now.`, "handoff");
        const activeNames = [...new Set(steps.filter((_, k) => !done[k]).map((x) => members.find((m) => m.id === x.memberId)?.agentName))].join(", ");
        workSet(group.id, `Group working: ${activeNames}`, "group");
        let gotBrowser = false;
        if (step.browser && e2bKey) {
          setMemberStatus(group.id, member.id, "queued");
          gotBrowser = await gate.acquire(() => groupStopRef.current[group.id]);
          if (!gotBrowser) { results[i] = "Stopped by the owner."; done[i] = true; setMemberStatus(group.id, member.id, "idle"); return; }
        }
        const timeoutMs = step.browser ? 10 * 60_000 : 5 * 60_000;
        try {
          for (let attempt = 0; attempt < 2; attempt++) {
            const out = await Promise.race([
              runMemberStep(group, member, step, depContext, history),
              new Promise<string>((r) => setTimeout(() => r(`⚠️ ${member.agentName} took too long on this part (over ${Math.round(timeoutMs / 60000)} minutes) and was stopped so the group could finish. Ask again to retry this part.`), timeoutMs)),
            ]);
            results[i] = out;
            const transient = isFailedResult(out) && !groupStopRef.current[group.id] && !/declined|too long|no longer in this group/i.test(out);
            if (!transient || attempt === 1) break;
            groupSay(group.id, member, "↻ That attempt hit a snag — trying once more.", "note");
          }
          if (/took too long/.test(results[i])) handleStop(member.id);
        } finally {
          if (gotBrowser) gate.release();
          done[i] = true;
          setMemberStatus(group.id, member.id, groupStopRef.current[group.id] ? "idle" : isFailedResult(results[i]) ? "failed" : "done");
        }
        if (!groupStopRef.current[group.id]) groupSay(group.id, member, results[i], "result");
      };
      const pending = new Set(steps.map((_, i) => i));
      while (pending.size && !groupStopRef.current[group.id]) {
        const ready = [...pending].filter((i) => steps[i].after.every((d) => done[d]) && !memberBusy.has(steps[i].memberId));
        if (!ready.length) {
          // everything left waits on a busy member or a dependency: wait a beat
          if ([...pending].every((i) => !steps[i].after.every((d) => done[d]))) break; // cycle guard
          await new Promise((r) => setTimeout(r, 300));
          continue;
        }
        ready.forEach((i) => { pending.delete(i); memberBusy.add(steps[i].memberId); });
        await Promise.all(ready.map(async (i) => { try { await runStep(i); } finally { memberBusy.delete(steps[i].memberId); } }));
      }
      if (groupStopRef.current[group.id]) {
        groupSay(group.id, lead, "■ Stopped. The part that was finished is above — say the word and we will continue from there.", "report");
        return;
      }
      // lead synthesises ONE final answer with evidence
      setMemberStatus(group.id, lead.id, "thinking");
      workSet(group.id, `${lead.agentName} is writing the final answer…`, "group");
      let final = "";
      const failedIdx = steps.map((_, i) => i).filter((i) => isFailedResult(results[i]));
      if (steps.length === 1) final = ""; // the single result above IS the answer
      else if (failedIdx.length === steps.length) {
        final = `⚠️ The group could not finish this task — every part hit a problem (details above). Nothing was sent or changed on your behalf. Send it again, or give it to one agent with @name, and we will retry.`;
        groupSay(group.id, lead, final, "report");
      } else {
        try {
          final = await callLLM(lead,
            "You are the group lead writing ONE SHORT final message to the owner (the full member results are already above — do not repeat them). Owner's language. Outcome line first, then one line per member (name + concrete result/evidence/link exactly as reported), then anything failed or unfinished with the next step. If a part failed, say so plainly — never present failed work as done. Never invent facts not in the results. Max 12 lines.",
            `OWNER ASKED:\n${goal.slice(0, 2000)}\n\nMEMBER RESULTS:\n${steps.map((s, i) => `--- ${members.find((m) => m.id === s.memberId)?.agentName} ---\n${results[i].slice(0, 2500)}`).join("\n\n")}`,
            [], "report");
        } catch { final = ""; }
        if (isBlankReply(final)) {
          final = `${failedIdx.length ? "⚠️ Group work finished with problems" : "✅ Group work complete"}:\n\n${steps.map((s, i) => `**${members.find((m) => m.id === s.memberId)?.agentName}:** ${isFailedResult(results[i]) ? "could not finish this part (see above)" : results[i].slice(0, 300)}`).join("\n\n")}`;
        }
        groupSay(group.id, lead, final, "report");
      }
      setMemberStatus(group.id, lead.id, "done");
    } catch (err) {
      groupSay(group.id, lead, fallbackReply(goal, err instanceof Error && err.message.length <= 160 ? err.message : undefined), "report");
    } finally {
      groupBusyRef.current.delete(group.id);
      groupStopRef.current[group.id] = false;
      delete groupGoalRef.current[group.id];
      try { window.localStorage.removeItem("venus.groupRun"); } catch { /* private mode */ }
      workEnd(group.id, "group");
      setGroupStatus((cur) => {
        const mine = { ...(cur[group.id] ?? {}) };
        for (const m of members) if (mine[m.id] === "working" || mine[m.id] === "thinking" || mine[m.id] === "queued" || mine[m.id] === "waiting") mine[m.id] = "idle";
        return { ...cur, [group.id]: mine };
      });
    }
  }

  /** Stop a running group: every member's browser/tool work stops, group never goes silent. */
  function stopGroup(group: Chat) {
    groupStopRef.current[group.id] = true;
    for (const m of groupMembersOf(group)) handleStop(m.id);
  }

  async function applyMemoryCommand(chat: Chat, arg: string, quiet = false) {
    if (!user) return;
    const m = /^(add|forget)\s*\|\s*([\s\S]+)$/i.exec(arg);
    if (!m) return;
    const scope = { uid: user.uid, chatId: chat.id };
    if (m[1].toLowerCase() === "add") {
      const saved = await addMemory(scope, m[2]);
      if (saved && !quiet) say(chat.id, `🧠 Remembered (in this chat): ${saved.text}`);
    } else {
      const n = await forgetMemory(scope, m[2]);
      if (!quiet) say(chat.id, n ? `🧠 Forgot ${n} item${n > 1 ? "s" : ""} about “${m[2]}”.` : `I had nothing saved about “${m[2]}”.`);
    }
    await loadChatBrain(chat.id);
  }

  // ---- Skills from chat (saved for THIS chat only): URL, GitHub repo, "npx skills add ..." command or pasted text ----

  async function installSkillFrom(chat: Chat, input: string): Promise<{ names: string[]; message: string }> {
    if (!user) return { names: [], message: "" };
    try {
      const r = await readJson(await fetch("/api/skills/install", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ chatId: chat.id, input }) }));
      if (r.error) throw new Error(String(r.error));
      const names: string[] = Array.isArray(r.names) ? r.names.map(String) : [];
      const errors: string[] = Array.isArray(r.errors) ? r.errors.map(String) : [];
      await loadChatBrain(chat.id);
      const problems = errors.length ? `\n\n⚠️ Problems:\n${errors.map((e) => `- ${e}`).join("\n")}` : "";
      return {
        names,
        message: names.length
          ? `🧩 Skill installed for this chat: **${names.join(", ")}**. I will use it automatically whenever a job fits it (manage it on the [Skills page](/skills?chat=${chat.id})).${problems}`
          : `⚠️ I could not install that skill.${problems}`,
      };
    } catch (e) {
      return { names: [], message: `⚠️ ${friendlyErrorText(e, "Skill install failed.")}` };
    }
  }

  async function runCommands(cmds: Cmd[], chat: Chat) {
    for (const c of cmds) {
      if (c.cmd === "skill" && c.arg) say(chat.id, (await installSkillFrom(chat, c.arg)).message);
      else if (c.cmd === "memory" && c.arg) await applyMemoryCommand(chat, c.arg);
    }
  }

  /** Sends the meeting bot. The server posts the steps in this chat (on its way, lobby, in the call, failed + reason) and the status bar shows them. */
  async function joinMeetingFromChat(chat: Chat, url: string) {
    if (!user) return;
    workStart(chat.id, "Sending the meeting bot…", "chat");
    try {
      const res = await fetch("/api/meetings", { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + (await user.getIdToken()) }, body: JSON.stringify({ uid: user.uid, chatId: chat.id, action: "join", url }) });
      const d = await res.json().catch(() => ({}));
      if (!res.ok || d.ok === false) say(chat.id, `⚠️ The meeting bot could not be sent. ${friendlyErrorText(d.error ?? "", "Please try again in a moment.")}`);
    } catch (err) { say(chat.id, `⚠️ The meeting bot could not be sent: ${friendlyErrorText(err, "no connection")}`); }
    finally { workEnd(chat.id, "chat"); }
  }

  /** Acts on what the "understand first" step decided. Work only starts when the user really asked for it. */
  async function routeIntent(chat: Chat, u: Understanding, text: string) {
    if (!user) return;
    const task = u.task || text;
    const ack = (fallback: string) => say(chat.id, u.reply || fallback);
    switch (u.intent) {
      case "set_role":
        await setRole({ uid: user.uid, chatId: chat.id }, u.role || text);
        await loadChatBrain(chat.id);
        return ack("Understood — I will act in that role from now on. What is the first thing you want me to handle?");
      case "assemble":
        return say(chat.id, "There is no team system anymore — I work on my own. To have agents work together, **drag** my buddy onto another buddy in the list to create a group, then give the group a task.");
      case "clarify": return ack("Can you tell me a little more about what exactly you want me to do?");
      case "remember": await applyMemoryCommand(chat, `add|${task}`); return ack("Noted — I will remember that.");
      case "forget": return void (await applyMemoryCommand(chat, `forget|${task}`));
      case "pc":
        if (!e2bKey) return say(chat.id, "That needs a computer you can watch. Add your E2B key under API keys first.");
        ack("On it — opening the computer. You can watch it work in the panel."); void runPcTask(chat, task, false); return;
      case "team":
        // no auto-team: the agent plans and does the steps itself (computer when live sites are needed)
        if (e2bKey && needsBrowser(task)) { ack("On it — planning the steps and doing it on the computer."); void runPcTask(chat, task, false); return; }
        ack("On it — planning the steps and doing it myself."); return;
    }
  }

  async function handleAttachFiles(files: File[]) {
    if (!activeChat) return;
    const chatId = activeChat.id;
    const picked = files.slice(0, Math.max(0, MAX_ATTACH_FILES - attach.length));
    if (files.length > picked.length) setPcMessage(`You can attach up to ${MAX_ATTACH_FILES} files in one message.`, chatId);
    const attachPlan = user ? (await fetchAccess(user.uid).catch(() => null))?.plan ?? "free" : "free";
    for (const f of picked) {
      const a = await localAttachment(f, attachPlan);
      setAttach((cur) => [...cur, a]);
      if (a.status !== "uploading") continue;
      const patch = (p: Partial<Attachment>) => setAttach((cur) => cur.map((x) => (x.id === a.id ? { ...x, ...p } : x)));
      void uploadAttachment(f, chatId, (pr) => patch({ progress: pr }))
        .then((realId) => patch({ id: realId, status: "ready", progress: 1 }))
        .catch((e) => patch({ status: "error", error: friendlyErrorText(e, "Upload failed.") }));
    }
  }

  // ---- Chat ----

  function handleSend(e: React.FormEvent) {
    e.preventDefault();
    void submitText(draft.trim() || (attach.some((a) => a.status === "ready") ? "Please look at the attached file(s): tell me what they are and what is in them." : ""), true);
  }

  /** Used by the composer AND by the two suggestion buttons under every reply. */
  // other parts of the app (the Apps panel "Fix it" button) can send a message into the open chat
  const sendRef = useRef<(t: string, cid?: string) => void>(() => {});
  sendRef.current = (t, cid) => { if (cid && cid !== activeChat?.id) return; void submitText(t); };
  useEffect(() => {
    const on = (e: Event) => { const d = (e as CustomEvent<{ chatId?: string; text?: string }>).detail; if (d?.text) sendRef.current(d.text, d.chatId); };
    window.addEventListener("venus:send-chat", on);
    return () => window.removeEventListener("venus:send-chat", on);
  }, []);

  async function submitText(text: string, fromComposer = false) {
    if (!text.trim() || !user || !activeChat) return;
    if (text.length > MAX_CHAT_MESSAGE_CHARS) {
      // never silently cut a long instruction (the end often carries the important part),
      // and never lose it either: the draft stays in the box
      toast(`That message is too long (${text.length.toLocaleString()} characters). The limit is ${MAX_CHAT_MESSAGE_CHARS.toLocaleString()} — split it into two messages or attach it as a file.`);
      return;
    }
    const chatId = activeChat.id;
    // cloud job running + a bare "stop": stop that job at once, never queue it as a new task
    if (bridgeConfigured() && cloudJobRef.current[chatId] && /^\s*(ruko|ruk\s*jao|stop|band\s*karo|bas\s*karo)\s*[.!]?\s*$/i.test(text)) {
      appendMessages(chatId, [{ role: "user", content: text, at: Date.now() }]);
      if (fromComposer) setDraft("");
      void stopJob(cloudJobRef.current[chatId]).catch(() => toast("Stop could not be sent. Please try again."));
      return;
    }
    // group running + "ruko/stop": stop every member at once (never queued behind the run)
    if (isGroupChat(activeChat) && groupBusyRef.current.has(chatId) && /^\s*(ruko|ruk\s*jao|stop|band\s*karo|bas\s*karo)\b/i.test(text)) {
      appendMessages(chatId, [{ role: "user", content: text, at: Date.now() }]);
      if (fromComposer) setDraft("");
      stopGroup(activeChat);
      return;
    }
    // group running + a new instruction: REDIRECT at once (stop old round, start new),
    // never queue it behind a long run. runGroup dedupes an identical re-send.
    if (isGroupChat(activeChat) && groupBusyRef.current.has(chatId)) {
      appendMessages(chatId, [{ role: "user", content: text, at: Date.now() }]);
      if (fromComposer) { setDraft(""); setAttach([]); setReplyTo(null); }
      void runGroup(activeChat, text);
      return;
    }
    // one submit per chat at a time, taken synchronously: a double-click, Enter + click, or a
    // suggestion tapped twice cannot start the same command twice, and another chat stays usable
    if (submitLockRef.current.has(chatId)) {
      // a second message while the first is still being sent is QUEUED, never silently dropped
      const q = submitQueueRef.current.get(chatId) ?? [];
      q.push(text); submitQueueRef.current.set(chatId, q);
      toast("Your first message is on its way — this one is queued and will be sent automatically.");
      if (fromComposer) setDraft("");
      return;
    }
    submitLockRef.current.add(chatId);
    setSendingFor(chatId, true);
    try {
      await submitTextInner(text, fromComposer);
    } finally {
      submitLockRef.current.delete(chatId);
      setSendingFor(chatId, false);
      setStreamingFor(chatId, false);
      const q = submitQueueRef.current.get(chatId) ?? [];
      const next = q.shift();
      if (q.length) submitQueueRef.current.set(chatId, q); else submitQueueRef.current.delete(chatId);
      if (next) void submitText(next);
    }
  }

  async function submitTextInner(text: string, fromComposer: boolean) {
    if (!user || !activeChat) return;
    const chat = activeChat;
    const requestId = `req_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
    // only a message typed in the box carries the reply target, the attachments and the draft:
    // a suggestion / retry tap must not swallow what the owner is in the middle of typing
    const reply = fromComposer ? replyTo : null;
    const team = /^\/(?:team|group)(?:\s+([\s\S]+))?/i.exec(text);
    const recipe = /^\/recipe(?:\s+([\s\S]*))?$/i.exec(text);
    const forget = /^\/forget\s+([\s\S]+)/i.exec(text);
    const remember = /^\/remember\s+([\s\S]+)/i.exec(text) ?? /^(?:please\s+)?remember(?:\s+that)?[:\s]+([\s\S]{3,})/i.exec(text);
    const cIntent = connectIntent(text); // "connect canva": handled by code (below), works in the middle of other work
    const slash = Boolean(team || recipe);
    const analysis = e2bKey && !slash ? analyzePcMessage(text) : { pureCommand: null, compound: false, stopAfter: false };
    const key = apiKeys[chat.provider];
    if (!analysis.pureCommand && !forget && !remember && !recipe && !cIntent && !key && !bridgeConfigured()) { openSettings("keys"); return; }

    const files = slash || !fromComposer ? [] : attach.filter((a) => a.status === "ready");
    const payload = text + attachmentBlock(files);
    const vision = files.find((a) => a.vision)?.vision;
    files.forEach((a) => rememberPreview(a.id, a.preview)); // the thumbnail stays visible in the sent message
    if (fromComposer) attach.filter((a) => a.status !== "ready" || slash).forEach(revokePreview);
    turnThread.current[chat.id] = threadSelRef.current[chat.id] ?? MAIN;
    // remember this turn until it finishes: if the owner switches page/chat mid-work and
    // comes back, an unfinished turn is resumed on the server instead of being lost.
    try { localStorage.setItem(PENDING_TURN_KEY, serializePendingTurn({ chatId: chat.id, text, at: Date.now(), requestId })); } catch { /* private mode */ }
    appendMessages(chat.id, [{ role: "user", content: payload, at: Date.now(), ...(reply ? { replyTo: reply } : {}) }]);
    if (fromComposer) { setDraft(""); setAttach([]); setReplyTo(null); }

    // the reply the owner pointed at travels with the task into chat, computer and the group
    const replyCtx = reply
      ? `\n\nREPLY CONTEXT: the owner is replying to THIS exact earlier message (they swiped it or used its reply option). Words like "this", "it", "that" and "the above" refer to it. Answer about it and act on it:\n"""\n${reply.preview}\n"""`
      : "";

    // An agent is ALONE until the owner makes a group: no other agent's context is
    // injected into a single chat (Main included). Inside a group, runGroup handles
    // @mentions and hand-offs between the real members.
    const extra = replyCtx;
    // private download links for the attached files travel with a task for the computer (never stored in the chat)
    let fileLinks = "";
    const attIds = attachmentIdsIn(payload);
    if (attIds.length) {
      const links = await attachmentLinks(chat.id, attIds);
      if (links.length) fileLinks = `\n\nATTACHED FILES (private download links, valid 6 hours; on the computer: curl -L -o "<name>" "<link>"):\n${links.map((l) => `- ${l.name}: ${l.url}`).join("\n")}`;
    }
    const taskExtra = extra + fileLinks;

    // explicit commands: the user chose them, no guessing. They are not resumed as a server
    // task after a refresh — a recipe/group already started, and "/forget …" is not a task.
    if (recipe) { clearPendingTurn(chat.id); void runRecipeCmd(chat, recipe[1] ?? ""); return; }
    if (team) {
      clearPendingTurn(chat.id);
      if (isGroupChat(chat)) { void runGroup(chat, (team[1] ?? "").trim() || text); }
      else say(chat.id, "There is no team system anymore — I work on my own. To create a **group**, drag my buddy onto another buddy in the list (or use the New Group button above), then give the group a task. Each agent works with its own browser.");
      return;
    }
    // group chat: the group brain owns the message (@member / @everyone / group decides)
    if (isGroupChat(chat)) {
      clearPendingTurn(chat.id);
      const repliedMsg = reply ? chat.messages.find((m) => m.at === reply.at) : undefined;
      await runGroup(chat, text + taskExtra, repliedMsg?.from?.chatId);
      return;
    }
    if (forget) { clearPendingTurn(chat.id); await applyMemoryCommand(chat, `forget|${forget[1].trim()}`); return; }
    if (remember) { clearPendingTurn(chat.id); await applyMemoryCommand(chat, `add|${remember[1].trim()}`); return; }
    let connectHint = "";
    if (cIntent) {
      const done = await runConnectCommand(chat, cIntent);
      if (done.handled) { clearPendingTurn(chat.id); delete turnThread.current[chat.id]; return; }
      connectHint = done.hint; // it could not finish alone: the agent takes over with the reason
    }

    // a meeting link with an order to join is ALWAYS the meeting bot (MeetingBaaS): never the cloud browser, never a guess of the "understand" step
    const joinLink = meetingJoinRequest(text);
    if (joinLink) { clearPendingTurn(chat.id); await joinMeetingFromChat(chat, joinLink.url); return; }

    if (analysis.pureCommand) {
      clearPendingTurn(chat.id);
      let replyText: string;
      try {
        if (analysis.pureCommand === "start") {
          const id = await startOrResumePc(chat.id);
          replyText = id ? "✅ Computer is on — its screen is in the panel." : `⚠️ ${friendlyErrorText(sessionsRef.current[chat.id]?.error ?? "", "The computer is asleep. Wake it up and it continues where it stopped.")}`;
        } else {
          const r = await pausePc(chat.id);
          replyText = r.ok ? (sandboxRef.current[chat.id] ? "✅ Computer turned off. Files, apps and logins are saved — turn it on again and it continues where it stopped." : "✅ This chat's computer is already off or expired.") : `⚠️ ${friendlyErrorText(r.error ?? "", "Could not turn the computer off.")}`;
        }
      } catch (err) { replyText = `⚠️ ${friendlyErrorText(err, "Something went wrong.")}`; }
      say(chat.id, replyText);
      return;
    }

    let extraSystem = "";
    if (looksLikeSkillInstall(text)) {
      const r = await installSkillFrom(chat, text);
      say(chat.id, r.message);
      if (r.names.length) extraSystem = `\n\nThe user just installed the skill(s): ${r.names.join(", ")}. Acknowledge briefly and carry out any remaining part of the request using the skill.`;
      if (text.replace(/https?:\/\/\S+/g, "").length < 90) { clearPendingTurn(chat.id); return; }
    }
    extraSystem += extra + connectHint;
    {
      const now = chatsRef.current.find((c) => c.id === chat.id);
      if (now) extraSystem += otherThreadsBrief(now, turnThread.current[chat.id] ?? threadSelRef.current[chat.id] ?? MAIN);
    }
    // the owner's connected services: say so on EVERY message, so the agent uses them where they fit (and never forgets them in a long chat)
    const liveSvc = Object.keys(chatsRef.current.find((c) => c.id === chat.id)?.connectors ?? {}).filter((k) => k.startsWith("composio:")).map((k) => k.slice(9));
    if (liveSvc.length) extraSystem += `\n\nCONNECTED APPS (chosen by the owner, via Composio): ${liveSvc.join(", ")}. When a task fits one of them, use ITS tools (the composio_* groups in your tool list, or composio.search then composio.run) before web.read or the cloud browser.`;

    // the user switched on Computer mode: that is an explicit order
    if (e2bKey && computerMode) {
      say(chat.id, "On it — opening the computer. You can watch it work in the panel.");
      void runPcTask(chat, text + taskExtra, false);
      return;
    }

    // CLOUD QUEUE (bridge configured): the job runs in the user's E2B sandbox
    // and keeps going with the app closed. Progress, the approval card and
    // Stop live in CloudJobDock; the result is appended to this chat by the
    // agent. Gate refusals (trial-only, limits) are calm answers shown here —
    // never a reason to run the same work around them. Bridge NOT configured:
    // this branch never runs and the existing path below is untouched.
    if (shouldUseCloudJob({ bridgeConfigured: bridgeConfigured(), isGroup: isGroupChat(chat), hasVision: Boolean(vision), computerMode })) {
      try {
        if (!brains.current[chat.id]) await loadChatBrain(chat.id);
        const prompt = (text + fileLinks + extraSystem + brainPrompt(brainOf(chat.id), text)).slice(0, 32_000);
        const out = await enqueueJob({
          chatId: chat.id, prompt, agentId: chat.id,
          idempotencyKey: `${chat.id}:${requestId}`,
          modelProvider: chat.provider, model: powerModel(power, chat.provider, chat.model),
        });
        cloudJobRef.current[chat.id] = out.jobId;
        setCloudJobByChat((cur) => ({ ...cur, [chat.id]: out.jobId }));
        try { localStorage.setItem(`venus.cloudJob.${chat.id}`, out.jobId); } catch { /* private mode */ }
        clearPendingTurn(chat.id); // the job document is the durable record now
      } catch (err) {
        clearPendingTurn(chat.id);
        const message = err instanceof CloudAgentUnavailable
          ? err.message
          : friendlyErrorText(err, "Your agent could not be started right now. Please try again in a moment.");
        say(chat.id, `⚠️ ${message}`);
      }
      return;
    }

    let cmds: Cmd[] = [];
    let placeholderAt: number | undefined;
    workStart(chat.id, "Checking tools and memory…", "chat");
    try {
      if (!brains.current[chat.id]) await loadChatBrain(chat.id);
      const history = threadMsgs(chat.id).map((m) => ({ role: m.role, content: histText(m) }));
      const specs = await loadTools(chat);
      const planNote = await openPlanNote(chat);

      // Adding a file to a GitHub repo is not coding: skip "understand" (it could pick the computer) and answer with tools.
      const repoFile = repoFileIntent(text);
      let extraRepo = "";
      let strategyNote = "";
      if (repoFile) {
        workSet(chat.id, "Checking whether the repo is cloned…", "chat");
        extraRepo = await repoHint(chat);
      } else {
        // 1) UNDERSTAND FIRST (with the chat's own model, so it cannot fail because of a helper model)
        workSet(chat.id, "Understanding what you want…", "chat");
        const recent = history.slice(0, -1);
        const u = await understand((s, p) => callLLM(chat, s, p, [], "act"), {
          text,
          recent: reply ? [...recent, { role: "assistant" as const, content: `(The owner is replying to THIS exact message of yours: "${reply.preview}")` }] : recent,
          role: roleOf(chat.id), tools: specs.map((s) => s.name), hasComputer: Boolean(e2bKey),
        });
        // 1b) STRATEGY: compare every route (tools, connected services, computer ...) and pick the best, most checkable one
        const plan = strategize(text, specs, { hasComputer: Boolean(e2bKey) });
        if (u.intent === "pc" && !forcePc(text, specs.map((s) => s.name)) && preferLighter(plan, "pc")) { u.intent = "chat"; u.why = `strategy: ${plan.primary.label} is better than the computer`; }
        if (u.intent === "chat") strategyNote = strategyPrompt(plan);
        traceOf(chat.id)?.add("intent", `${u.intent}: ${u.why}`);
        traceOf(chat.id)?.add("strategy", `${plan.primary.id} (${plan.primary.score}) accuracy=${plan.profile.accuracy}; fallbacks: ${plan.fallbacks.map((f) => f.id).join(",")}`);
        workSet(chat.id, `Understood: ${INTENT_LABEL[u.intent] ?? u.intent}${u.why.startsWith("keyword") ? " (from a keyword)" : ""}`, "chat");
        if (u.intent !== "chat") {
          // the mentioned agents' work and the reply the owner pointed at travel with the task
          if (taskExtra && ["pc", "code", "video"].includes(u.intent)) u.task = (u.task || text) + taskExtra;
          await routeIntent(chat, u, text);
          return;
        }
      }

      // 2) SERVER FIRST: the work runs on the server, so switching to Memory, another chat
      // or closing the tab never stops it and the run bar comes back by itself (AgentDock).
      // Only a photo question stays in the browser (the server run cannot see the picture).
      // If the server cannot take it, the browser loop below runs exactly as before.
      if (!vision && serverAgentOn()) {
        const task = text + extra + strategyNote + brainPrompt(brainOf(chat.id), text);
        if (await handOverToServer(chat, task, requestId)) return;
      }

      // 3) Browser fallback: streaming answer with the connected tools available
      const fr = await fountBegin(chat.id, text, chat.model, chat.provider); // FOUNT: never throws, empty when off
      const system =
        `You are ${chat.agentName}, an AI teammate working inside AgenticVenus. Be direct and useful, and focus on getting real work done for the person you're talking to.` +
        brainPrompt(brainOf(chat.id), text) + planNote + MEMORY_PROMPT + toolPrompt(fr.narrow(specs)) + extraSystem + extraRepo + strategyNote + SUGGEST_PROMPT + ARTIFACT_PROMPT + powerPrompt(power);
      const base = chatsRef.current.find((c) => c.id === chat.id)?.messages ?? [];
      const at = uniqueMessageTimes(base, [{ at: Date.now() }])[0].at;
      placeholderAt = at;
      const userPrompt = (history.pop()?.content ?? text) + fr.block; // FOUNT note rides on the user turn so the cached system prompt stays identical

      workSet(chat.id, "Writing the answer…", "chat");
      setStreamingFor(chat.id, true);
      // the streaming draft is one placeholder message, updated in place: a message that arrives
      // meanwhile (server card, another tab) is never erased by the next streamed chunk
      const showPlaceholder = (content: string) => {
        const cur = chatsRef.current.find((c) => c.id === chat.id)?.messages ?? [];
        const draftMsg: ChatMessage = { role: "assistant", content, at, ...tagOf(chat.id) };
        patchChat(chat.id, { messages: cur.some((m) => m.at === at) ? cur.map((m) => (m.at === at ? draftMsg : m)) : [...cur, draftMsg] });
      };
      const showText = (t: string) => showPlaceholder(t.replace(/\[\[[\s\S]*$/, "").trim() || "…");
      let replyOut: string;
      try { replyOut = await streamLLM(chat, system, userPrompt, history, showText, vision); }
      catch (e) {
        if (!vision) throw e;
        // this model cannot look at pictures: carry on without the picture and say so
        replyOut = await streamLLM(chat, system, `${userPrompt}\n(The photo could not be shown to this model. Say so, and work from the file name and the owner's words.)`, history, showText);
      }

      // The first answer asks for tools: that is real work. It continues on the server (it survives a closed tab, can ask for approval,
      // secrets and screen control, and shows its answer as it is written). Switched off or unreachable: the loop below runs in the browser as before.
      if (serverAgentOn() && extractToolCalls(replyOut).calls.length > 0 && (await handOverToServer(chat, text + extra + strategyNote, requestId, at))) return;

      let convo: Array<{ role: "user" | "assistant"; content: string }> = [...history, { role: "user", content: userPrompt }];
      let tainted = false;
      let planActive = planNote.length > 0;
      let gates = 0;
      const ran: RunCall[] = []; // the tools that really ran: they become the logo chips under the answer
      // keeps long jobs inside the model's memory: old steps are dropped, the saved plan + latest results stay
      const compact = (list: typeof convo): typeof convo => {
        if (list.length <= 26) return list;
        let s = list.length - 16;
        if (list[s].role === "user") s++;
        return [{ role: "user", content: "(earlier steps were trimmed: rely on the plan and on the results below)" }, ...list.slice(s)];
      };
      for (let round = 0; round < 40; round++) {
        const tc = extractToolCalls(replyOut);
        if (!tc.calls.length) {
          // the agent wants to stop: if its checklist still has open steps, send it back to work
          if (!planActive || gates >= 6) break;
          const st = await execTool(chat, "plan.status", {}, tainted);
          if (!/PLAN OPEN:\s*\d+/.test(st.text)) break;
          gates++;
          workSet(chat.id, "Finishing the remaining work…", "chat");
          const nudge = `NOT FINISHED. Your plan still has open steps:\n${st.text}\n\nDo the next open step NOW with the right tool, then call plan.done with proof from the tool result. If a step fails, try another route first; only if truly impossible mark it done with note "skipped: reason". If the owner changed the subject, call plan.clear. Do not give the final answer until every step is done or explicitly skipped.`;
          const before = replyOut;
          replyOut = await callLLM(chat, system, nudge, [...convo, { role: "assistant", content: before }]);
          convo = compact([...convo, { role: "assistant", content: before }, { role: "user", content: nudge }]);
          continue;
        }
        const results: string[] = [];
        for (const c of tc.calls.slice(0, 8)) {
          if (c.name.startsWith("plan.")) planActive = true;
          showPlaceholder(`🔧 Using ${c.name}…`);
          workSet(chat.id, `🔧 Running ${c.name}…`, "chat");
          const t = await execTool(chat, c.name, c.args, tainted);
          fr.tool(c.name, !/^(ERROR:|The user declined)/.test(t.text), t.text);
          ran.push({ name: c.name, input: c.args as Record<string, unknown>, ok: !/^(ERROR:|The user declined)/.test(t.text), text: t.text });
          if (t.flagged) tainted = true;
          results.push(`### ${c.name}\n${t.text}`);
        }
        workSet(chat.id, "Reading the tool result to plan the next step…", "chat");
        const resultsMsg = `TOOL RESULTS:\n${results.join("\n\n")}\n\nCheck: is the owner's WHOLE request done and confirmed by these results? If not, or if a tool failed or returned nothing useful, do NOT stop: fix the arguments and retry, or use a different tool or route, and continue now. If you have a plan, call plan.done for the steps these results confirm. Answer only when everything is done and proven, or when you are truly blocked (then say exactly what is blocked, what you tried, and what you need from the owner).`;
        const prev = replyOut;
        replyOut = await callLLM(chat, system, resultsMsg, [...convo, { role: "assistant", content: prev }]);
        convo = compact([...convo, { role: "assistant", content: prev }, { role: "user", content: resultsMsg }]);
      }
      if (planActive) {
        const st = await execTool(chat, "plan.status", {}, tainted);
        if (/PLAN OPEN:\s*\d+/.test(st.text)) replyOut = `${extractToolCalls(replyOut).clean}\n\n⏸️ Some steps are still open. Say "continue" and I will pick up where I stopped.`;
      }

      let parsed = extractCommands(extractToolCalls(replyOut).clean);
      if (isBlankReply(parsed.clean) && !ran.length) {
        // empty / tool-only answer: one direct-answer retry, then the honest fallback — never silence
        try {
          const retry = await callLLM(chat, system, "Your last reply was empty. Answer the owner's latest message NOW in plain words, in the owner's language, with no tool calls.", convo);
          if (!isBlankReply(retry)) parsed = extractCommands(extractToolCalls(retry).clean);
        } catch { /* fallback below */ }
      }
      cmds = parsed.cmds.filter((c) => c.cmd === "memory" || c.cmd === "skill"); // chat can never start heavy work by itself
      const body = embedConnectCards(attachRunBlock(ensureReply(parsed.clean || (cmds.length ? "Done." : ""), text), ran), chat.id);
      if (splitSuggestions(body).next.length) say(chat.id, body);
      else await sayNext(chat, body); // the model forgot the next-step line: a fast model writes it
      void fr.end({ summary: body, verify: (task, summary, evidence) => verifyResult((s, p) => callLLM(chat, s, p, [], "verify"), { task, summary, evidence }) });
      // quietly learn about the owner from this message (profile memory)
      void fetch("/api/learn", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ chatId: chat.id, user: text, reply: plainRich(body).slice(0, 1500) }) }).then(() => loadChatBrain(chat.id)).catch(() => {});
    } catch (err) {
      const msg = friendlyErrorText(err, "");
      say(chat.id, fallbackReply(text, msg && msg.length <= 160 && !/\b(at |Error:|stack|undefined|null)\b/.test(msg) ? msg : undefined));
    } finally {
      // the streamed draft was only a placeholder: the real answer (or the error) replaces it
      if (placeholderAt !== undefined) {
        const cur = chatsRef.current.find((c) => c.id === chat.id)?.messages ?? [];
        if (cur.some((m) => m.at === placeholderAt)) patchChat(chat.id, { messages: cur.filter((m) => m.at !== placeholderAt) });
      }
      workEnd(chat.id, "chat");
    }
    if (cmds.length > 0) void runCommands(cmds, chat);
  }

  function handleRunPcTask(task: string) { if (activeChat) void runPcTask(activeChat, task, true); }

  /** Panel input while a task runs: redirect the agent mid-task instead of hitting the "already running" block. */
  async function handleRedirectPcTask(text: string) {
    const chat = activeChat;
    const t = text.trim();
    if (!chat || !t || !user || !e2bKey) return;
    const job = pcJobRef.current[chat.id];
    if (!runningRef.current[chat.id]) { void runPcTask(chat, t, true); return; } // job just ended: treat it as the next task
    if (!job) { setPcMessage("The agent is still starting — try that redirect again in a moment.", chat.id); return; }
    try {
      await redirectPcJob({ uid: user.uid, token: () => user.getIdToken(), e2bKey }, job.sandboxId, job.jobId, t);
      pushStep(chat.id, `↪ Redirect sent: ${t.slice(0, 300)}`);
    } catch (e) {
      const m = `⚠️ Could not redirect the agent: ${friendlyErrorText(e, "unknown error")}`;
      setPcMessage(m, chat.id); pushStep(chat.id, m);
    }
  }

  // ---- Routines ----

  async function handleCreateRoutine(input: { name: string; instructions: string; everyMinutes: number; startAt: number }) {
    if (!user || !activeChat) return;
    const routine = await createRoutine(user.uid, { chatId: activeChat.id, ...input });
    setRoutines((prev) => [...prev, routine]); setRoutinePrefill(null);
  }
  function handleToggleRoutine(id: string, enabled: boolean) {
    if (!user) return;
    setRoutines((prev) => prev.map((r) => (r.id === id ? { ...r, enabled } : r)));
    setRoutineEnabled(user.uid, id, enabled);
  }
  function handleDeleteRoutine(id: string) { if (!user) return; setRoutines((prev) => prev.filter((r) => r.id !== id)); deleteRoutine(user.uid, id); }
  async function handleRunRoutineNow(routine: Routine) {
    if (!user || !activeChat) return;
    if (!apiKeys[activeChat.provider]) { openSettings("keys"); return; }
    setRunningRoutineId(routine.id);
    try {
      const replyText = await callLLM(activeChat, "", routine.instructions);
      // a routine keeps its own conversation ("🔁 name"), so its runs never fill the main chat
      const rTitle = `🔁 ${routine.name}`.slice(0, 60);
      let rt = (activeChat.threads ?? []).find((t) => t.title === rTitle);
      if (!rt) {
        rt = { id: newThreadId(), title: rTitle, at: Date.now() };
        const threads = [...(activeChat.threads ?? []), rt];
        patchChat(activeChat.id, { threads });
        updateChatThreads(user.uid, activeChat.id, threads).catch(() => {});
      }
      appendMessages(activeChat.id, [{ role: "user", content: `🔁 Routine: ${routine.name}`, at: Date.now(), thread: rt.id }, { role: "assistant", content: replyText, at: Date.now(), thread: rt.id }]);
      await recordManualRun(user.uid, routine.id, replyText);
      setRoutines((prev) => prev.map((r) => (r.id === routine.id ? { ...r, lastRunAt: Date.now(), lastResult: replyText.slice(0, 200) } : r)));
    } catch (err) {
      const message = friendlyErrorText(err, "Routine run failed.");
      await recordManualRun(user.uid, routine.id, `⚠️ ${message}`);
      setRoutines((prev) => prev.map((r) => (r.id === routine.id ? { ...r, lastRunAt: Date.now(), lastResult: `⚠️ ${message}` } : r)));
    } finally { setRunningRoutineId(null); }
  }

  if (authLoading || !user) return <LoadingScreen />;

  // group: the browser panel shows ONE member's own browser at a time (tabs switch members)
  const activeGroup = activeChat && isGroupChat(activeChat) ? activeChat : null;
  const activeMembers = activeGroup ? groupMembersOf(activeGroup) : [];
  const pcChat = activeGroup
    ? activeMembers.find((m) => m.id === pcMemberId) ?? activeMembers.find((m) => sessions[m.id]?.running) ?? activeMembers[0] ?? activeChat
    : activeChat;
  const session: PcSession = pcChat ? sessions[pcChat.id] ?? EMPTY_SESSION : EMPTY_SESSION;
  const activeSandboxId = pcChat?.pcSandboxId ?? null;
  const connectedNames = Object.keys(activeChat?.connectors ?? {}).filter((k) => !k.startsWith("auto:")).map((k) => (k.includes(":") ? k.replace(":", " · ") : k));
  const pcStatus = !activeSandboxId ? "no computer yet" : session.status === "paused" ? "off (saved)" : session.running ? "working" : session.status === "ready" ? "on" : session.status;
  const activeWork = activeChat ? work[activeChat.id] : undefined;
  const sending = activeChat ? Boolean(sendingByChat[activeChat.id]) : false;
  const streaming = activeChat ? Boolean(streamingByChat[activeChat.id]) : false;
  const pcMessage = pcNote && (!pcNote.chatId || pcNote.chatId === activeChat?.id) ? pcNote.text : null;
  const approval = approvalQueue[0] ?? null;
  // the blue square in the message box: shown while this chat's agent works, stops every kind of work in it
  const composerWorking = sending || Boolean(activeWork) || serverWorking || cloudWorking;
  const handleComposerStop = () => {
    if (!activeChat) return;
    if (activeWork || sending) handleStop(activeChat.id);
    serverStopRef.current?.();
    cloudStopRef.current?.();
  };

  return (
    <div className="av-app-shell flex w-full overflow-hidden bg-bg">
      <Sidebar loading={!chatsLoaded} chats={chats} activeId={activeId} onSelect={setActiveId} onNewChat={() => setNewChatOpen(true)} userLabel={user.email ?? "Account"} onOpenSettings={openSettings} onSignOut={() => signOut(auth)} onMoveChat={handleMoveChat} onRenameWorkspace={handleRenameWorkspace} onArchive={(id) => void handleArchive(id)} onMainChat={() => void handleMainChat()}
        onMergeChats={(dragId, targetId) => void handleMergeChats(dragId, targetId)}
        onCreateGroup={(ids, name) => void createGroup(ids, name)}
        groupStatus={groupStatus} />

      <div className="vs-stage flex min-w-0 flex-1" data-open={drawerOpen ? "true" : "false"}
        onClickCapture={(e) => {
          if (drawerOpen) { e.preventDefault(); e.stopPropagation(); closeDrawer(); return; }
          // links inside embedded surfaces stay in the workspace too
          const a = (e.target as HTMLElement).closest?.("a[href]") as HTMLAnchorElement | null;
          const href = a?.getAttribute("href") ?? "";
          const m = href.match(/^\/(home|library|planning|workflows|marketplace|usage|connectors)(\?|$)/);
          if (m) { e.preventDefault(); e.stopPropagation(); setWorkspaceView(m[1] as typeof workspaceView); }
          else if (href === "/dashboard") { e.preventDefault(); e.stopPropagation(); setWorkspaceView("chat"); }
        }}
        >
        <div className={`relative flex min-w-0 flex-1 flex-col ${drawerOpen ? "pointer-events-none" : ""} ${workspaceView !== "chat" ? "hidden" : ""}`}>
          {activeChat && (
            <ChatHeader
              name={activeChat.agentName} color={activeChat.agentColor}
              onIdentity={() => (activeGroup ? setGroupSheetOpen(true) : setIdentityOpen(true))}
              groupMembers={activeGroup ? activeMembers.map((m) => ({ id: m.id, color: avatarFor(m.id, m.agentColor), name: m.agentName })) : undefined}
              onGroup={activeGroup ? () => setGroupSheetOpen(true) : undefined}
              onSkills={() => router.push(`/skills?chat=${activeChat.id}`)} onRuns={() => router.push("/runs")} onVpassword={() => router.push(`/vpassword?chat=${activeChat.id}`)}
              onConnectors={() => setConnectorsOpen(true)} hasConnectors={connectedNames.length > 0}
              onRoutines={() => setRoutinesOpen(true)} hasRoutines={routines.some((r) => r.enabled)}
              onPc={handlePcClick} pcOpen={pcOpen} hasComputer={Boolean(activeSandboxId)} pcPaused={session.status === "paused"}
            />
          )}
          {loadError && chats.length > 0 && <div className="vw-note flex items-center justify-between gap-3 border-b border-line bg-panel px-6 py-2 text-xs text-muted"><span>{loadError}</span><button onClick={() => setReloadTick((n) => n + 1)} className="shrink-0 text-ink underline">Try again</button></div>}
          {pcMessage && <div className="vw-note flex items-center justify-between border-b border-line bg-panel px-6 py-2 text-xs text-muted">{friendlyErrorText(pcMessage)}<button onClick={() => setPcMessage(null)} className="text-faint hover:text-ink">Dismiss</button></div>}

          {!chatsLoaded ? (
            <div className="flex flex-1 flex-col items-center px-4 pt-[calc(var(--sat)+96px)] sm:px-6" role="status" aria-label="Loading your chats">
              <div className="w-full max-w-[820px] space-y-5" aria-hidden="true">
                <div className="h-16 w-[62%] animate-pulse rounded-[22px] bg-panel2" />
                <div className="ml-auto h-14 w-[48%] animate-pulse rounded-[22px] bg-panel2" />
                <div className="h-24 w-[74%] animate-pulse rounded-[22px] bg-panel2" />
              </div>
              <p className="mt-8 text-sm text-muted">Loading your chats…</p>
              {loadSlow && <><p className="mt-2 max-w-sm text-center text-xs leading-relaxed text-faint">This is taking longer than usual. Check your connection — your chats are safe, nothing is lost.</p><button onClick={() => setReloadTick((n) => n + 1)} className="mt-3 rounded-full border border-line px-4 py-1.5 text-xs text-ink hover:bg-panel2">Try again</button></>}
            </div>
          ) : loadError && chats.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
              <p className="max-w-md text-sm leading-relaxed text-ink">{loadError}</p>
              <button onClick={() => setReloadTick((n) => n + 1)} className="rounded-full bg-white px-5 py-2.5 text-sm font-medium text-bg hover:opacity-90">Try again</button>
            </div>
          ) : !hasAnyKey && !keysLoading && !bridgeConfigured() ? (
            <FirstKeyGate />
          ) : !activeChat ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
              <p className="text-sm text-ink">Pick a chat, or start a new one.</p>
              <button onClick={() => setNewChatOpen(true)} className="flex items-center gap-2 rounded-full bg-white px-4 py-2 text-sm font-medium text-bg hover:opacity-90"><Plus size={16} /> New chat</button>
            </div>
          ) : (
            <>
              {viewMessages.length === 0 ? (
                /* a brand-new chat: the start screen with the big message box (like Claude's new chat).
                   A login card still comes first in the chat, even with no messages yet. */
                <>
                  {!activeGroup && session.request && (
                    <div className="mx-auto w-full max-w-[820px] px-4 pt-4 sm:px-6"><RequestCard key={JSON.stringify(session.request)} request={session.request} onReply={(r) => handleReply(activeChat.id, r)} /></div>
                  )}
                  <NewChatScreen
                    agentName={activeChat.agentName} color={activeChat.agentColor}
                    role={roleOf(activeChat.id) || PRESET_AGENTS.find((a) => a.name === activeChat.agentName)?.role}
                    onIdentity={() => setIdentityOpen(true)} onFill={(t) => setDraft(t)}
                  >
                    <ChatComposer
                      variant="hero"
                      draft={draft} setDraft={setDraft} onSubmit={handleSend} sending={sending} agentName={activeChat.agentName}
                      working={composerWorking} onStop={handleComposerStop}
                      hasComputerKey={Boolean(e2bKey)} computerMode={computerMode} onToggleComputer={() => setComputerMode((v) => !v)}
                      attach={attach} onPickFiles={(f) => void handleAttachFiles(f)} onRemoveAttach={(id) => setAttach((cur) => { cur.filter((x) => x.id === id).forEach(revokePreview); return cur.filter((x) => x.id !== id); })}
                      mentionables={mentionables} onMention={(token, id) => { pickedRef.current[token] = id; }}
                      replyTo={replyTo} onClearReply={() => setReplyTo(null)}
                      chatId={activeChat.id} autoMode={autoMode} onToggleAuto={toggleAuto}
                      diveContext={diveContextFromChat({ agentName: activeChat.agentName, messages: activeChat.messages, draft })}
                      diveMembers={activeGroup ? activeMembers.map((m) => ({ id: m.id, name: m.agentName })) : undefined}
                      onDiveSummary={(text) => appendMessages(activeChat.id, [{ role: "assistant", content: text, at: Date.now() }])}
                      modelSlot={<ModelPicker variant="pill" provider={activeChat.provider} model={activeChat.model} apiKeys={apiKeys} onChange={handleModelChange} power={power} onPowerChange={handlePowerChange} />}
                    />
                  </NewChatScreen>
                </>
              ) : (
                <>
                  <div className="vw-scroll flex-1 overflow-y-auto px-4 py-6 sm:px-6">
                    <div className="mx-auto w-full max-w-[820px]">
                      <GateBanner uid={user!.uid} chatId={activeChat.id} name={activeChat.agentName} refreshKey={connectorsOpen} onConnect={() => setConnectorsOpen(true)} />
                      <ChatThread
                        key={`${activeChat.id}:${activeThread}`}
                        chatId={activeChat.id}
                        messages={viewMessages}
                        pending={sending && !streaming && !activeWork}
                        busy={sending || Boolean(activeWork)}
                        onSaveAsRoutine={(t) => { setRoutinePrefill(t); setRoutinesOpen(true); }}
                        onSuggest={(t) => void submitText(t)}
                        onReply={(preview, at) => setReplyTo({ at, preview })}
                        onReact={async (at, reaction) => {
                          const chatId = activeChat.id;
                          const before = chatsRef.current.find((c) => c.id === chatId)?.messages ?? [];
                          let touched = false;
                          const msgs = before.map((mm) => {
                            if (touched || mm.at !== at) return mm;
                            touched = true;
                            const copy = { ...mm };
                            if (reaction) copy.reaction = reaction; else delete copy.reaction;
                            return copy;
                          });
                          patchChat(chatId, { messages: msgs });
                          try {
                            // a transaction over the freshest chat: writing this screen's whole
                            // array back could erase a message that arrived meanwhile
                            if (!(await reactToMessage(user.uid, chatId, at, reaction))) throw new Error("not found");
                            return true;
                          } catch {
                            patchChat(chatId, { messages: before });
                            toast("That reaction could not be saved. Check your connection and try again.");
                            return false;
                          }
                        }}
                        onRetry={(t) => void submitText(t)}
                        onEdit={(t) => {
                          if (draft.trim() && draft !== t) { toast("You already have a message typed. Send or clear it first, then edit this one."); return; }
                          setDraft(t);
                        }}
                        replyingAt={replyTo?.at ?? null}
                        agentColor={activeChat.agentColor}
                      />
                      {/* secure login card IN THE CHAT FIRST, always (Prince, 23 Dec):
                          the browser panel only points here, never a second card.
                          It used to vanish from chat whenever the panel was open. */}
                      {!activeGroup && session.request && (
                        <div className="pt-3"><RequestCard key={JSON.stringify(session.request)} request={session.request} onReply={(r) => handleReply(activeChat.id, r)} /></div>
                      )}
                      {activeGroup && activeMembers.filter((m) => sessions[m.id]?.request).map((m) => (
                        <div key={m.id} className="pt-3">
                          <p className="mb-1 text-xs font-semibold text-muted">{m.agentName} needs your help (its own browser):</p>
                          <RequestCard request={sessions[m.id]!.request!} onReply={(r) => handleReply(m.id, r)} />
                        </div>
                      ))}
                      {/* while the agent works: only the small dark dots pill, bottom-left in the chat */}
                      {activeWork && <RunBar key={activeChat.id} work={activeWork} venusRun={null} codeRun={null} />}
                      {/* background agent: the same dots pill, plus its cards (approve / question / secret / take over) */}
                      <AgentDock uid={user.uid} chatId={activeChat.id} onDone={onServerRunDone} onWorkingChange={handleServerWorking} />
                      {/* cloud job (bridge configured): dots pill + live progress + approval card; absent = existing path only */}
                      {bridgeConfigured() && (
                        <CloudJobDock uid={user.uid} chatId={activeChat.id} knownJobId={cloudJobByChat[activeChat.id] ?? null} onWorkingChange={handleCloudWorking} onTerminal={handleCloudTerminal} />
                      )}
                    </div>
                  </div>
                  <ChatComposer
                    draft={draft} setDraft={setDraft} onSubmit={handleSend} sending={sending} agentName={activeChat.agentName}
                    working={composerWorking} onStop={handleComposerStop}
                    hasComputerKey={Boolean(e2bKey)} computerMode={computerMode} onToggleComputer={() => setComputerMode((v) => !v)}
                    attach={attach} onPickFiles={(f) => void handleAttachFiles(f)} onRemoveAttach={(id) => setAttach((cur) => { cur.filter((x) => x.id === id).forEach(revokePreview); return cur.filter((x) => x.id !== id); })}
                    mentionables={mentionables} onMention={(token, id) => { pickedRef.current[token] = id; }}
                    replyTo={replyTo} onClearReply={() => setReplyTo(null)}
                    chatId={activeChat.id} autoMode={autoMode} onToggleAuto={toggleAuto}
                    diveContext={diveContextFromChat({ agentName: activeChat.agentName, messages: activeChat.messages, draft })}
                    diveMembers={activeGroup ? activeMembers.map((m) => ({ id: m.id, name: m.agentName })) : undefined}
                    onDiveSummary={(text) => appendMessages(activeChat.id, [{ role: "assistant", content: text, at: Date.now() }])}
                    modelSlot={<ModelPicker variant="pill" provider={activeChat.provider} model={activeChat.model} apiKeys={apiKeys} onChange={handleModelChange} power={power} onPowerChange={handlePowerChange} />}
                  />
                </>
              )}
            </>
          )}
        </div>

        {artDock && activeChat && !pcOpen && (
          <ArtifactViewer key={artDock.k} docked versions={artDock.versions} start={artDock.start} chatId={artDock.chatId} ns={artDock.ns} autorun={artDock.autorun} onClose={() => setArtDock(null)} />
        )}
        {pcOpen && activeChat && pcChat && (
          <>
            <PcPanel
              headerSlot={activeGroup ? (
              <div className="grp-browser-tabs" role="tablist" aria-label="Members' browsers">
                {activeMembers.map((m) => {
                  const st = groupStatus[activeGroup.id]?.[m.id];
                  const running = sessions[m.id]?.running;
                  return (
                    <button key={m.id} type="button" role="tab" aria-selected={pcChat.id === m.id}
                      className={`grp-browser-tab press ${pcChat.id === m.id ? "on" : ""}`}
                      onClick={() => { setPcMemberId(m.id); const id = sandboxRef.current[m.id]; if (id && (sessionsRef.current[m.id]?.status ?? "idle") === "idle") void loadScreen(m.id, id); }}>
                      <BotAvatar color={avatarFor(m.id, m.agentColor)} size={22} working={Boolean(running)} />
                      <span className="grp-browser-tab-name">{m.agentName}</span>
                      <small>{running || st === "working" ? "working" : sessions[m.id]?.request ? "needs you" : m.pcSandboxId ? (m.pcPaused ? "asleep" : "browser ready") : "no browser yet"}</small>
                    </button>
                  );
                })}
              </div>
            ) : undefined}
              key={pcChat.id} chatId={pcChat.id} hasComputer={Boolean(activeSandboxId)} agentName={pcChat.agentName} agentColor={pcChat.agentColor} apiKey={e2bKey ?? undefined} sandboxId={activeSandboxId ?? undefined} status={session.status} error={session.error} screenUrl={session.screenUrl} viewKey={e2bKey}
              steps={session.steps} running={session.running} speed={pcSpeed[pcChat.id] ?? null} request={session.request} fullscreen={pcFullscreen} wide={focusMode}
              onClose={() => { setPcOpen(false); setPcFullscreen(false); }}
              onStart={() => void createPc(pcChat.id)}
              onReload={() => { const id = sandboxRef.current[pcChat.id]; if (id) void loadScreen(pcChat.id, id); }}
              onPause={() => void pausePc(pcChat.id)} onDelete={() => void deletePc(pcChat.id)}
              onRunTask={(t) => void runPcTask(pcChat, t, true)} onStop={() => handleStop(pcChat.id)} onRedirect={(t) => void handleRedirectPcTask(t)} onReply={(r) => handleReply(pcChat.id, r)}
              onToggleFullscreen={() => setPcFullscreen((v) => !v)}
            />
          </>
        )}
        {workspaceView !== "chat" && (
          <div className="relative min-w-0 flex-1 overflow-hidden">
            <button type="button" onClick={openDrawer} aria-label="Open menu" className="absolute left-3 top-3 z-20 flex h-10 w-10 items-center justify-center rounded-full border border-line bg-panel text-ink md:hidden">=</button>
            <ViewErrorBoundary key={workspaceView} onBack={() => setWorkspaceView("chat")}>
            {workspaceView === "home" && <HomeView />}
            {workspaceView === "library" && <LibraryView />}
            {workspaceView === "planning" && <PlanningView />}
            {workspaceView === "workflows" && <WorkflowsView />}
            {workspaceView === "usage" && <UsageView />}
            {workspaceView === "marketplace" && <div className="h-full overflow-y-auto"><MarketplaceHub /></div>}
            {workspaceView === "connectors" && (
              <div className="h-full overflow-y-auto">
                <div className="cx-top"><h1 className="cx-title">Connectors</h1></div>
                <ViewErrorBoundary title="Connectors could not open" onBack={() => setWorkspaceView("chat")}>
                  <ComposioHub mode="page" getToken={() => user!.getIdToken()} />
                </ViewErrorBoundary>
              </div>
            )}
            </ViewErrorBoundary>
          </div>
        )}
      </div>

      {approval && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/70 px-4">
          <div className="max-h-[85vh] w-full max-w-md overflow-y-auto rounded-xl2 border border-line bg-panel p-5">
            <h2 className="text-sm font-medium text-ink">Approve this action?{approval.chatName ? ` (${approval.chatName})` : ""}{approvalQueue.length > 1 ? ` — ${approvalQueue.length} waiting` : ""}</h2>
            <pre className="mt-3 max-h-64 overflow-y-auto whitespace-pre-wrap break-words rounded-lg border border-line bg-bg p-3 text-xs text-ink">{approval.summary}</pre>
            {approval.warn && <p className="mt-2 text-[11px] text-gold">{approval.warn}</p>}
            <div className="mt-4 flex gap-2">
              <button onClick={() => { approval.resolve(false); setApprovalQueue((q) => q.filter((x) => x.id !== approval.id)); }} className="flex-1 rounded-lg border border-line py-2.5 text-sm text-ink hover:bg-panel2">Decline</button>
              <button onClick={() => { approval.resolve(true); setApprovalQueue((q) => q.filter((x) => x.id !== approval.id)); }} className="flex-1 rounded-lg bg-white py-2.5 text-sm font-medium text-bg hover:opacity-90">Approve</button>
            </div>
          </div>
        </div>
      )}

      <NewChatModal open={newChatOpen} onClose={() => setNewChatOpen(false)} customAgents={customAgents} onPick={handlePickAgent} onCreateAgent={handleCreateAgent} />
      <SettingsModal open={settingsOpen} onClose={() => setSettingsOpen(false)} section={settingsSection} chats={chats} onSignOut={() => signOut(auth)} onMoveChat={handleMoveChat} onRenameWorkspace={handleRenameWorkspace} onRestoreChat={(id) => void handleRestore(id)} onDeleteChat={(id) => void handleDeleteChat(id)} />
      <ToastHost />
      {activeChat && (
        <RoutinesPanel open={routinesOpen} onClose={() => { setRoutinesOpen(false); setRoutinePrefill(null); }} chatName={activeChat.agentName} routines={routines} prefillInstructions={routinePrefill} busyId={runningRoutineId} onCreate={handleCreateRoutine} onToggle={handleToggleRoutine} onDelete={handleDeleteRoutine} onRunNow={handleRunRoutineNow} />
      )}
      {activeChat && (
        <ConnectorsModal open={connectorsOpen} onClose={() => setConnectorsOpen(false)} chatName={activeChat.agentName} chatId={activeChat.id} getToken={() => user!.getIdToken()} onChanged={() => { delete toolCache.current[activeChat.id]; }} />
      )}
      {activeChat && (
        <IdentityPanel
          open={identityOpen} onClose={() => setIdentityOpen(false)} chatId={activeChat.id} uid={user.uid}
          scheduledCount={routines.filter((r) => r.enabled).length}
          name={activeChat.agentName} color={activeChat.agentColor}
          presetRole={PRESET_AGENTS.find((a) => a.name === activeChat.agentName)?.role} role={roleOf(activeChat.id)}
          model={`${activeChat.provider} · ${activeChat.model}`} plugins={connectedNames}
          memories={brainOf(activeChat.id).memories.length} skills={brainOf(activeChat.id).skills.length} computer={pcStatus}
          getToken={() => user.getIdToken()}
          onEmailCreated={(ph) => { patchChat(activeChat.id, { connectors: { ...(activeChat.connectors ?? {}), identity: ph } }); delete toolCache.current[activeChat.id]; }}
          onApps={() => setWorkspaceView("connectors")}
          onSkills={() => router.push(`/skills?chat=${activeChat.id}#skills`)}
          onKnowledge={() => router.push(`/skills?chat=${activeChat.id}#memory`)}
          onRoutines={() => setRoutinesOpen(true)}
          onArchive={() => void handleArchive(activeChat.id)}
        />
      )}
      {groupSheetOpen && activeGroup && (
        <GroupSheet
          group={activeGroup}
          members={activeMembers}
          allAgents={chats.filter((c) => !c.archived && !isGroupChat(c))}
          status={groupStatus[activeGroup.id] ?? {}}
          onClose={() => setGroupSheetOpen(false)}
          onRename={(name) => void handleGroupPatch(activeGroup, { agentName: name })}
          onGoal={(goal) => void handleGroupPatch(activeGroup, { groupGoal: goal })}
          onAdd={(agentId) => void handleMergeChats(agentId, activeGroup.id)}
          onRemove={(agentId) => {
            const next = cleanMemberIds((activeGroup.groupMembers ?? []).filter((id) => id !== agentId));
            if (next.length < 2) { toast("A group must keep at least 2 agents — use Delete group to end the group."); return; }
            void handleGroupPatch(activeGroup, { groupMembers: next });
            toast("Member removed from the group — the agent will keep working on its own.");
          }}
          onDeleteGroup={() => void handleDeleteGroup(activeGroup)}
          onOpenAgent={(agentId) => { setGroupSheetOpen(false); setActiveId(agentId); }}
          onOpenBrowser={(agentId) => { setGroupSheetOpen(false); setPcMemberId(agentId); setPcOpen(true); const id = sandboxRef.current[agentId]; if (id && (sessionsRef.current[agentId]?.status ?? "idle") === "idle") void loadScreen(agentId, id); }}
        />
      )}
    </div>
  );
}
