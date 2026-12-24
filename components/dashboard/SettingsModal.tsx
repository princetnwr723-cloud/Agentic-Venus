"use client";
// Settings home, modelled on the reference sheet Prince sent: big title, X circle,
// plan card with usage bar, then grouped rounded cards of icon + label + chevron rows.
// Every row opens a real existing section or page. Detail pages keep the old sections.
import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Activity, Archive, Bell, ChevronLeft, ChevronRight, CreditCard, Hand, HelpCircle, Keyboard,
  KeyRound, Layers, LayoutGrid, LogOut, MessageCircle, Paintbrush, Plug, Search,
  Mail, SlidersHorizontal, Smartphone, Trash2, User, Video, Wallet, X,
} from "lucide-react";
import AboutModal from "@/components/dashboard/AboutModal";
import VenusDiveLogo from "@/components/VenusDiveLogo";
import KeysSection from "@/components/settings/KeysSection";
import CoworkerEmailCard from "@/components/dashboard/CoworkerEmailCard";
import { AccountSection, AppearanceSection, DownloadsSection, GeneralSection, PlansSection, ToolsSection, UsageSection } from "@/components/settings/sections";
import { ArchivedSection, NotificationsSection, ShortcutsSection, WalletSection, WorkspacesSection } from "@/components/settings/sections2";
import { useAccess } from "@/lib/billing-client";
import { machineCostForSize, machineCostPerHourUsd, machineLabel, planById } from "@/lib/plans";
import type { Chat } from "@/lib/chats";

export type SettingsSection = "general" | "notifications" | "account" | "appearance" | "usage" | "plans" | "wallet" | "keys" | "workspaces" | "tools" | "shortcuts" | "downloads" | "archived" | "email";

const TITLES: Record<SettingsSection, string> = {
  general: "General", notifications: "Notifications", account: "Account", appearance: "Appearance",
  usage: "Usage", plans: "Plans", wallet: "Wallet", keys: "Secure credentials store",
  workspaces: "Workspaces", tools: "Skills & apps", shortcuts: "Keyboard shortcuts",
  downloads: "Devices", archived: "Archived", email: "Coworker email",
};

type RowDef = {
  label: string;
  icon: React.ReactNode;
  words: string;
  section?: SettingsSection;
  href?: string;
  action?: "venus-dive" | "meetings" | "sign-out";
  danger?: boolean;
};

const icon = (I: typeof Plug) => <I size={25} strokeWidth={1.7} />;

const GROUPS: RowDef[][] = [
  [
    { label: "Connectors", icon: icon(Plug), words: "gmail slack notion tools apps connect composio", href: "/connectors" },
    { label: "Devices", icon: icon(Smartphone), words: "phone pc desktop mac windows downloads apps local agents", section: "downloads" },
    { label: "Wallet", icon: icon(Wallet), words: "cards link pay payment purchase billing", section: "wallet" },
    { label: "Secure credentials store", icon: icon(KeyRound), words: "api keys vault passwords logins claude chatgpt e2b computer providers", section: "keys" },
    { label: "Permissions", icon: icon(Hand), words: "approval rules safety autopilot proposals ask yes no", href: "/control#rules" },
    { label: "Messaging channels", icon: icon(MessageCircle), words: "whatsapp telegram slack discord channels message", href: "/control#channels" },
    { label: "Coworker email", icon: icon(Mail), words: "email address inbox resend forward coworker mail", section: "email" },
  ],
  [
    { label: "Notifications", icon: icon(Bell), words: "alerts sound push phone browser reply buddy", section: "notifications" },
    { label: "Appearance", icon: icon(Paintbrush), words: "theme dark light accent buddy size colour color", section: "appearance" },
    { label: "Venus Dive", icon: <VenusDiveLogo size={27} />, words: "pc computer control voice live mic video windows mac overlay", action: "venus-dive" },
    { label: "Meetings", icon: icon(Video), words: "meet zoom teams join notes transcript calendar", action: "meetings" },
  ],
  [
    { label: "General", icon: icon(SlidersHorizontal), words: "language header buttons toolbar learning", section: "general" },
    { label: "Usage", icon: icon(Activity), words: "activity streak messages stats cloud hours", section: "usage" },
    { label: "Plans", icon: icon(CreditCard), words: "billing upgrade subscription price pro plus max", section: "plans" },
    { label: "Workspaces", icon: icon(LayoutGrid), words: "project rename move group coworkers spaces", section: "workspaces" },
    { label: "Skills & apps", icon: icon(Layers), words: "memory skills marketplace missions runs vmaps vpassword", section: "tools" },
    { label: "Keyboard shortcuts", icon: icon(Keyboard), words: "keys hotkeys keyboard", section: "shortcuts" },
    { label: "Archived", icon: icon(Archive), words: "archive restore auto-archive delete hidden", section: "archived" },
  ],
  [
    { label: "Account", icon: icon(User), words: "profile name email sign in data export privacy", section: "account" },
    { label: "Help", icon: icon(HelpCircle), words: "docs support status how it works", href: "https://www.agenticvnus.xyz/docs" },
    { label: "Sign out", icon: icon(LogOut), words: "logout sign out", action: "sign-out" },
    { label: "Delete account", icon: icon(Trash2), words: "delete account data remove", href: "/account", danger: true },
  ],
];

function fmtDate(ms?: number | null) {
  if (!ms) return null;
  return new Date(ms).toLocaleDateString(undefined, { day: "numeric", month: "short" });
}
function fmtHours(sec: number) {
  const h = sec / 3600;
  return h >= 10 ? `${Math.round(h)}` : `${Math.round(h * 10) / 10}`;
}

function PlanCard({ onUpgrade }: { onUpgrade: () => void }) {
  const access = useAccess();
  const plan = planById(access?.plan ?? "free");
  const paid = access?.access === "paid";
  const pc = access?.pc;
  const pct = pc?.limitSeconds ? Math.min(100, Math.max(0, pc.pct)) : 0;
  const reset = fmtDate(access?.renewsAt ?? access?.windowEndsAt);
  const leftSec = pc?.limitSeconds ? Math.max(0, pc.limitSeconds - pc.usedSeconds) : null;
  return (
    <section aria-label="Your plan" className="rounded-[26px] bg-panel2 px-6 py-6">
      <div className="flex items-baseline justify-between gap-4">
        <h2 className="text-[19px] font-medium text-ink">{!access ? "Your plan" : paid ? `${plan.name} plan` : "No plan yet"}</h2>
        <span className="shrink-0 text-[15px] text-muted">
          {!access ? "Loading…" : pc?.limitSeconds ? `${pct}% used` : "Your own E2B key"}
        </span>
      </div>
      <p className="mt-1 text-[15px] text-muted">
        {!access
          ? "Loading your plan…"
          : paid
            ? reset ? `${access?.cancelled ? "Ends" : "Renews"} on ${reset}` : "Cloud computer included"
            : "Cloud computer runs on your own E2B account"}
      </p>
      <div className="mt-4 h-[9px] overflow-hidden rounded-full bg-line/60" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Cloud computer time used">
        <div className="h-full rounded-full bg-[#0a84ff] transition-all" style={{ width: `${pct}%` }} />
      </div>

      <div className="mt-7 flex items-baseline justify-between gap-4">
        <h3 className="text-[19px] font-medium text-ink">Cloud computer</h3>
        <span className="shrink-0 text-[15px] text-muted">
          {pc?.limitSeconds && leftSec !== null
            ? `${pct}% used (${fmtHours(leftSec)} hours left)`
            : "Not metered by us"}
        </span>
      </div>
      <p className="mt-1 text-[15px] text-muted">
        {plan.cloudHours ? `${plan.cloudHours} hours every month, included` : "Bring your own AI plan or key — never metered by AgenticVenus"}
      </p>
      <p className="mt-1 text-[15px] text-muted">
        {access?.machineConfigured === false && plan.id !== "free"
          ? <>Machine: standard size for now — your plan includes {machineLabel(plan.id)}, but that bigger browser template is not set up on the server yet.</>
          : <>Machine: {access?.machine ? `${access.machine.vCpu} vCPU · ${access.machine.ramGiB} GB RAM` : machineLabel(plan.id)} · about ${(access?.machine ? machineCostForSize(access.machine) : machineCostPerHourUsd(plan.id)).toFixed(2)}/hour while awake, $0 while paused.
        {plan.id === "free" ? " Upgrade for a bigger, faster machine (Pro: 4 vCPU · 4 GB RAM)." : " A saved browser keeps its size; a bigger plan applies to the next new browser."}</>}
      </p>
      <div className="mt-4 h-[9px] overflow-hidden rounded-full bg-line/60" aria-hidden="true">
        <div className="h-full rounded-full bg-[#0a84ff]/70 transition-all" style={{ width: `${pct}%` }} />
      </div>

      <div className="mt-6 border-t border-line/70 pt-5">
        <button type="button" onClick={onUpgrade} className="press text-[17px] font-medium text-[#0a84ff] hover:underline">
          {plan.id === "max" ? "View plans" : "Upgrade"}
        </button>
      </div>
    </section>
  );
}

export default function SettingsModal({
  open, onClose, section, chats = [], onSignOut, onMoveChat, onRenameWorkspace, onRestoreChat, onDeleteChat,
}: {
  open: boolean;
  onClose: () => void;
  /** which entry to open first; "general" (the plain Settings button) opens the settings home */
  section?: SettingsSection;
  chats?: Chat[];
  onSignOut?: () => void;
  onMoveChat?: (chatId: string, workspace: string) => void;
  onRenameWorkspace?: (from: string, to: string) => void;
  onRestoreChat?: (chatId: string) => void;
  onDeleteChat?: (chatId: string) => void;
}) {
  const router = useRouter();
  const [view, setView] = useState<"home" | SettingsSection>("home");
  const [q, setQ] = useState("");
  const [aboutOpen, setAboutOpen] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (open) { setView(!section || section === "general" ? "home" : section); setQ(""); }
  }, [open, section]);
  useEffect(() => { scroller.current?.scrollTo({ top: 0 }); }, [view]);
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || aboutOpen) return;
      if (view !== "home") setView("home"); else onClose();
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [open, onClose, aboutOpen, view]);

  const needle = q.trim().toLowerCase();
  const groups = useMemo(
    () => GROUPS.map((g) => g.filter((r) => {
      if (!needle) return true;
      const hay = `${r.label.toLowerCase()} ${r.words}`;
      return needle.split(/\s+/).every((w) => hay.includes(w));
    })).filter((g) => g.length),
    [needle],
  );
  if (!open) return null;

  const runRow = (r: RowDef) => {
    if (r.section) { setView(r.section); setQ(""); return; }
    if (r.action === "sign-out") { onClose(); onSignOut?.(); return; }
    if (r.action === "meetings") {
      onClose();
      window.setTimeout(() => window.dispatchEvent(new CustomEvent("venus:open-autopilot", { detail: "meetings" })), 120);
      return;
    }
    if (r.action === "venus-dive") {
      onClose();
      const bridge = (window as unknown as { venusDesktop?: { startDive?: () => unknown } }).venusDesktop;
      if (typeof bridge?.startDive === "function") {
        try {
          const started = bridge.startDive();
          if (started && typeof (started as Promise<unknown>).catch === "function") {
            (started as Promise<unknown>).catch(() => { window.location.href = "https://www.agenticvnus.xyz/venus-dive"; });
          }
          return;
        } catch { /* fall through to the page */ }
      }
      window.location.href = "https://www.agenticvnus.xyz/venus-dive";
    }
  };

  const rowEl = (r: RowDef, i: number) => {
    const inner = (
      <>
        <span className={`flex w-9 shrink-0 items-center justify-center ${r.danger ? "text-red-400" : "text-ink"}`}>{r.icon}</span>
        <span className={`min-w-0 flex-1 truncate text-[17px] ${r.danger ? "text-red-400" : "text-ink"}`}>{r.label}</span>
        <ChevronRight size={21} strokeWidth={1.8} className="shrink-0 text-muted" />
      </>
    );
    const cls = `press relative flex min-h-[68px] w-full items-center gap-3 px-5 py-3 text-left transition-colors hover:bg-line/30 ${i > 0 ? "before:absolute before:left-[68px] before:right-5 before:top-0 before:h-px before:bg-line/70" : ""}`;
    return r.href ? (
      <Link key={r.label} href={r.href} onClick={onClose} className={cls}>{inner}</Link>
    ) : (
      <button key={r.label} type="button" onClick={() => runRow(r)} className={cls}>{inner}</button>
    );
  };

  const xBtn = (
    <button type="button" onClick={onClose} aria-label="Close settings" className="press flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-panel2 text-ink hover:bg-line/60">
      <X size={22} strokeWidth={2} />
    </button>
  );

  return (
    <div className="fixed inset-0 z-50 bg-black/60 pt-[calc(var(--sat)+10px)] md:p-6" role="dialog" aria-modal="true" aria-label="Settings">
      <div className="mx-auto flex h-full w-full max-w-[1040px] flex-col overflow-hidden rounded-t-[28px] bg-panel shadow-2xl md:rounded-[28px]">
        <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto">
          {view === "home" ? (
            <div className="mx-auto w-full max-w-[640px] px-4 pb-16 pt-4 md:max-w-[960px] md:px-8 md:pt-6">
              <div className="flex items-start justify-between gap-4">
                <h1 className="pt-8 text-[34px] font-semibold leading-none tracking-tight text-ink md:pt-2 md:text-[40px]">Settings</h1>
                {xBtn}
              </div>

              <label className="mt-6 flex items-center gap-2.5 rounded-full bg-panel2 px-4 py-3 text-muted focus-within:ring-2 focus-within:ring-[#0a84ff]/60">
                <Search size={17} className="shrink-0" />
                <input
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  placeholder="Search settings"
                  aria-label="Search settings"
                  className="w-full bg-transparent text-[15px] text-ink placeholder:text-muted focus:outline-none"
                />
                {q && (
                  <button type="button" onClick={() => setQ("")} aria-label="Clear search" className="shrink-0 text-muted hover:text-ink"><X size={16} /></button>
                )}
              </label>

              <div className="mt-5">
                <PlanCard onUpgrade={() => setView("plans")} />
              </div>

              {groups.length === 0 && <p className="px-2 py-10 text-center text-[15px] text-muted">Nothing matches “{q}”.</p>}
              <div className="mt-5 grid items-start gap-5 md:grid-cols-2">
                {groups.map((g, gi) => (
                  <nav key={gi} aria-label={`Settings group ${gi + 1}`} className="overflow-hidden rounded-[26px] bg-panel2">
                    {g.map(rowEl)}
                  </nav>
                ))}
              </div>
            </div>
          ) : (
            <div className="mx-auto w-full max-w-[760px] px-4 pb-16 pt-4 md:px-8 md:pt-6">
              <div className="mb-6 flex items-center gap-3">
                <button type="button" onClick={() => setView("home")} aria-label="Back to settings" className="press flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-panel2 text-ink hover:bg-line/60">
                  <ChevronLeft size={22} />
                </button>
                <h1 className="min-w-0 flex-1 truncate text-[28px] font-semibold leading-tight tracking-tight text-ink md:text-[34px]">{TITLES[view]}</h1>
                {xBtn}
              </div>
              {view === "general" && <GeneralSection />}
              {view === "account" && <AccountSection onEditProfile={() => setAboutOpen(true)} onSignOut={() => { onClose(); onSignOut?.(); }} onClose={onClose} />}
              {view === "appearance" && <AppearanceSection />}
              {view === "usage" && <UsageSection chats={chats} />}
              {view === "plans" && <PlansSection onClose={onClose} />}
              {view === "keys" && <KeysSection />}
              {view === "notifications" && <NotificationsSection />}
              {view === "wallet" && <WalletSection onClose={onClose} />}
              {view === "workspaces" && <WorkspacesSection chats={chats} onMoveChat={(id, w) => onMoveChat?.(id, w)} onRenameWorkspace={(f, t) => onRenameWorkspace?.(f, t)} />}
              {view === "shortcuts" && <ShortcutsSection />}
              {view === "archived" && <ArchivedSection chats={chats} onRestore={(id) => onRestoreChat?.(id)} onDelete={(id) => onDeleteChat?.(id)} />}
              {view === "tools" && <ToolsSection onClose={onClose} />}
              {view === "downloads" && <DownloadsSection onClose={onClose} />}
              {view === "email" && <CoworkerEmailCard />}
            </div>
          )}
        </div>
      </div>
      <AboutModal open={aboutOpen} onClose={() => setAboutOpen(false)} />
    </div>
  );
}
