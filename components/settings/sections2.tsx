"use client";
// More Settings sections: Notifications, Keyboard shortcuts, Archived, Workspaces, Wallet.
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Archive, Bell, BellRing, Check, ChevronRight, Keyboard, Layers, Pencil, RotateCcw, Smartphone, Trash2, Volume2, Wallet } from "lucide-react";
import BotAvatar from "@/components/BotAvatar";
import LinkWalletCard from "@/components/dashboard/LinkWalletCard";
import { Card, Row, SectionTitle, Segmented, Toggle } from "@/components/settings/ui";
import { useAuth } from "@/lib/auth-context";
import { avatarFor } from "@/lib/avatar-activity";
import { lastActivity, type Chat } from "@/lib/chats";
import { playPing } from "@/lib/notify";
import {
  disableWebPush, enableWebPush, isIOS, isStandaloneApp, needsHomeScreenForPush,
  webPushStatus, type WebPushStatus,
} from "@/lib/web-notifications";
import { setPref, usePref } from "@/lib/prefs";
import { SHORTCUTS, isMac, keysOf } from "@/lib/shortcuts";
import { cleanWsName, useWorkspaces, wsOf } from "@/lib/workspaces";
import { useProfile } from "@/lib/profile";
import { toast } from "@/lib/toast";

const ago = (at: number) => {
  if (!at) return "";
  const d = Math.floor((Date.now() - at) / 86_400_000);
  return d < 1 ? "today" : d === 1 ? "yesterday" : `${d} days ago`;
};

// ---------------------------------------------------------------- Notifications
type Phone = { id: string; name: string; appVersion: string; lastSeen: number };
export function NotificationsSection() {
  const { user } = useAuth();
  const on = usePref("notify.on");
  const away = usePref("notify.away");
  const sound = usePref("notify.sound");
  const [push, setPush] = useState<WebPushStatus | "loading">("loading");
  const [pushBusy, setPushBusy] = useState(false);
  const [phones, setPhones] = useState<Phone[] | null>(null);
  const refreshPush = useCallback(async () => { setPush(await webPushStatus()); }, []);
  useEffect(() => { void refreshPush(); }, [refreshPush]);
  // Opening Settings repairs a granted-but-unsaved subscription silently
  // (mount only, so "Turn off" below is never undone by this).
  useEffect(() => {
    if (!user) return;
    void enableWebPush(user).then(refreshPush);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user]);

  const loadPhones = useCallback(async () => {
    if (!user) return;
    try {
      const res = await fetch("/api/devices", { headers: { Authorization: "Bearer " + (await user.getIdToken()) } });
      const d = await res.json().catch(() => ({}));
      setPhones(res.ok && Array.isArray(d.devices) ? d.devices : []);
    } catch { setPhones([]); }
  }, [user]);
  useEffect(() => { void loadPhones(); }, [loadPhones]);

  // The one place permission is asked for: this explicit tap.
  async function turnOnPush() {
    if (!user) return;
    setPushBusy(true);
    const ok = await enableWebPush(user, { requestPermission: true });
    setPushBusy(false);
    await refreshPush();
    toast(ok
      ? "Notifications are on for this device."
      : "Could not turn notifications on. Check the browser permission and try again.");
  }
  async function turnOffPush() {
    if (!user) return;
    setPushBusy(true);
    await disableWebPush(user);
    setPushBusy(false);
    await refreshPush();
    toast("Notifications are off for this device.");
  }

  return (
    <div>
      <SectionTitle icon={<Bell size={18} />}>Notify me about</SectionTitle>
      <Card>
        <Row label="Replies from my coworkers" hint="When a coworker writes back, finishes a task or needs you."><Toggle on={on} onChange={(v) => setPref("notify.on", v)} label="Replies from my coworkers" /></Row>
        <Row label="Only when I am not looking at that chat" hint="Stay quiet while you are reading the chat that just answered."><Toggle on={away} onChange={(v) => setPref("notify.away", v)} label="Only when away from the chat" /></Row>
        <Row label="Notification sound">
          <div className="flex items-center gap-3">
            <button type="button" onClick={playPing} className="press flex items-center gap-1.5 rounded-xl border border-line px-3 py-1.5 text-xs text-muted hover:text-ink"><Volume2 size={13} /> Test</button>
            <Toggle on={sound} onChange={(v) => setPref("notify.sound", v)} label="Notification sound" />
          </div>
        </Row>
      </Card>

      <SectionTitle icon={<BellRing size={18} />}>This device</SectionTitle>
      <Card>
        {push === "loading" && <p className="text-sm text-muted">Checking…</p>}
        {push === "on" && (
          <div className="flex items-center justify-between gap-4">
            <p className="flex items-center gap-2 text-sm text-ink"><Check size={16} className="shrink-0 text-avatar-teal" /> Notifications are on. A coworker&apos;s reply reaches this device even when AgenticVenus is closed.</p>
            <button type="button" onClick={turnOffPush} disabled={pushBusy} className="press shrink-0 rounded-xl border border-line px-4 py-2 text-sm text-muted hover:text-ink disabled:opacity-60">{pushBusy ? "Turning off…" : "Turn off"}</button>
          </div>
        )}
        {push === "off" && (
          <div className="flex items-center justify-between gap-4">
            <p className="text-sm leading-relaxed text-muted">Notifications are off on this device. Turn them on so a reply, a finished task or something needing your OK reaches you when AgenticVenus is closed.</p>
            <button type="button" onClick={turnOnPush} disabled={pushBusy || !user} className="press shrink-0 rounded-xl bg-accent px-4 py-2 text-sm font-medium text-white shadow-[0_4px_14px_rgba(91,76,245,0.3)] disabled:opacity-60">{pushBusy ? "Turning on…" : "Turn on notifications"}</button>
          </div>
        )}
        {push === "blocked" && (
          <p className="text-sm leading-relaxed text-muted">
            Notifications are blocked for AgenticVenus on this device.{" "}
            {isIOS() && isStandaloneApp()
              ? "Allow them in iPhone Settings → Notifications → AgenticVenus, then come back."
              : "Allow them in your browser's site settings (the lock icon next to the address), then come back."}
          </p>
        )}
        {push === "unsupported" && (
          <p className="text-sm leading-relaxed text-muted">
            {needsHomeScreenForPush()
              ? "On iPhone and iPad, notifications work only from the installed app (iOS 16.4 or newer). Add AgenticVenus to your Home Screen first — Share, then “Add to Home Screen” — open it from there, and turn notifications on here."
              : "This browser cannot show notifications. The sound still works, and the installed app can notify you."}
          </p>
        )}
      </Card>

      <SectionTitle icon={<Smartphone size={18} />} hint="Your phones get an alert when a task finishes or something needs your OK. This is controlled by the Android app.">Phones</SectionTitle>
      <Card>
        {phones === null && <p className="text-sm text-muted">Loading…</p>}
        {phones && phones.length === 0 && <p className="text-sm leading-relaxed text-muted">No phone yet. Sign in to the Android app and it appears here.</p>}
        {phones?.map((p) => (
          <Row key={p.id} label={p.name} hint={`${p.appVersion ? `App ${p.appVersion} · ` : ""}last seen ${ago(p.lastSeen)}`}>
            <button
              type="button"
              onClick={async () => {
                try {
                  // the server needs the token to remove it; the list never contains tokens, so ask it by id
                  const res = await fetch("/api/devices", { method: "DELETE", headers: { "Content-Type": "application/json", Authorization: "Bearer " + (await user!.getIdToken()) }, body: JSON.stringify({ id: p.id }) });
                  if (!res.ok) throw new Error();
                  setPhones((l) => (l ?? []).filter((x) => x.id !== p.id));
                  toast(`Removed ${p.name}. It will not get alerts until you sign in on it again.`);
                } catch { toast("Could not remove it. Try again."); }
              }}
              className="press rounded-xl border border-line px-3 py-1.5 text-xs text-muted hover:border-red-400/60 hover:text-red-300"
            >Remove</button>
          </Row>
        ))}
      </Card>
    </div>
  );
}

// ---------------------------------------------------------------- Keyboard shortcuts
export function ShortcutsSection() {
  const on = usePref("shortcuts.on");
  const mac = typeof navigator !== "undefined" ? isMac() : false;
  return (
    <div>
      <Card>
        <Row label="Keyboard shortcuts" hint="Turn them all off if one of them clashes with your keyboard or a browser extension."><Toggle on={on} onChange={(v) => setPref("shortcuts.on", v)} label="Keyboard shortcuts" /></Row>
      </Card>
      <SectionTitle icon={<Keyboard size={18} />}>Shortcuts</SectionTitle>
      <Card className={on ? "" : "opacity-50"}>
        {SHORTCUTS.map((s) => (
          <Row key={s.id} label={s.label} hint={s.hint}>
            <span className="flex items-center gap-1.5">
              {keysOf(s, mac).map((k, i) => (
                <kbd key={i} className="rounded-lg border border-line bg-bg px-2 py-1 text-xs font-medium text-ink shadow-[0_1px_0_rgb(var(--c-line))]">{k}</kbd>
              ))}
            </span>
          </Row>
        ))}
      </Card>
    </div>
  );
}

// ---------------------------------------------------------------- Archived
const AUTO_OPTIONS = [{ id: 0, label: "Never" }, { id: 30, label: "30 days" }, { id: 60, label: "60 days" }, { id: 90, label: "90 days" }, { id: 180, label: "180 days" }];
export function ArchivedSection({ chats, onRestore, onDelete }: { chats: Chat[]; onRestore: (id: string) => void; onDelete: (id: string) => void }) {
  const days = usePref("archive.days");
  const [confirm, setConfirm] = useState<string | null>(null);
  const archived = useMemo(() => chats.filter((c) => c.archived).sort((a, b) => lastActivity(b) - lastActivity(a)), [chats]);
  return (
    <div>
      <SectionTitle icon={<Archive size={18} />} hint="A coworker that has had no message for this long is archived when you open the dashboard. Nothing is deleted.">Auto-archive</SectionTitle>
      <Card><Segmented value={days} label="Auto-archive after" onChange={(v) => setPref("archive.days", v)} options={AUTO_OPTIONS} /></Card>

      <SectionTitle icon={<Archive size={18} />}>Archived coworkers</SectionTitle>
      {archived.length === 0 ? (
        <Card><p className="text-sm leading-relaxed text-muted">Nothing archived. Use the archive button on a coworker in the sidebar to tuck it away.</p></Card>
      ) : (
        <Card className="!p-2">
          {archived.map((c) => (
            <div key={c.id} className="flex items-center gap-3 rounded-2xl px-3 py-2.5">
              <BotAvatar color={avatarFor(c.id, c.agentColor)} size={44} animate={false} />
              <div className="min-w-0 flex-1">
                <p className="truncate text-[15px] font-medium text-ink">{c.agentName}</p>
                <p className="text-xs text-muted">{c.messages.length} message{c.messages.length === 1 ? "" : "s"} · last active {ago(lastActivity(c))}</p>
              </div>
              {confirm === c.id ? (
                <span className="flex items-center gap-1.5">
                  <button type="button" onClick={() => { setConfirm(null); onDelete(c.id); }} className="rounded-xl bg-red-500/15 px-3 py-1.5 text-xs font-medium text-red-400 hover:bg-red-500/25">Delete forever</button>
                  <button type="button" onClick={() => setConfirm(null)} className="rounded-xl px-2 py-1.5 text-xs text-muted hover:text-ink">Cancel</button>
                </span>
              ) : (
                <span className="flex items-center gap-1.5">
                  <button type="button" onClick={() => onRestore(c.id)} className="press flex items-center gap-1.5 rounded-xl border border-line px-3 py-1.5 text-xs text-ink hover:border-gold/60"><RotateCcw size={13} /> Restore</button>
                  <button type="button" onClick={() => setConfirm(c.id)} aria-label={`Delete ${c.agentName} forever`} title="Delete forever" className="rounded-full p-2 text-muted hover:text-red-400"><Trash2 size={14} /></button>
                </span>
              )}
            </div>
          ))}
        </Card>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- Workspaces
export function WorkspacesSection({ chats, onMoveChat, onRenameWorkspace }: { chats: Chat[]; onMoveChat: (chatId: string, workspace: string) => void; onRenameWorkspace: (from: string, to: string) => void }) {
  const { profile } = useProfile();
  const visible = useMemo(() => chats.filter((c) => !c.archived), [chats]);
  const ws = useWorkspaces(visible, profile.company?.trim() || "My workspace");
  const [name, setName] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  return (
    <div>
      <p className="mb-4 max-w-2xl text-sm leading-relaxed text-muted">Workspaces group your coworkers (for example one per client or business). The sidebar shows the open workspace. The first one is named after your company in your profile.</p>
      <div className="space-y-3">
        {ws.list.map((w) => {
          const members = visible.filter((c) => wsOf(c) === w.key);
          const active = ws.current === w.key;
          return (
            <Card key={w.key || "default"} className="!p-4">
              <div className="flex items-center gap-3">
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl text-base font-semibold text-white" style={{ background: `hsl(${w.hue} 62% 52%)` }}>{w.initial}</span>
                {editing === w.key ? (
                  <form className="flex min-w-0 flex-1 items-center gap-2" onSubmit={(e) => {
                    e.preventDefault();
                    const to = cleanWsName(String(new FormData(e.currentTarget).get("n") ?? ""));
                    setEditing(null);
                    if (to && to !== w.key) { onRenameWorkspace(w.key, to); ws.renamed(w.key, to); }
                  }}>
                    <input name="n" autoFocus defaultValue={w.label} maxLength={32} aria-label="Workspace name" className="min-w-0 flex-1 rounded-xl border border-line bg-bg px-3 py-2 text-sm text-ink focus:border-gold focus:outline-none" />
                    <button type="submit" className="rounded-xl bg-accent px-3 py-2 text-xs font-medium text-white">Save</button>
                  </form>
                ) : (
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[16px] font-medium text-ink">{w.label}{active && <span className="ml-2 rounded-full bg-goldSoft px-2 py-0.5 text-[11px] font-semibold text-gold">open</span>}</p>
                    <p className="text-xs text-muted">{members.length} coworker{members.length === 1 ? "" : "s"}</p>
                  </div>
                )}
                {editing !== w.key && (
                  <div className="flex shrink-0 items-center gap-1.5">
                    {!active && <button type="button" onClick={() => ws.setActive(w.key)} className="press rounded-xl border border-line px-3 py-1.5 text-xs text-ink hover:border-gold/60">Open</button>}
                    {!w.isDefault && <button type="button" onClick={() => setEditing(w.key)} aria-label={`Rename ${w.label}`} className="rounded-full p-2 text-muted hover:text-ink"><Pencil size={14} /></button>}
                    {!w.isDefault && members.length === 0 && <button type="button" onClick={() => ws.forget(w.key)} aria-label={`Remove ${w.label}`} title="Remove this empty workspace" className="rounded-full p-2 text-muted hover:text-red-400"><Trash2 size={14} /></button>}
                  </div>
                )}
              </div>
              {members.length > 0 && (
                <div className="mt-3 space-y-1 border-t border-line/70 pt-3">
                  {members.map((c) => (
                    <div key={c.id} className="flex items-center gap-3 rounded-xl px-1 py-1">
                      <BotAvatar color={avatarFor(c.id, c.agentColor)} size={32} animate={false} />
                      <span className="min-w-0 flex-1 truncate text-sm text-ink">{c.agentName}</span>
                      {ws.list.length > 1 && (
                        <select
                          aria-label={`Move ${c.agentName} to another workspace`}
                          value=""
                          onChange={(e) => { if (e.target.value !== "") onMoveChat(c.id, e.target.value === "\u0000" ? "" : e.target.value); }}
                          className="rounded-xl border border-line bg-bg px-2.5 py-1.5 text-xs text-muted focus:border-gold focus:outline-none"
                        >
                          <option value="">Move to…</option>
                          {ws.list.filter((x) => x.key !== w.key).map((x) => <option key={x.key || "default"} value={x.isDefault ? "\u0000" : x.key}>{x.label}</option>)}
                        </select>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </Card>
          );
        })}
      </div>
      <form className="mt-4 flex items-center gap-2" onSubmit={(e) => { e.preventDefault(); if (ws.create(name)) setName(""); }}>
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={32} placeholder="New workspace…" aria-label="New workspace name" className="min-w-0 flex-1 rounded-2xl border border-line bg-panel px-4 py-3 text-sm text-ink placeholder:text-muted focus:border-gold focus:outline-none" />
        <button type="submit" disabled={!cleanWsName(name)} className="press flex items-center gap-1.5 rounded-2xl bg-accent px-4 py-3 text-sm font-medium text-white disabled:opacity-40"><Layers size={15} /> Create</button>
      </form>
    </div>
  );
}

// ---------------------------------------------------------------- Wallet
export function WalletSection({ onClose }: { onClose: () => void }) {
  return (
    <div>
      <p className="mb-4 max-w-2xl text-sm leading-relaxed text-muted">When an agent needs to buy something, it asks you first. Pay with a one-time Link card, or a saved card from your vPassword.</p>
      <SectionTitle icon={<Wallet size={18} />}>Cards</SectionTitle>
      <LinkWalletCard />
      <Card className="mt-3">
        <Link href="/vpassword" onClick={onClose} className="press flex items-center justify-between gap-3">
          <span>
            <span className="block text-[15px] text-ink">Saved cards and logins</span>
            <span className="block text-[13px] text-muted">Your encrypted vault (vPassword).</span>
          </span>
          <ChevronRight size={16} className="shrink-0 text-muted" />
        </Link>
      </Card>
    </div>
  );
}
