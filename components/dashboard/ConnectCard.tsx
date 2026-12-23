"use client";

import { useEffect, useRef, useState } from "react";
import { CheckCircle2, ExternalLink, LoaderCircle } from "lucide-react";
import AppLogo from "@/components/connectors/AppLogo";

/** What the server puts into a ```composio block (see composio.connect in lib/tools/composio-tools.ts).
 *  Defensive extraction (model wrote composio.connect({...}) as text, old messages) lives in
 *  lib/connect-card-core.ts and is re-exported here for the thread. */
export type { ConnectCardData } from "@/lib/connect-card-core";
export { extractConnectCards } from "@/lib/connect-card-core";
import type { ConnectCardData } from "@/lib/connect-card-core";
import { friendlyErrorText } from "@/lib/friendly-error";
import { openExternalFullPage, openExternalPage } from "@/lib/auth-providers";

const BLOCK = /^```composio\n([\s\S]*?)\n```\s*$/;

/** A message that is exactly one composio block becomes a card. Anything malformed stays an ordinary message. */
export function parseConnectCard(text: string): ConnectCardData | null {
  const m = BLOCK.exec(text.trim());
  if (!m) return null;
  try {
    const j = JSON.parse(m[1]) as Partial<ConnectCardData>;
    if (j.v !== 1) return null;
    if (typeof j.app !== "string" || !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(j.app)) return null;
    if (typeof j.name !== "string" || j.name.length > 80) return null;
    if (typeof j.chatId !== "string" || !/^[A-Za-z0-9_-]{4,160}$/.test(j.chatId)) return null;
    let logo = "";
    if (typeof j.logo === "string" && /^\/logos\/[a-z0-9_-]+\.svg$/i.test(j.logo)) logo = j.logo;
    else try { const u = new URL(String(j.logo ?? "")); if (u.protocol === "https:" && /(^|\.)composio\.dev$/.test(u.hostname)) logo = u.toString(); } catch { /* no logo */ }
    return { v: 1, app: j.app, name: j.name, logo, chatId: j.chatId };
  } catch { return null; }
}

async function api(body: Record<string, unknown>) {
  const res = await fetch("/api/composio", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(typeof d.error === "string" ? d.error : "Something went wrong.");
  return d as { connected?: string[]; url?: string };
}

export default function ConnectCard({ card }: { card: ConnectCardData }) {
  const [clicked, setClicked] = useState(false);
  const [connected, setConnected] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  const check = async (fresh: boolean): Promise<boolean> => {
    try { return Boolean((await api({ action: "state", chatId: card.chatId, fresh })).connected?.includes(card.app)); } catch { return false; }
  };

  // an old card in the history may already be connected
  useEffect(() => { void check(false).then((ok) => { if (ok && alive.current) setConnected(true); }); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);

  // after the click: look every 3 seconds for up to 6 minutes
  useEffect(() => {
    if (!clicked || connected) return;
    let n = 0;
    const t = setInterval(async () => {
      n += 1;
      if (await check(true)) { if (alive.current) setConnected(true); clearInterval(t); }
      else if (n >= 120) clearInterval(t);
    }, 3000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clicked, connected]);

  async function connect() {
    setBusy(true); setErr("");
    // iPad/iPhone/installed app: full page, so the provider sign-in gets a
    // working keyboard (a sheet there may never show one). Browser: new tab,
    // opened inside the tap so it is never popup-blocked.
    const fullPage = openExternalFullPage();
    const w = fullPage ? null : window.open("", "_blank");
    try {
      const r = await api({ action: "connect", app: card.app, chatId: card.chatId, scope: "chat" });
      if (!r.url) throw new Error("No sign-in link came back.");
      if (fullPage) window.location.assign(r.url);
      else if (w) w.location.href = r.url; else window.location.assign(r.url);
      setClicked(true);
    } catch (e) { w?.close(); setErr(friendlyErrorText(e, "Could not start the sign-in.")); }
    setBusy(false);
  }

  return (
    <div className="w-full min-w-[240px] max-w-sm">
      <div className="flex items-center gap-3">
        <AppLogo src={card.logo} slug={card.app} name={card.name} size={44} />
        <div className="min-w-0">
          <p className="truncate text-sm font-medium text-ink">{card.name}</p>
          <p className="truncate text-[11px] text-muted">Sign in on {card.name}&apos;s own page</p>
        </div>
      </div>
      {connected ? (
        <p className="mt-3 flex items-center gap-1.5 text-xs text-avatar-teal"><CheckCircle2 size={15} /> Connected. The agent can use {card.name} now.</p>
      ) : (
        <>
          <button type="button" disabled={busy} onClick={() => void connect()} className="mt-3 inline-flex items-center gap-1.5 rounded-md bg-white px-3.5 py-2 text-xs font-medium text-bg hover:opacity-90 disabled:opacity-60">
            {busy ? <LoaderCircle size={12} className="animate-spin" /> : <ExternalLink size={12} />} Connect {card.name}
          </button>
          <p className="mt-2 text-[11px] leading-relaxed text-muted">
            {clicked ? "Finish signing in, then come back here. This turns green by itself when it is done." : "The sign-in page opens. The agent never sees your password."}
          </p>
          {err && <p className="mt-1.5 text-[11px] text-red-400">{err}</p>}
        </>
      )}
    </div>
  );
}
