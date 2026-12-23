"use client";
import { useCallback, useEffect, useState } from "react";
import { Play, Search } from "lucide-react";
import { btnCls, inputCls, post, primaryCls, useChats } from "./api";
import { friendlyErrorText } from "@/lib/friendly-error";

type Settings = { enabled: boolean; chatId: string; tz: string; hour: number; sources: { gmail: boolean; calendar: boolean; leads: boolean; web: boolean }; topics: string[] };
type Suggestion = { title: string; why: string; doText: string; source: string };
type Brief = { day: string; suggestions: Suggestion[]; at?: number } | null;

export default function ResearchTab({ uid }: { uid: string }) {
  const chats = useChats(uid);
  const [s, setS] = useState<Settings | null>(null);
  const [brief, setBrief] = useState<Brief>(null);
  const [topics, setTopics] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const d = await post<{ settings: Settings; brief: Brief }>("/api/research", uid, { action: "get" });
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
      setS({ ...d.settings, tz: d.settings.tz === "UTC" ? tz : d.settings.tz }); setBrief(d.brief); setTopics(d.settings.topics.join("\n"));
    } catch (e) { setMsg(friendlyErrorText(e, "Could not load.")); }
  }, [uid]);
  useEffect(() => { load(); }, [load]);

  const run = async (fn: () => Promise<string>) => { setBusy(true); setMsg(""); try { setMsg(await fn()); } catch (e) { setMsg(friendlyErrorText(e, "Failed.")); } setBusy(false); };
  if (!s) return <p className="text-xs text-faint">{msg || "Loading…"}</p>;
  const save = () => run(async () => { const d = await post<{ settings: Settings }>("/api/research", uid, { action: "save", settings: { ...s, topics: topics.split("\n") } }); setS(d.settings); return "Saved."; });
  const tick = (k: keyof Settings["sources"]) => (
    <label key={k} className="flex items-center gap-1.5 text-xs text-ink"><input type="checkbox" checked={s.sources[k]} onChange={(e) => setS({ ...s, sources: { ...s.sources, [k]: e.target.checked } })} />{{ gmail: "Gmail", calendar: "Calendar", leads: "Leads", web: "Web topics" }[k]}</label>
  );

  return (
    <div className="space-y-8">
      <section>
        <h2 className="flex items-center gap-2 text-sm font-semibold text-ink"><Search size={15} className="text-gold" /> Morning research</h2>
        <p className="mt-1 text-xs text-muted">Every morning the agent looks through your mail, calendar and leads (and the topics you follow) and brings you a short list of suggestions. It is strictly read-only: it cannot send, reply, draft or change anything. Nothing is done until you say yes to a suggestion.</p>
        <div className="mt-3 grid gap-3 rounded-lg border border-line bg-panel p-3 md:grid-cols-2">
          <label className="flex items-center gap-2 text-sm text-ink md:col-span-2"><input type="checkbox" checked={s.enabled} onChange={(e) => setS({ ...s, enabled: e.target.checked })} /> Run every morning</label>
          <select value={s.chatId} onChange={(e) => setS({ ...s, chatId: e.target.value })} className={inputCls}>
            <option value="">Which chat (it uses that chat’s connectors and model)…</option>
            {chats.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
          </select>
          <div className="flex items-center gap-2 text-xs text-muted">Start at <input type="number" min={0} max={23} value={s.hour} onChange={(e) => setS({ ...s, hour: Number(e.target.value) })} className={inputCls + " !w-16"} /> o’clock ({s.tz})</div>
          <div className="flex flex-wrap gap-4 md:col-span-2">{(["gmail", "calendar", "leads", "web"] as const).map(tick)}</div>
          <textarea value={topics} onChange={(e) => setTopics(e.target.value)} rows={3} placeholder={"Topics to watch on the web, one per line (e.g. a competitor, a city, a product)"} className={inputCls + " md:col-span-2"} />
          <div className="flex gap-2 md:col-span-2">
            <button disabled={busy} onClick={save} className={primaryCls}>Save</button>
            <button disabled={busy || !s.chatId} onClick={() => run(async () => { await post("/api/research", uid, { action: "run_now" }); return "Started. Watch it in the Activity tab; the suggestions appear here when it finishes."; })} className={btnCls}><Play size={12} className="mr-1 inline" />Run now</button>
          </div>
          {msg && <p className="text-[11px] text-gold md:col-span-2">{msg}</p>}
        </div>
      </section>

      <section>
        <h2 className="text-sm font-semibold text-ink">Latest suggestions {brief ? <span className="font-normal text-faint">· {brief.day}</span> : null}</h2>
        <div className="mt-2 space-y-2">
          {!brief && <p className="text-xs text-faint">Nothing yet. Press “Run now” to try it.</p>}
          {brief?.suggestions.map((x, i) => (
            <div key={i} className="rounded-lg border border-line bg-panel p-3">
              <p className="text-sm font-medium text-ink">{x.title}</p>
              {x.why && <p className="mt-0.5 text-xs text-muted">{x.why}</p>}
              {x.source && <p className="mt-0.5 text-[11px] text-faint">Source: {x.source}</p>}
              {x.doText && !/^nothing needs you/i.test(x.title) && (
                <div className="mt-2 flex items-center gap-2">
                  <button disabled={busy} onClick={() => run(async () => { await post("/api/research", uid, { action: "act", text: x.doText }); return `Started: ${x.doText} — anything that sends or pays will ask you first.`; })} className={btnCls}>Yes, do it</button>
                  <span className="truncate text-[11px] text-faint">{x.doText}</span>
                </div>
              )}
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
