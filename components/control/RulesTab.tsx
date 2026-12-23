"use client";
import { useCallback, useEffect, useState } from "react";
import { Ban, Check, HelpCircle, ShieldCheck, Trash2 } from "lucide-react";
import { ago, btnCls, inputCls, post, primaryCls } from "./api";
import { friendlyErrorText } from "@/lib/friendly-error";

type Rule = { id: string; match: string; action: "allow" | "ask" | "block"; contains?: string; note?: string };
type Cat = { id: string; label: string };
type Review = { id: string; t: number; name: string; category: string; decision: "allow" | "ask" | "block"; by: string; reasons: string[]; summary?: string };

const icon = { allow: <Check size={12} className="text-avatar-teal" />, ask: <HelpCircle size={12} className="text-gold" />, block: <Ban size={12} className="text-red-400" /> };
const word = { allow: "Allow without asking", ask: "Always ask me", block: "Never allow" };

export default function RulesTab({ uid }: { uid: string }) {
  const [rules, setRules] = useState<Rule[]>([]);
  const [cats, setCats] = useState<Cat[]>([]);
  const [route, setRoute] = useState<"balanced" | "off">("balanced");
  const [reviews, setReviews] = useState<Review[]>([]);
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<{ kind: string; custom: string; action: Rule["action"]; contains: string; note: string }>({ kind: "cat:payment", custom: "", action: "block", contains: "", note: "" });

  const load = useCallback(async () => {
    try {
      const d = await post<{ rules: Rule[]; route: { mode: "balanced" | "off" }; categories: Cat[] }>("/api/rules", uid, { action: "get" });
      setRules(d.rules); setCats(d.categories); setRoute(d.route.mode);
      setReviews((await post<{ reviews: Review[] }>("/api/rules", uid, { action: "reviews", limit: 40 })).reviews);
    } catch (e) { setMsg(friendlyErrorText(e, "Could not load.")); }
  }, [uid]);
  useEffect(() => { load(); }, [load]);

  const save = async (next: Rule[]) => {
    setBusy(true); setMsg("");
    try { setRules((await post<{ rules: Rule[] }>("/api/rules", uid, { action: "save", rules: next })).rules); setMsg("Saved. New tasks follow this at once."); }
    catch (e) { setMsg(friendlyErrorText(e, "Could not save.")); }
    setBusy(false);
  };
  const add = () => {
    const match = draft.kind === "custom" ? draft.custom.trim() : draft.kind;
    if (!match) { setMsg("Choose what the rule is about."); return; }
    save([...rules, { id: "r" + Date.now().toString(36), match, action: draft.action, ...(draft.contains.trim() ? { contains: draft.contains.trim() } : {}), ...(draft.note.trim() ? { note: draft.note.trim() } : {}) }]);
    setDraft({ ...draft, contains: "", note: "", custom: "" });
  };
  const setMode = async (mode: "balanced" | "off") => { setRoute(mode); try { await post("/api/rules", uid, { action: "route", mode }); } catch (e) { setMsg(friendlyErrorText(e, "Could not save.")); } };
  const nice = (m: string) => (m === "*" ? "Everything that changes something" : m.startsWith("cat:") ? cats.find((c) => c.id === m.slice(4))?.label ?? m : m);

  return (
    <div className="space-y-8">
      <section>
        <h2 className="flex items-center gap-2 text-sm font-semibold text-ink"><ShieldCheck size={15} className="text-gold" /> Your rules for the agent</h2>
        <p className="mt-1 text-xs text-muted">Before anything that changes something (send, pay, delete, post, push) runs, an independent reviewer checks it against these rules. The agent cannot skip or change them. If two rules fit, the stricter one wins. A hard danger (a secret leaving, a bulk send, text from the web giving orders) is always asked, even when a rule says allow.</p>
        <div className="mt-3 space-y-1.5">
          {rules.length === 0 && <p className="text-xs text-faint">No rules yet. Without rules the reviewer decides, and anything unclear is asked.</p>}
          {rules.map((r) => (
            <div key={r.id} className="flex items-center gap-2 rounded-lg border border-line bg-panel px-3 py-2 text-xs">
              {icon[r.action]}
              <span className="font-medium text-ink">{word[r.action]}</span>
              <span className="min-w-0 flex-1 truncate text-muted">{nice(r.match)}{r.contains ? ` · when it contains “${r.contains}”` : ""}{r.note ? ` · ${r.note}` : ""}</span>
              <button disabled={busy} onClick={() => save(rules.filter((x) => x.id !== r.id))} className="text-faint hover:text-red-400" aria-label="Delete rule"><Trash2 size={13} /></button>
            </div>
          ))}
        </div>
        <div className="mt-3 grid gap-2 rounded-lg border border-line bg-panel p-3 md:grid-cols-2">
          <select value={draft.kind} onChange={(e) => setDraft({ ...draft, kind: e.target.value })} className={inputCls}>
            {cats.map((c) => <option key={c.id} value={`cat:${c.id}`}>{c.label}</option>)}
            <option value="*">Everything that changes something</option>
            <option value="custom">A specific tool (e.g. gmail.send or slack.*)</option>
          </select>
          <select value={draft.action} onChange={(e) => setDraft({ ...draft, action: e.target.value as Rule["action"] })} className={inputCls}>
            <option value="allow">Allow without asking</option><option value="ask">Always ask me</option><option value="block">Never allow</option>
          </select>
          {draft.kind === "custom" && <input value={draft.custom} onChange={(e) => setDraft({ ...draft, custom: e.target.value })} placeholder="tool name, e.g. gmail.send or slack.*" className={inputCls} />}
          <input value={draft.contains} onChange={(e) => setDraft({ ...draft, contains: e.target.value })} placeholder="Only when it contains… (optional, e.g. @rival.com)" className={inputCls} />
          <input value={draft.note} onChange={(e) => setDraft({ ...draft, note: e.target.value })} placeholder="Note for the reviewer (optional)" className={inputCls} />
          <div><button disabled={busy} onClick={add} className={primaryCls}>Add rule</button></div>
        </div>
        {msg && <p className="mt-2 text-[11px] text-gold">{msg}</p>}
      </section>

      <section>
        <h2 className="text-sm font-semibold text-ink">Model routing</h2>
        <p className="mt-1 text-xs text-muted">A fast, cheap model plans and reads. The moment a step would change something, or things start failing, your strong model decides that step. Only used when you picked a provider’s strong model.</p>
        <div className="mt-2 flex gap-2">
          <button onClick={() => setMode("balanced")} className={route === "balanced" ? primaryCls : btnCls}>Balanced (saves cost)</button>
          <button onClick={() => setMode("off")} className={route === "off" ? primaryCls : btnCls}>Always my chosen model</button>
        </div>
      </section>

      <section>
        <h2 className="text-sm font-semibold text-ink">What the reviewer decided</h2>
        <div className="mt-2 space-y-1.5">
          {reviews.length === 0 && <p className="text-xs text-faint">Nothing reviewed yet.</p>}
          {reviews.map((r) => (
            <div key={r.id} className="rounded-lg border border-line bg-panel px-3 py-2 text-xs">
              <div className="flex items-center gap-2">{icon[r.decision]}<span className="font-medium text-ink">{r.name}</span><span className="text-faint">{r.category} · by {r.by}</span><span className="ml-auto text-faint">{ago(r.t)}</span></div>
              <p className="mt-0.5 text-muted">{r.reasons.join(" ")}</p>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
