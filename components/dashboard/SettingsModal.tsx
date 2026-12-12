"use client";
// Settings: one full page with a left menu (like the settings of a desktop app).
// API keys and Plans are separate entries, so each one can be opened directly (see `section`).
import { useEffect, useMemo, useRef, useState } from "react";
import { Activity, Archive, ArrowLeft, Bell, CreditCard, Keyboard, KeyRound, Layers, Palette, Search, SlidersHorizontal, Smartphone, User, Wallet, X, LayoutGrid } from "lucide-react";
import AboutModal from "@/components/dashboard/AboutModal";
import KeysSection from "@/components/settings/KeysSection";
import { AccountSection, AppearanceSection, DownloadsSection, GeneralSection, PlansSection, ToolsSection, UsageSection } from "@/components/settings/sections";
import { ArchivedSection, NotificationsSection, ShortcutsSection, WalletSection, WorkspacesSection } from "@/components/settings/sections2";
import type { Chat } from "@/lib/chats";

export type SettingsSection = "general" | "notifications" | "account" | "appearance" | "usage" | "plans" | "wallet" | "keys" | "workspaces" | "tools" | "shortcuts" | "downloads" | "archived";

const NAV: Array<{ id: SettingsSection; label: string; icon: React.ReactNode; words: string }> = [
  { id: "general", label: "General", icon: <SlidersHorizontal size={18} />, words: "language header buttons toolbar learning fount" },
  { id: "notifications", label: "Notifications", icon: <Bell size={18} />, words: "alerts sound push phone browser reply" },
  { id: "account", label: "Account", icon: <User size={18} />, words: "profile name email sign in sign out delete data export privacy" },
  { id: "appearance", label: "Appearance", icon: <Palette size={18} />, words: "theme preset night light dark auto accent colour color size zoom" },
  { id: "usage", label: "Usage", icon: <Activity size={18} />, words: "activity streak messages stats history" },
  { id: "plans", label: "Plans", icon: <CreditCard size={18} />, words: "billing upgrade subscription price pro starter" },
  { id: "wallet", label: "Wallet", icon: <Wallet size={18} />, words: "cards link pay payment purchase" },
  { id: "keys", label: "Model providers", icon: <KeyRound size={18} />, words: "api keys openai anthropic claude chatgpt codex gemini key e2b computer" },
  { id: "workspaces", label: "Workspaces", icon: <LayoutGrid size={18} />, words: "project settings rename move group coworkers" },
  { id: "tools", label: "Skills & apps", icon: <Layers size={18} />, words: "memory skills marketplace connectors missions runs vmaps vpassword" },
  { id: "shortcuts", label: "Keyboard shortcuts", icon: <Keyboard size={18} />, words: "keys hotkeys keyboard" },
  { id: "downloads", label: "Apps & downloads", icon: <Smartphone size={18} />, words: "phone mobile desktop docs local agents status" },
  { id: "archived", label: "Archived", icon: <Archive size={18} />, words: "archive restore auto-archive delete hidden" },
];

export default function SettingsModal({
  open, onClose, section, chats = [], onSignOut, onMoveChat, onRenameWorkspace, onRestoreChat, onDeleteChat,
}: {
  open: boolean;
  onClose: () => void;
  /** which entry to open first (default: API keys, because that is what most "add a key" prompts need) */
  section?: SettingsSection;
  chats?: Chat[];
  onSignOut?: () => void;
  onMoveChat?: (chatId: string, workspace: string) => void;
  onRenameWorkspace?: (from: string, to: string) => void;
  onRestoreChat?: (chatId: string) => void;
  onDeleteChat?: (chatId: string) => void;
}) {
  const [current, setCurrent] = useState<SettingsSection>(section ?? "keys");
  const [q, setQ] = useState("");
  const [aboutOpen, setAboutOpen] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);

  // every time it opens, go to the entry that was asked for
  useEffect(() => { if (open) { setCurrent(section ?? "keys"); setQ(""); } }, [open, section]);
  useEffect(() => { scroller.current?.scrollTo({ top: 0 }); }, [current]);
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => { if (e.key === "Escape" && !aboutOpen) onClose(); };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [open, onClose, aboutOpen]);

  const needle = q.trim().toLowerCase();
  const list = useMemo(() => (needle ? NAV.filter((n) => n.label.toLowerCase().includes(needle) || n.words.includes(needle)) : NAV), [needle]);
  if (!open) return null;
  const active = NAV.find((n) => n.id === current) ?? NAV[0];

  const pick = (id: SettingsSection) => { setCurrent(id); setQ(""); };

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-bg md:flex-row" role="dialog" aria-modal="true" aria-label="Settings">
      {/* menu */}
      <aside className="flex shrink-0 flex-col border-b border-line bg-panel/60 px-3 pb-2 pt-[calc(var(--sat)+0.75rem)] md:w-[300px] md:border-b-0 md:border-r md:px-4 md:pb-4">
        <div className="mb-3 flex items-center gap-2">
          <button type="button" onClick={onClose} aria-label="Back to chat" title="Back to chat" className="press flex h-10 w-10 items-center justify-center rounded-full text-muted hover:bg-panel2 hover:text-ink"><ArrowLeft size={20} /></button>
          <h1 className="text-[22px] font-semibold text-ink">Settings</h1>
          <button type="button" onClick={onClose} aria-label="Close settings" className="press ml-auto flex h-10 w-10 items-center justify-center rounded-full text-muted hover:bg-panel2 hover:text-ink md:hidden"><X size={20} /></button>
        </div>
        <label className="mb-2 flex items-center gap-2.5 rounded-2xl border border-line bg-bg px-3.5 py-2.5 text-muted focus-within:border-gold">
          <Search size={16} className="shrink-0" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && list[0]) pick(list[0].id); }}
            placeholder="Search settings"
            aria-label="Search settings"
            className="w-full bg-transparent text-[15px] text-ink placeholder:text-muted focus:outline-none"
          />
        </label>
        <nav aria-label="Settings sections" className="flex gap-1 overflow-x-auto pb-1 [scrollbar-width:none] md:flex-col md:overflow-visible md:pb-0">
          {list.map((n) => (
            <button
              key={n.id}
              type="button"
              onClick={() => pick(n.id)}
              aria-current={current === n.id ? "page" : undefined}
              className={`press flex shrink-0 items-center gap-3 rounded-2xl px-3.5 py-2.5 text-left text-[15px] transition-colors ${current === n.id ? "bg-panel2 text-ink shadow-panel" : "text-muted hover:bg-panel2/60 hover:text-ink"}`}
            >
              <span className={current === n.id ? "text-gold" : ""}>{n.icon}</span>
              {n.label}
            </button>
          ))}
          {list.length === 0 && <p className="px-3 py-4 text-sm text-faint">Nothing matches “{q}”.</p>}
        </nav>
      </aside>

      {/* page */}
      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto">
        <div className={`mx-auto px-5 pb-16 pt-6 md:px-10 md:pt-[calc(var(--sat)+2rem)] ${current === "plans" ? "max-w-[1100px]" : "max-w-[860px]"}`}>
          <div className="mb-6 flex items-center justify-between gap-3">
            <h2 className="text-[34px] font-semibold leading-tight tracking-tight text-ink md:text-[40px]">{active.label}</h2>
            <button type="button" onClick={onClose} aria-label="Close settings" className="press hidden h-10 w-10 shrink-0 items-center justify-center rounded-full text-muted hover:bg-panel2 hover:text-ink md:flex"><X size={20} /></button>
          </div>
          {current === "general" && <GeneralSection />}
          {current === "account" && <AccountSection onEditProfile={() => setAboutOpen(true)} onSignOut={() => { onClose(); onSignOut?.(); }} onClose={onClose} />}
          {current === "appearance" && <AppearanceSection />}
          {current === "usage" && <UsageSection chats={chats} />}
          {current === "plans" && <PlansSection onClose={onClose} />}
          {current === "keys" && <KeysSection />}
          {current === "notifications" && <NotificationsSection />}
          {current === "wallet" && <WalletSection onClose={onClose} />}
          {current === "workspaces" && <WorkspacesSection chats={chats} onMoveChat={(id, w) => onMoveChat?.(id, w)} onRenameWorkspace={(f, t) => onRenameWorkspace?.(f, t)} />}
          {current === "shortcuts" && <ShortcutsSection />}
          {current === "archived" && <ArchivedSection chats={chats} onRestore={(id) => onRestoreChat?.(id)} onDelete={(id) => onDeleteChat?.(id)} />}
          {current === "tools" && <ToolsSection onClose={onClose} />}
          {current === "downloads" && <DownloadsSection onClose={onClose} />}
        </div>
      </div>
      <AboutModal open={aboutOpen} onClose={() => setAboutOpen(false)} />
    </div>
  );
}
