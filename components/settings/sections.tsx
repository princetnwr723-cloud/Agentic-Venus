"use client";
// The Settings sections (everything except API keys, which has its own file).
import { useMemo, useState } from "react";
import Link from "next/link";
import { Activity, Brain, Check, ChevronRight, Download, ExternalLink, Flame, Globe, LogIn, LogOut, Maximize2, Moon, Palette, ShieldCheck, Smartphone, Store, Sun, Trash2, User, Zap } from "lucide-react";
import { DOWNLOAD_LINKS } from "@/lib/download-links";
import { planById } from "@/lib/plans";
import LanguageSwitcher from "@/components/LanguageSwitcher";
import PlansPanel from "@/components/dashboard/PlansPanel";
import PlansFullscreen from "@/components/plans/PlansFullscreen";
import LocalAgentsLink from "@/components/dashboard/LocalAgentsLink";
import FountSettings from "@/components/fount/FountSettings";
import { Card, MiniApp, Row, SectionTitle, Segmented, Toggle } from "@/components/settings/ui";
import { useAuth } from "@/lib/auth-context";
import { useProfile, shownName } from "@/lib/profile";
import { useTheme } from "@/lib/theme";
import { useAccess } from "@/lib/billing-client";
import { ACCENTS, UI_SIZES, setAccent, setPreset, setUiSize, useAccent, usePreset, useUiSize } from "@/lib/ui-prefs";
import { PRESETS, css } from "@/lib/theme-presets";
import { DEFAULT_HEADER, HEADER_BUTTONS, MAX_HEADER_BUTTONS, setHeaderButtons, useHeaderButtons } from "@/lib/header-prefs";
import { usageStats } from "@/lib/usage-stats";
import LimitsBars from "@/components/usage/LimitsBars";
import { setBuddySize, useBuddySize, type BuddySize } from "@/lib/mobile-ui";
import type { Chat } from "@/lib/chats";

// ---------------------------------------------------------------- General
export function GeneralSection() {
  const headerKeys = useHeaderButtons();
  return (
    <div>
      <SectionTitle icon={<Globe size={18} />}>Language</SectionTitle>
      <Card><LanguageSwitcher variant="row" /></Card>

      <SectionTitle icon={<Zap size={18} />} hint="Pick up to three buttons for the dashboard header, beside your buddy. The rest stay in Settings.">Header buttons</SectionTitle>
      <Card>
        <div className="grid gap-2 sm:grid-cols-2">
          {HEADER_BUTTONS.map((b) => {
            const on = headerKeys.includes(b.key);
            return (
              <button
                key={b.key}
                type="button"
                aria-pressed={on}
                disabled={!on && headerKeys.length >= MAX_HEADER_BUTTONS}
                onClick={() => setHeaderButtons(on ? headerKeys.filter((k) => k !== b.key) : [...headerKeys, b.key])}
                className={`flex items-center justify-between gap-3 rounded-2xl border px-3.5 py-3 text-left transition-colors disabled:opacity-40 ${on ? "border-gold/60 bg-goldSoft" : "border-line hover:border-gold/40"}`}
              >
                <span className="min-w-0">
                  <span className="block truncate text-sm text-ink">{b.label}</span>
                  <span className="block truncate text-xs text-muted">{b.hint}</span>
                </span>
                {on && <Check size={15} className="shrink-0 text-gold" />}
              </button>
            );
          })}
        </div>
        <button type="button" onClick={() => setHeaderButtons(DEFAULT_HEADER)} className="mt-3 text-xs text-faint underline hover:text-muted">Reset to default</button>
      </Card>

      <FountSettings />
    </div>
  );
}

const SIGN_IN: Record<string, string> = { "google.com": "Google", password: "Email and password", "github.com": "GitHub", "apple.com": "Apple", phone: "Phone number", "microsoft.com": "Microsoft" };
// ---------------------------------------------------------------- Account
export function AccountSection({ onEditProfile, onSignOut, onClose }: { onEditProfile: () => void; onSignOut: () => void; onClose: () => void }) {
  const { user } = useAuth();
  const { profile } = useProfile();
  const name = shownName(profile, user?.email);
  const since = user?.metadata?.creationTime ? new Date(user.metadata.creationTime).toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" }) : "";
  return (
    <div>
      <Card>
        <Row label="Display name" hint={profile.role || undefined}>
          <span className="max-w-[240px] truncate text-[15px] text-ink">{name}</span>
        </Row>
        <Row label="Email"><span className="max-w-[260px] truncate text-[15px] text-ink">{user?.email ?? "—"}</span></Row>
        {since && <Row label="Member since"><span className="text-[15px] text-ink">{since}</span></Row>}
        <Row label="Profile" hint="Name, mobile number, company, role, bio. Your agents can read and change these too.">
          <button type="button" onClick={onEditProfile} className="press flex items-center gap-2 rounded-xl border border-line px-3.5 py-2 text-sm text-ink hover:border-gold/50"><User size={15} /> Edit profile</button>
        </Row>
      </Card>

      <SectionTitle icon={<LogIn size={18} />}>Sign-in methods</SectionTitle>
      <Card>
        {(user?.providerData ?? []).length === 0 && <p className="text-sm text-muted">No sign-in method found.</p>}
        {(user?.providerData ?? []).map((p) => (
          <Row key={p.providerId} label={SIGN_IN[p.providerId] ?? p.providerId} hint={p.email ?? undefined}><span className="flex items-center gap-1.5 text-sm text-avatar-teal"><Check size={15} /> Connected</span></Row>
        ))}
      </Card>

      <SectionTitle icon={<ShieldCheck size={18} />}>Your data</SectionTitle>
      <Card>
        <Link href="/account" onClick={onClose} className="press flex items-center justify-between gap-3 rounded-2xl py-1 hover:text-ink">
          <span className="flex items-center gap-3">
            <Trash2 size={18} className="text-gold" />
            <span>
              <span className="block text-[15px] text-ink">Download or delete my data</span>
              <span className="block text-[13px] text-muted">Export everything (secrets are never included) or delete the account.</span>
            </span>
          </span>
          <ChevronRight size={16} className="shrink-0 text-muted" />
        </Link>
        <div className="mt-2 flex gap-4 border-t border-line/70 pt-3 text-sm text-muted">
          <Link href="https://www.agenticvnus.xyz/privacy" onClick={onClose} className="hover:text-ink">Privacy</Link>
          <Link href="https://www.agenticvnus.xyz/terms" onClick={onClose} className="hover:text-ink">Terms</Link>
        </div>
      </Card>

      <button type="button" onClick={onSignOut} className="press mt-6 flex items-center gap-2 rounded-2xl border border-line bg-panel px-4 py-3 text-sm text-ink hover:border-red-400/60 hover:text-red-300">
        <LogOut size={16} /> Sign out
      </button>
    </div>
  );
}

// ---------------------------------------------------------------- Appearance
export function AppearanceSection() {
  const [theme, setTheme] = useTheme();
  const accent = useAccent();
  const size = useUiSize();
  const accentHex = ACCENTS.find((a) => a.id === accent)?.swatch ?? "#6d5bff";
  const preset = usePreset();
  const buddySize = useBuddySize();
  const [filter, setFilter] = useState<"all" | "dark" | "light">("all");
  const night = { bg: "#0a0a0d", panel: "#17171d", line: "#34343d" };
  const day = { bg: "#f5f5f9", panel: "#ffffff", line: "#d9d9e3" };
  const card = (active: boolean) => `press rounded-3xl border p-2.5 text-left transition-colors ${active ? "border-gold bg-goldSoft" : "border-line bg-panel hover:border-gold/40"}`;
  const label = (text: string, active: boolean, icon?: React.ReactNode) => (
    <span className="mt-2 flex items-center justify-between px-1 text-sm text-ink"><span className="flex items-center gap-2">{icon}{text}</span>{active && <Check size={15} className="text-gold" />}</span>
  );
  return (
    <div>
      <SectionTitle icon={<Palette size={18} />} hint="A preset sets the colours of the whole app. Auto follows your device (light by day, dark at night).">Select a preset</SectionTitle>
      <div className="mb-3"><Segmented value={filter} label="Show presets" onChange={setFilter} options={[{ id: "all", label: "All" }, { id: "dark", label: "Dark" }, { id: "light", label: "Light" }]} /></div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {filter === "all" && (
          <button type="button" onClick={() => setPreset("auto")} aria-pressed={preset === "auto"} className={card(preset === "auto")}>
            <div className="relative">
              <MiniApp bg={night.bg} panel={night.panel} line={night.line} accent={accentHex} />
              <div className="absolute inset-0" style={{ clipPath: "polygon(0 0, 58% 0, 42% 100%, 0 100%)" }}><MiniApp bg={day.bg} panel={day.panel} line={day.line} accent={accentHex} /></div>
            </div>
            {label("Auto", preset === "auto")}
          </button>
        )}
        {(filter === "all" || filter === "dark") && (
          <button type="button" onClick={() => { setPreset(""); setTheme("dark"); }} aria-pressed={!preset && theme === "dark"} className={card(!preset && theme === "dark")}>
            <MiniApp bg={night.bg} panel={night.panel} line={night.line} accent={accentHex} />
            {label("Night", !preset && theme === "dark", <Moon size={14} />)}
          </button>
        )}
        {(filter === "all" || filter === "light") && (
          <button type="button" onClick={() => { setPreset(""); setTheme("light"); }} aria-pressed={!preset && theme === "light"} className={card(!preset && theme === "light")}>
            <MiniApp bg={day.bg} panel={day.panel} line={day.line} accent={accentHex} />
            {label("Light", !preset && theme === "light", <Sun size={14} />)}
          </button>
        )}
        {PRESETS.filter((p) => filter === "all" || p.mode === filter).map((p) => (
          <button key={p.id} type="button" onClick={() => setPreset(p.id)} aria-pressed={preset === p.id} className={card(preset === p.id)}>
            <MiniApp bg={css(p.vars.bg)} panel={css(p.vars.panel)} line={css(p.vars.line)} accent={accentHex} />
            {label(p.label, preset === p.id, p.mode === "dark" ? <Moon size={14} /> : <Sun size={14} />)}
          </button>
        ))}
      </div>

      <SectionTitle icon={<Palette size={18} />} hint="Colours the buttons, your messages and highlights.">Accent colour</SectionTitle>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {ACCENTS.map((a) => {
          const dark = theme === "dark";
          return (
            <button key={a.id} type="button" onClick={() => setAccent(a.id)} aria-pressed={accent === a.id} className={`press rounded-3xl border p-2.5 text-left transition-colors ${accent === a.id ? "border-gold bg-goldSoft" : "border-line bg-panel hover:border-gold/40"}`}>
              <MiniApp bg={dark ? night.bg : day.bg} panel={dark ? night.panel : day.panel} line={dark ? night.line : day.line} accent={a.swatch} />
              <span className="mt-2 flex items-center justify-between px-1 text-sm text-ink"><span className="flex items-center gap-2"><span className="h-3 w-3 rounded-full" style={{ background: a.swatch }} />{a.label}</span>{accent === a.id && <Check size={14} className="text-gold" />}</span>
            </button>
          );
        })}
      </div>

      <SectionTitle icon={<Palette size={18} />} hint="The buddy in the middle of the chat header. Medium is the default.">Buddy size</SectionTitle>
      <Card>
        <Segmented value={buddySize} label="Buddy size" onChange={(v: BuddySize) => setBuddySize(v)} options={[{ id: "small", label: "Small" }, { id: "medium", label: "Medium" }, { id: "large", label: "Large" }] as Array<{ id: BuddySize; label: string }>}  />
      </Card>

      <SectionTitle icon={<Maximize2 size={18} />} hint="Makes everything bigger or smaller. It stays on this device.">Interface size</SectionTitle>
      <Card>
        <Segmented value={size} label="Interface size" onChange={setUiSize} options={UI_SIZES.map((s) => ({ id: s, label: `${s}%` }))} />
      </Card>
    </div>
  );
}

// ---------------------------------------------------------------- Usage

export function UsageSection({ chats }: { chats: Chat[] }) {
  const access = useAccess();
  const stats = useMemo(() => usageStats(chats), [chats]);
  const max = Math.max(1, ...stats.last7.map((d) => d.count));
  const heatMax = Math.max(1, ...stats.heat.map((d) => d.count));
  const peakLabel = stats.peak ? new Date(`${stats.peak.day}T12:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : "—";
  const tile = (label: string, value: string | number, sub?: string) => (
    <div className="min-w-0">
      <div className="text-[13px] text-muted">{label}</div>
      <div className="mt-1 truncate text-3xl font-semibold tracking-tight text-ink">{value}</div>
      {sub && <div className="mt-0.5 truncate text-xs text-faint">{sub}</div>}
    </div>
  );
  return (
    <div>
      <SectionTitle icon={<Zap size={18} />}>Plan</SectionTitle>
      <Card>
        <Row label={access?.access === "paid" ? `${planById(access.plan).name} plan` : "No plan yet"} hint={access?.access === "paid" ? (access.renewsAt ? `${access.cancelled ? "Ends" : "Renews"} on ${new Date(access.renewsAt).toLocaleDateString()}` : undefined) : "Start your trial to run your agent: $1 for 3 days, then $29/mo. Your chats, files and settings stay readable."} />
      </Card>

      <div className="mt-6"><LimitsBars /></div>

      <SectionTitle icon={<Activity size={18} />}>Activity</SectionTitle>
      <Card>
        <div className="grid grid-cols-2 gap-x-4 gap-y-6 lg:grid-cols-4">
          {tile("Coworkers", stats.coworkers)}
          {tile("Conversations", stats.conversations)}
          {tile("Messages sent", stats.messagesSent, `${stats.repliesGot} replies got`)}
          {tile("Today", stats.today)}
          {tile("Peak day", stats.peak ? stats.peak.count : "—", peakLabel)}
          {tile("Current streak", `${stats.streak} ${stats.streak === 1 ? "day" : "days"}`)}
          {tile("Longest streak", `${stats.longestStreak} ${stats.longestStreak === 1 ? "day" : "days"}`)}
        </div>
        <div className="mt-6 overflow-x-auto pb-1">
          <div className="grid grid-flow-col grid-rows-7 gap-1" style={{ gridTemplateColumns: `repeat(${Math.ceil(stats.heat.length / 7)}, 14px)` }} role="img" aria-label="Messages you sent per day, last 20 weeks">
            {stats.heat.map((d) => (
              <span key={d.day} title={`${d.day}: ${d.count}`} className="h-3.5 w-3.5 rounded-[4px] bg-panel2" style={d.count ? { background: "rgb(var(--c-accent2))", opacity: 0.35 + 0.65 * (d.count / heatMax) } : undefined} />
            ))}
          </div>
        </div>
      </Card>

      <SectionTitle icon={<Flame size={18} />}>Last 7 days</SectionTitle>
      <Card>
        <div className="flex h-36 items-end gap-3" role="img" aria-label="Messages you sent in the last 7 days">
          {stats.last7.map((d) => (
            <div key={d.day} className="flex h-full flex-1 flex-col items-center justify-end gap-1.5">
              <span className="text-xs text-muted">{d.count || ""}</span>
              <div className="w-full max-w-[44px] rounded-xl bg-accent transition-all" style={{ height: `${Math.max(4, (d.count / max) * 100)}%`, opacity: d.count ? 1 : 0.2 }} />
              <span className="text-[11px] text-faint">{d.label}</span>
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}

// ---------------------------------------------------------------- Plans
export function PlansSection({ onClose }: { onClose: () => void }) {
  const [full, setFull] = useState(false);
  return (
    <div>
      <button
        type="button"
        onClick={() => setFull(true)}
        className="press mb-5 flex w-full items-center justify-between gap-3 rounded-3xl border border-line bg-panel p-4 text-left shadow-panel transition-colors hover:border-gold/60"
      >
        <span className="flex items-center gap-3">
          <Maximize2 size={18} className="text-gold" />
          <span>
            <span className="block text-[15px] font-medium text-ink">Plans, full screen</span>
            <span className="block text-[13px] text-muted">See all plans on a full page, two at a time.</span>
          </span>
        </span>
        <ChevronRight size={16} className="shrink-0 text-muted" />
      </button>
      <PlansFullscreen open={full} onClose={() => setFull(false)} onNavigate={onClose} />
      <PlansPanel onNavigate={onClose} />
    </div>
  );
}

// ---------------------------------------------------------------- Skills & apps
const TOOLS: Array<{ href: string; label: string; hint: string; icon: "brain" | "store" | "zap" | "activity" | "globe" | "shield" }> = [
  { href: "/skills", label: "Memory & Skills", hint: "What each coworker knows and can do", icon: "brain" },
  { href: "/marketplace", label: "Marketplace", hint: "Free skills, agents and automations. Add them in one tap", icon: "store" },
  { href: "/connectors", label: "Connectors", hint: "Link your tools: Gmail, Slack, Notion and more", icon: "zap" },
  { href: "/missions", label: "Missions", hint: "Long jobs your coworkers run for you", icon: "activity" },
  { href: "/runs", label: "Runs", hint: "Everything running in the background", icon: "activity" },
  { href: "/vmaps", label: "Vmaps", hint: "Maps and leads", icon: "globe" },
  { href: "/vpassword", label: "vPassword", hint: "Your logins vault", icon: "shield" },
];
const ICONS = { brain: Brain, store: Store, zap: Zap, activity: Activity, globe: Globe, shield: ShieldCheck };
export function ToolsSection({ onClose }: { onClose: () => void }) {
  return (
    <div className="grid gap-3 md:grid-cols-2">
      {TOOLS.map((t) => {
        const Icon = ICONS[t.icon];
        return (
          <Link key={t.href} href={t.href} onClick={onClose} className="press flex items-center gap-3.5 rounded-3xl border border-line bg-panel p-4 shadow-panel transition-colors hover:border-gold/60">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-panel2 text-gold"><Icon size={20} /></span>
            <span className="min-w-0 flex-1">
              <span className="block text-[15px] font-medium text-ink">{t.label}</span>
              <span className="block text-[13px] leading-snug text-muted">{t.hint}</span>
            </span>
            <ChevronRight size={16} className="shrink-0 text-muted" />
          </Link>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------- Apps & downloads
export function DownloadsSection({ onClose }: { onClose: () => void }) {
  return (
    <div>
      <LocalAgentsLink />
      <Card>
        <a href={DOWNLOAD_LINKS.windows} rel="noopener noreferrer" className="press flex items-center justify-between gap-3 border-b border-line/70 pb-3.5">
          <span className="flex items-center gap-3"><Download size={18} className="text-gold" /><span><span className="block text-[15px] text-ink">Windows app</span><span className="block text-[13px] text-muted">Download the desktop app for Windows (x64).</span></span></span>
          <ChevronRight size={16} className="shrink-0 text-muted" />
        </a>
        <a href={DOWNLOAD_LINKS.macArm} rel="noopener noreferrer" className="press flex items-center justify-between gap-3 border-b border-line/70 py-3.5">
          <span className="flex items-center gap-3"><Download size={18} className="text-gold" /><span><span className="block text-[15px] text-ink">Mac app</span><span className="block text-[13px] text-muted">Download for Apple silicon. Intel build is on the Venus Dive page.</span></span></span>
          <ChevronRight size={16} className="shrink-0 text-muted" />
        </a>
        <Link href="/m" onClick={onClose} className="press flex items-center justify-between gap-3 border-b border-line/70 py-3.5">
          <span className="flex items-center gap-3"><Smartphone size={18} className="text-gold" /><span><span className="block text-[15px] text-ink">Phone app</span><span className="block text-[13px] text-muted">Ask from anywhere. Open it on your phone and add it to the home screen.</span></span></span>
          <ChevronRight size={16} className="shrink-0 text-muted" />
        </Link>
        <Link href="https://www.agenticvnus.xyz/docs" onClick={onClose} className="press flex items-center justify-between gap-3 border-b border-line/70 py-3.5">
          <span className="flex items-center gap-3"><Download size={18} className="text-gold" /><span><span className="block text-[15px] text-ink">Docs</span><span className="block text-[13px] text-muted">How AgenticVenus works, and for developers.</span></span></span>
          <ChevronRight size={16} className="shrink-0 text-muted" />
        </Link>
        <Link href="/status" onClick={onClose} className="press flex items-center justify-between gap-3 pt-3.5">
          <span className="flex items-center gap-3"><ExternalLink size={18} className="text-gold" /><span><span className="block text-[15px] text-ink">Status</span><span className="block text-[13px] text-muted">Is something down? Check here first.</span></span></span>
          <ChevronRight size={16} className="shrink-0 text-muted" />
        </Link>
      </Card>
    </div>
  );
}
