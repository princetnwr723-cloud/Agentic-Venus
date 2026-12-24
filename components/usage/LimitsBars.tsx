"use client";

// Plan limits bars: tokens (week), cloud hours, Venus Dive minutes, own-PC
// hours, storage — with % left. Server numbers only (lib/billing-client);
// English, phone + PC, dark + light via theme tokens. Coworkers are
// unlimited on every plan, so there is deliberately no coworker bar.
import Link from "next/link";
import { Cloud, Coins, HardDrive, MonitorSmartphone, Waves } from "lucide-react";
import { useAccess } from "@/lib/billing-client";

function Bar({ icon, label, detail, pctUsed, pctLeft, warn }: {
  icon: React.ReactNode; label: string; detail: string;
  pctUsed: number; pctLeft: number; warn?: boolean;
}) {
  const used = Math.max(0, Math.min(100, pctUsed));
  return (
    <div className="rounded-3xl border border-line bg-panel p-4">
      <div className="flex items-baseline justify-between gap-3">
        <p className="flex items-center gap-1.5 text-sm font-medium text-ink">{icon} {label}</p>
        <p className={`text-sm font-semibold ${warn ? "text-amber-500" : "text-ink"}`}>{Math.round(pctLeft)}% left</p>
      </div>
      <div className="mt-3 h-2 overflow-hidden rounded-full bg-panel2" role="progressbar" aria-valuenow={Math.round(used)} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
        <div
          className={`h-full rounded-full transition-[width] ${used >= 100 ? "bg-red-500" : warn ? "bg-amber-500" : "bg-gradient-to-r from-teal-400 to-cyan-500"}`}
          style={{ width: `${Math.max(used > 0 ? 2 : 0, used)}%` }}
        />
      </div>
      <p className="mt-2 text-xs text-muted">{detail}</p>
    </div>
  );
}

const fmtTok = (n: number) => (n >= 1_000_000 ? `${Math.round((n / 1_000_000) * 10) / 10}M` : `${Math.round(n / 1000)}k`);

export default function LimitsBars() {
  const access = useAccess();
  const l = access?.limits;
  if (!access) return null;
  if (!l) return null;
  const t = l.tokens;
  const diveDetail = l.dive.combined
    ? `${Math.round(l.dive.inChat.usedMinutes)} of ${l.dive.inChat.limitMinutes ?? "∞"} minutes this month · up to ${l.dive.sessionCapMinutes} min per session`
    : `In-chat ${Math.round(l.dive.inChat.usedMinutes)}/${l.dive.inChat.limitMinutes ?? "∞"} min · standalone ${Math.round(l.dive.standalone.usedMinutes)}/${l.dive.standalone.limitMinutes ?? "∞"} min this month`;
  const divePctLeft = l.dive.combined ? l.dive.inChat.pctLeft : Math.min(l.dive.inChat.pctLeft, l.dive.standalone.pctLeft);
  return (
    <section aria-label="Plan limits" className="mb-5">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-base font-semibold text-ink">Your plan limits</h2>
        <Link href="/choose-plan" className="text-sm font-medium text-gold hover:underline">Upgrade</Link>
      </div>
      {(t.warn80 || t.exhausted) && (
        <p role="status" className={`mb-3 rounded-2xl border px-4 py-3 text-sm ${t.exhausted ? "border-red-400/50 bg-red-500/10 text-ink" : "border-amber-400/50 bg-amber-500/10 text-ink"}`}>
          {t.exhausted
            ? "Your weekly tokens are used up. New agent work is paused until Monday — your chats and files still work. Upgrade for more."
            : `You have ${Math.round(t.pctLeft)}% of this week's tokens left. It resets on Monday.`}
        </p>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <Bar
          icon={<Coins size={15} className="text-teal-400" />}
          label="Tokens this week"
          detail={`${fmtTok(t.used)} of ${t.limit ? fmtTok(t.limit) : "∞"} used · resets Monday${t.estimated ? " · includes estimates" : ""}`}
          pctUsed={t.pctUsed} pctLeft={t.pctLeft} warn={t.warn80 || t.exhausted}
        />
        <Bar
          icon={<Cloud size={15} className="text-teal-400" />}
          label="Cloud hours"
          detail={l.cloud.limitHours === null
            ? "On your own E2B key — no hour limit from us"
            : `${l.cloud.usedHours} of ${l.cloud.limitHours} hours this month · ${l.parallelCloudBrowsers} browser${l.parallelCloudBrowsers === 1 ? "" : "s"} at a time`}
          pctUsed={l.cloud.pctUsed} pctLeft={l.cloud.pctLeft} warn={l.cloud.warn80 || l.cloud.exhausted}
        />
        <Bar
          icon={<Waves size={15} className="text-teal-400" />}
          label="Venus Dive minutes"
          detail={diveDetail}
          pctUsed={100 - divePctLeft} pctLeft={divePctLeft} warn={divePctLeft <= 20}
        />
        <Bar
          icon={<MonitorSmartphone size={15} className="text-teal-400" />}
          label="Your PC agent hours"
          detail={`${l.pcAgent.usedHours} of ${l.pcAgent.limitHours ?? "∞"} hours this week · ${l.pcAgent.pcsConnected} computer${l.pcAgent.pcsConnected === 1 ? "" : "s"} · resets Monday`}
          pctUsed={l.pcAgent.pctUsed} pctLeft={l.pcAgent.pctLeft} warn={l.pcAgent.warn80 || l.pcAgent.exhausted}
        />
        <Bar
          icon={<HardDrive size={15} className="text-teal-400" />}
          label="Storage"
          detail={`${l.storage.usedGB} of ${l.storage.limitGB ?? "∞"} GB · files up to ${l.uploadMaxMB} MB each`}
          pctUsed={l.storage.pctUsed} pctLeft={l.storage.pctLeft} warn={l.storage.warn80 || l.storage.exhausted}
        />
        <div className="rounded-3xl border border-line bg-panel p-4">
          <p className="text-sm font-medium text-ink">Coworkers</p>
          <p className="mt-2 text-2xl font-semibold text-ink">Unlimited</p>
          <p className="mt-1 text-xs text-muted">
            Make as many as you want · {l.parallelAgents} running at a time · groups of up to {l.groupMax}
          </p>
        </div>
      </div>
    </section>
  );
}
