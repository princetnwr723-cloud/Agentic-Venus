"use client";
// "About": the owner's own details (name, mobile number, company ...) and Night / Light mode.
// The agent can read and change the same details (profile.get / profile.set), so a change made in chat shows up here by itself.
import { useEffect, useState } from "react";
import { Brain, Check, LayoutGrid, Loader2, Monitor, Moon, Puzzle, SlidersHorizontal, Sun, User, X, Palette } from "lucide-react";
import BotAvatar from "@/components/BotAvatar";
import { useAuth } from "@/lib/auth-context";
import { useProfile, shownName, type Profile } from "@/lib/profile";
import { useTheme } from "@/lib/theme";
import { DEFAULT_HEADER, HEADER_BUTTONS, MAX_HEADER_BUTTONS, setHeaderButtons, useHeaderButtons } from "@/lib/header-prefs";
import { friendlyErrorText } from "@/lib/friendly-error";

const FIELDS: Array<[keyof Pick<Profile, "name" | "phone" | "company" | "role" | "location" | "website">, string, string, string]> = [
  ["name", "Name", "Your name", "text"], ["phone", "Mobile number", "+91 98765 43210", "tel"], ["company", "Company", "Where you work", "text"],
  ["role", "Role", "What you do", "text"], ["location", "City / Country", "Where you are", "text"], ["website", "Website", "https://", "url"],
];

type Tab = "profile" | "look" | "header" | "agents";
const TABS: Array<[Tab, string, React.ReactNode]> = [
  ["profile", "Profile", <User key="p" size={19} />],
  ["look", "Look", <Palette key="l" size={19} />],
  ["header", "Header", <SlidersHorizontal key="h" size={19} />],
  ["agents", "Agents", <Brain key="a" size={19} />],
];

/** What every coworker has of its own (the same four ideas for every agent). */
const OWN: Array<[string, string, React.ReactNode]> = [
  ["Its own memory", "It keeps what you told it once: your customers, your tone, what not to do again.", <Brain key="m" size={22} />],
  ["Its own skills", "The steps of its job, written down. Teach it a new one and it does it the same way every time.", <Puzzle key="s" size={22} />],
  ["Its own apps", "Your tools, connected once: it signs in and works in them on its own.", <LayoutGrid key="a" size={22} />],
  ["Its own computer", "A screen of its own in the cloud, to open your apps and click through them like a person.", <Monitor key="c" size={22} />],
];

export default function AboutModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { user } = useAuth();
  const { profile, reload, save } = useProfile();
  const [theme, setTheme] = useTheme();
  const headerKeys = useHeaderButtons();
  const [draft, setDraft] = useState<Profile>(profile);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [err, setErr] = useState("");
  const [tab, setTab] = useState<Tab>("profile");

  useEffect(() => { if (open) { setErr(""); setSaved(false); setTab("profile"); void reload().then(setDraft); } }, [open, reload]);
  useEffect(() => { if (!open) return; const k = (e: KeyboardEvent) => e.key === "Escape" && onClose(); window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, [open, onClose]);
  if (!open) return null;

  const dirty = (Object.keys(draft) as Array<keyof Profile>).some((k) => ["name", "phone", "company", "role", "location", "website", "bio"].includes(k) && (draft[k] ?? "") !== (profile[k] ?? ""));
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setErr(""); setSaved(false);
    try {
      const { name, phone, company, role, location, website, bio } = draft;
      setDraft(await save({ name, phone, company, role, location, website, bio }));
      setSaved(true); setTimeout(() => setSaved(false), 1800);
    } catch (e2) { setErr(friendlyErrorText(e2, "Could not save.")); }
    setBusy(false);
  }
  const inp = "w-full rounded-md border border-line bg-bg px-3 py-2 text-sm text-ink placeholder:text-faint focus:border-gold focus:outline-none";
  const since = user?.metadata?.creationTime ? new Date(user.metadata.creationTime).toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" }) : "";

  const tile = (active: boolean) =>
    `press flex flex-col items-center gap-1.5 rounded-2xl border px-2 py-3 text-[13px] font-medium transition-colors ${active ? "border-gold/60 bg-goldSoft text-ink" : "border-line bg-panel2/60 text-muted hover:text-ink"}`;
  const name = shownName(draft, user?.email);

  return (
    <div className="fixed inset-0 z-[55] flex items-stretch justify-end bg-black/50 p-0 sm:p-3" onClick={onClose}>
      <form onSubmit={submit} className="cc-in flex h-full w-full flex-col overflow-hidden border border-line bg-panel shadow-2xl sm:max-w-[440px] sm:rounded-[28px]" onClick={(e) => e.stopPropagation()}>
        <div className="relative shrink-0 px-5 pb-4 pt-5 text-center" style={{ background: "radial-gradient(70% 90% at 50% 0%, rgb(var(--c-gold) / 0.16), transparent 75%)" }}>
          <button type="button" onClick={onClose} className="absolute right-4 top-4 rounded-full p-1.5 text-muted hover:bg-panel2 hover:text-ink" aria-label="Close"><X size={18} /></button>
          <div className="float-y mx-auto flex h-[104px] w-[104px] items-center justify-center drop-shadow-[0_10px_26px_rgba(91,76,245,0.35)]">
            <BotAvatar color="bd.cw-visor:#5b4cf5" size={104} />
          </div>
          <h2 className="mt-2 truncate text-[20px] font-semibold text-ink">{name}</h2>
          <p className="truncate text-sm text-muted">{draft.role || user?.email}</p>
          {since && <p className="mt-0.5 text-[11px] text-faint">Member since {since}</p>}
        </div>

        <div className="grid shrink-0 grid-cols-4 gap-2 px-4 pb-3">
          {TABS.map(([k, label, icon]) => (
            <button key={k} type="button" onClick={() => setTab(k)} aria-pressed={tab === k} className={tile(tab === k)}>{icon}{label}</button>
          ))}
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
          {tab === "profile" && (
            <div className="space-y-3">
              <div><label className="mb-1 block text-[11px] text-muted">Email (your login)</label><input className={`${inp} opacity-70`} value={user?.email ?? ""} readOnly /></div>
              {FIELDS.map(([k, label, ph, type]) => (
                <div key={k}><label className="mb-1 block text-[11px] text-muted" htmlFor={`ab-${k}`}>{label}</label><input id={`ab-${k}`} type={type} className={inp} placeholder={ph} value={draft[k]} maxLength={k === "website" ? 200 : k === "phone" ? 24 : 80} onChange={(e) => setDraft({ ...draft, [k]: e.target.value })} /></div>
              ))}
              <div><label className="mb-1 block text-[11px] text-muted" htmlFor="ab-bio">About me</label><textarea id="ab-bio" rows={3} maxLength={600} className={inp} placeholder="A few lines about you and your work. Your agents can use this." value={draft.bio} onChange={(e) => setDraft({ ...draft, bio: e.target.value })} /></div>
              <p className="text-[11px] leading-relaxed text-faint">Your agents can also change these in chat: “my number is …”, “change my name to …”, “night mode on”.</p>
            </div>
          )}

          {tab === "look" && (
            <div>
              <p className="mb-2 text-xs font-medium uppercase tracking-wider text-faint">Appearance</p>
              <div className="grid grid-cols-2 gap-2">
                {([["dark", "Night mode", <Moon key="m" size={15} />], ["light", "Light mode", <Sun key="s" size={15} />]] as const).map(([k, label, icon]) => (
                  <button key={k} type="button" onClick={() => setTheme(k)} aria-pressed={theme === k} className={`flex items-center justify-center gap-2 rounded-2xl border py-3 text-sm transition-colors ${theme === k ? "border-gold bg-goldSoft text-ink" : "border-line text-muted hover:text-ink"}`}>{icon}{label}{theme === k && <Check size={14} />}</button>
                ))}
              </div>
            </div>
          )}

          {tab === "header" && (
            <div>
              <p className="mb-1 text-xs font-medium uppercase tracking-wider text-faint">Header buttons</p>
              <p className="mb-3 text-[11px] text-muted">Pick up to three buttons for the dashboard header on tablet and computer, beside your buddy. On a phone the header always shows just the Browser button. The rest stay in Settings.</p>
              <div className="mb-2 grid grid-cols-2 gap-2">
                {HEADER_BUTTONS.map((b) => {
                  const on = headerKeys.includes(b.key);
                  return (
                    <button key={b.key} type="button" aria-pressed={on} disabled={!on && headerKeys.length >= MAX_HEADER_BUTTONS} onClick={() => setHeaderButtons(on ? headerKeys.filter((k) => k !== b.key) : [...headerKeys, b.key])} className={`flex items-center justify-between gap-2 rounded-2xl border px-3 py-2.5 text-left text-xs transition-colors disabled:opacity-40 ${on ? "border-gold bg-goldSoft text-ink" : "border-line text-muted hover:text-ink"}`}>
                      <span className="min-w-0 truncate">{b.label}</span>{on && <Check size={13} className="shrink-0" />}
                    </button>
                  );
                })}
              </div>
              <button type="button" onClick={() => setHeaderButtons(DEFAULT_HEADER)} className="text-[11px] text-faint underline hover:text-muted">Reset to default</button>
            </div>
          )}

          {tab === "agents" && (
            <div>
              <h3 className="mb-3 text-[22px] font-semibold leading-tight text-ink">Each coworker is independent.</h3>
              <div className="space-y-2.5">
                {OWN.map(([title, text, icon]) => (
                  <div key={title} className="flex items-start gap-3.5 rounded-3xl border border-line bg-bg/60 p-4 shadow-panel">
                    <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-panel2 text-ink">{icon}</span>
                    <div className="min-w-0">
                      <p className="text-[16px] font-semibold text-ink">{title}</p>
                      <p className="mt-0.5 text-[13px] leading-relaxed text-muted">{text}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {tab === "profile" && (
          <div className="shrink-0 border-t border-line bg-panel px-4 py-3">
            {err && <p className="mb-2 rounded-lg border border-red-900/50 bg-red-950/40 px-3 py-2 text-xs text-red-300">{err}</p>}
            <button type="submit" disabled={busy || !dirty} className="flex w-full items-center justify-center gap-2 rounded-2xl bg-accent py-3 text-sm font-medium text-white shadow-[0_6px_20px_rgba(91,76,245,0.35)] hover:opacity-90 disabled:opacity-50 disabled:shadow-none">{busy && <Loader2 size={14} className="animate-spin" />}{saved ? "Saved ✓" : "Save"}</button>
          </div>
        )}
      </form>
    </div>
  );
}
