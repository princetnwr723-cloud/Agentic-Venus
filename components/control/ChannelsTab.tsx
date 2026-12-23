"use client";
import { useCallback, useEffect, useState } from "react";
import { MessageCircle } from "lucide-react";
import { btnCls, inputCls, post, primaryCls, useChats } from "./api";
import { friendlyErrorText } from "@/lib/friendly-error";

type Info = { configured: boolean; phoneNumberId: string; owner: string; chatId: string; verifyToken: string; webhookUrl: string };

export default function ChannelsTab({ uid }: { uid: string }) {
  const chats = useChats(uid);
  const [i, setI] = useState<Info | null>(null);
  const [f, setF] = useState({ phoneNumberId: "", owner: "", chatId: "", accessToken: "", appSecret: "" });
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try { const d = await post<Info>("/api/channels/whatsapp-cloud", uid, { action: "get" }); setI(d); setF((x) => ({ ...x, phoneNumberId: d.phoneNumberId, owner: d.owner, chatId: d.chatId })); }
    catch (e) { setMsg(friendlyErrorText(e, "Could not load.")); }
  }, [uid]);
  useEffect(() => { load(); }, [load]);
  const run = async (fn: () => Promise<string>) => { setBusy(true); setMsg(""); try { setMsg(await fn()); } catch (e) { setMsg(friendlyErrorText(e, "Failed.")); } setBusy(false); };
  const copy = (t: string) => navigator.clipboard?.writeText(t).then(() => setMsg("Copied.")).catch(() => {});

  return (
    <div className="space-y-4">
      <h2 className="flex items-center gap-2 text-sm font-semibold text-ink"><MessageCircle size={15} className="text-gold" /> WhatsApp (Meta Cloud API)</h2>
      <p className="text-xs text-muted">Talk to your agent on WhatsApp directly through Meta’s free Cloud API (no Twilio). Approvals arrive with Yes / No buttons. Only your own number is answered; every message is checked against Meta’s signature. The token and app secret go straight into the encrypted vault and are never shown again.</p>
      <ol className="list-decimal space-y-1 pl-5 text-xs text-muted">
        <li>At developers.facebook.com create an app (type Business) and add the WhatsApp product.</li>
        <li>From “API setup” copy the <b>Phone number ID</b> and a (permanent) <b>access token</b>; from App settings → Basic copy the <b>App secret</b>.</li>
        <li>Fill in the form below and save, then paste the two values shown under it into WhatsApp → Configuration → Webhook, and subscribe to “messages”.</li>
      </ol>
      <div className="grid gap-2 rounded-lg border border-line bg-panel p-3 md:grid-cols-2">
        <input value={f.phoneNumberId} onChange={(e) => setF({ ...f, phoneNumberId: e.target.value })} placeholder="Phone number ID" className={inputCls} />
        <input value={f.owner} onChange={(e) => setF({ ...f, owner: e.target.value })} placeholder="Your WhatsApp number with country code, digits only" className={inputCls} />
        <input type="password" value={f.accessToken} onChange={(e) => setF({ ...f, accessToken: e.target.value })} placeholder={i?.configured ? "Access token (leave empty to keep)" : "Access token"} className={inputCls} autoComplete="off" />
        <input type="password" value={f.appSecret} onChange={(e) => setF({ ...f, appSecret: e.target.value })} placeholder={i?.configured ? "App secret (leave empty to keep)" : "App secret"} className={inputCls} autoComplete="off" />
        <select value={f.chatId} onChange={(e) => setF({ ...f, chatId: e.target.value })} className={inputCls + " md:col-span-2"}>
          <option value="">Which chat should WhatsApp talk to…</option>
          {chats.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
        </select>
        <div className="flex flex-wrap gap-2 md:col-span-2">
          <button disabled={busy} className={primaryCls} onClick={() => run(async () => { const d = await post<Info>("/api/channels/whatsapp-cloud", uid, { action: "save", ...f }); setI(d); setF((x) => ({ ...x, accessToken: "", appSecret: "" })); return "Saved."; })}>Save</button>
          {i?.configured && <button disabled={busy} className={btnCls} onClick={() => run(async () => { await post("/api/channels/whatsapp-cloud", uid, { action: "test" }); return "Test message sent to your WhatsApp."; })}>Send test message</button>}
          {i?.configured && <button disabled={busy} className={btnCls} onClick={() => run(async () => { const d = await post<Info>("/api/channels/whatsapp-cloud", uid, { action: "remove" }); setI(d); return "Disconnected."; })}>Disconnect</button>}
        </div>
        {msg && <p className="text-[11px] text-gold md:col-span-2">{msg}</p>}
      </div>
      {i?.configured && (
        <div className="space-y-2 rounded-lg border border-line bg-panel p-3 text-xs">
          <p className="text-muted">Paste these into Meta (WhatsApp → Configuration → Webhook):</p>
          <div className="flex items-center gap-2"><code className="min-w-0 flex-1 truncate rounded bg-bg px-2 py-1 text-ink">{i.webhookUrl}</code><button className={btnCls} onClick={() => copy(i.webhookUrl)}>Copy URL</button></div>
          <div className="flex items-center gap-2"><code className="min-w-0 flex-1 truncate rounded bg-bg px-2 py-1 text-ink">{i.verifyToken}</code><button className={btnCls} onClick={() => copy(i.verifyToken)}>Copy verify token</button></div>
        </div>
      )}
    </div>
  );
}
