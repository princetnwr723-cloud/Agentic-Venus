"use client";

import { memo, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowUp, ChevronRight, Menu, Plus, X } from "lucide-react";
import BotAvatar from "@/components/BotAvatar";
import VenusDiveLogo from "@/components/VenusDiveLogo";
import LanguageSwitcher from "@/components/LanguageSwitcher";
import { MENUS, PROMPTS, PROVIDERS } from "@/components/landing2/data";
import type { AvatarColor } from "@/lib/bots";

const av = (c: string) => c as AvatarColor;

export function Brand({ size = 34 }: { size?: number }) {
  return (
    <Link href="/" className="l2-brand" aria-label="AgenticVenus home" style={{ display: "inline-flex", alignItems: "center", gap: 10 }}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/logo.png" alt="" width={size} height={size} style={{ borderRadius: 10 }} />
      <span style={{ fontSize: 22, fontWeight: 600, letterSpacing: "-0.03em" }}>AgenticVenus</span>
    </Link>
  );
}

export function Nav({ signedIn, onDownload, onSignin, onPrimary }: { signedIn: boolean; onDownload: () => void; onSignin: () => void; onPrimary: () => void }) {
  const [open, setOpen] = useState<string | null>(null);
  const [mobile, setMobile] = useState(false);
  const ref = useRef<HTMLElement>(null);

  useEffect(() => {
    const away = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(null); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { setOpen(null); setMobile(false); } };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc); };
  }, []);

  return (
    <header className="l2-nav" ref={ref}>
      <div className="l2-wrap l2-nav-in">
        <Brand />
        <nav className="l2-links" aria-label="Main">
          {MENUS.map((m) => (
            <div key={m.label} className={`l2-dd${open === m.label ? " open" : ""}`} onMouseEnter={() => setOpen(m.label)} onMouseLeave={() => setOpen(null)}>
              <button type="button" className="l2-link" aria-expanded={open === m.label} onClick={() => setOpen(open === m.label ? null : m.label)}>
                {m.label} <ChevronRight size={15} />
              </button>
              <div className="l2-menu" role="menu">
                {m.items.map((i) => (
                  <Link key={i.t} href={i.href} role="menuitem" onClick={() => setOpen(null)}>
                    {i.t}{i.d && <small>{i.d}</small>}
                  </Link>
                ))}
              </div>
            </div>
          ))}
          <a className="l2-link" href="#pricing">Pricing</a>
          <Link className="l2-link l2-dive-link" href="/venus-dive"><VenusDiveLogo size={22} />Venus Dive</Link>
        </nav>
        <div className="l2-nav-right">
          <span className="l2-hide-m"><LanguageSwitcher /></span>
          {!signedIn && <button type="button" className="l2-pill l2-hide-m" onClick={onSignin}>Sign in</button>}
          {!signedIn && <Link className="l2-link l2-hide-m" href="/login?mode=signin">Open web app</Link>}
          <button type="button" className="l2-pill white" onClick={signedIn ? onPrimary : onDownload}>{signedIn ? "Dashboard" : "Download"}</button>
          <button type="button" className="l2-burger" aria-label="Menu" onClick={() => setMobile((v) => !v)}>{mobile ? <X size={20} /> : <Menu size={20} />}</button>
        </div>
      </div>
      <div className={`l2-mobile${mobile ? " open" : ""}`}>
        {MENUS.map((m) => (
          <details key={m.label}>
            <summary>{m.label}</summary>
            {m.items.map((i) => <Link key={i.t} href={i.href} onClick={() => setMobile(false)}>{i.t}</Link>)}
          </details>
        ))}
        <a href="#pricing" onClick={() => setMobile(false)}>Pricing</a>
        <Link href="/venus-dive" onClick={() => setMobile(false)} className="l2-dive-mobile"><VenusDiveLogo size={26} />Venus Dive</Link>
        <a href="#download" onClick={() => setMobile(false)}>Download</a>
        {!signedIn && <a href="#" onClick={(e) => { e.preventDefault(); setMobile(false); onSignin(); }}>Sign in</a>}
      </div>
    </header>
  );
}

/** Types a prompt, holds it, erases it, then types the next. Stops the moment the visitor focuses the box. */
function useTyper(on: boolean) {
  const [text, setText] = useState("");
  const [i, setI] = useState(0);
  useEffect(() => {
    if (!on) return;
    if (typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) { setText(PROMPTS[0]); return; }
    const full = PROMPTS[i % PROMPTS.length];
    let n = 0, dir = 1, timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      n += dir;
      setText(full.slice(0, n));
      if (dir === 1 && n >= full.length) { dir = -1; timer = setTimeout(tick, 2200); return; }
      if (dir === -1 && n <= 0) { setI((v) => v + 1); return; }
      timer = setTimeout(tick, dir === 1 ? 38 : 16);
    };
    timer = setTimeout(tick, 400);
    return () => clearTimeout(timer);
  }, [on, i]);
  return { text, idx: i };
}

export function Hero({ onRun }: { onRun: (prompt: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [mine, setMine] = useState("");
  const { text, idx } = useTyper(!editing);
  const prov = PROVIDERS[idx % PROVIDERS.length];
  const value = editing ? mine : text;
  const send = () => onRun(value.trim() || PROMPTS[0]);

  return (
    <section className="l2-hero" id="top">
      <div className="l2-hero-glow" aria-hidden="true" />
      <Roamers />
      <div className="l2-wrap">
        <span className="l2-badge"><b>NEW</b> Android app on the way · Free to start on your own AI key</span>
        <h1 className="l2-h1">Meet AI <span className="l4-chip"><BotAvatar color={av("bd.cw-pink:#e6338f")} size={44} />Teammates</span><br />that get the job done.</h1>
        <p className="l2-sub">Connect Gmail. Your teammate finds the work and asks — just say yes. It runs on the AI you already pay for, and nothing sends, posts or pays without your approval.</p>

        <div className="l2-prompt">
          <textarea
            aria-label="Describe a job"
            rows={2}
            value={value}
            placeholder="Describe a job..."
            onFocus={() => { if (!editing) { setMine(text); setEditing(true); } }}
            onChange={(e) => { setEditing(true); setMine(e.target.value); }}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } }}
          />
          <div className="l2-prompt-row">
            <span className="l2-chip" style={{ ["--dot" as string]: prov.c }}><i />{prov.n}</span>
            <button type="button" className="l2-pill warm lg" onClick={send}>Run it <ArrowUp size={18} style={{ transform: "rotate(45deg)" }} /></button>
          </div>
        </div>
        <div className="l2-ideas">
          {PROMPTS.slice(0, 4).map((p) => (
            <button key={p} type="button" className="l2-idea" onClick={() => { setEditing(true); setMine(p); }}>{p}</button>
          ))}
        </div>
        <Link href="/venus-dive" className="l2-dive-hero">
          <VenusDiveLogo size={30} />
          <span><b>Venus Dive</b><small>Tap it in any chat. Your agent works on your live screen.</small></span>
          <em aria-hidden="true">&rarr;</em>
        </Link>
        <p className="l2-works">Works with the AI you already pay for</p>
        <div className="l5-ai">
          {[["Claude","anthropic.com"],["ChatGPT","chatgpt.com"],["Gemini","gemini.google.com"],["Grok","x.ai"],["DeepSeek","deepseek.com"]].map(([n, d]) => (
            // eslint-disable-next-line @next/next/no-img-element
            <span key={n}><img src={`https://www.google.com/s2/favicons?domain=${d}&sz=64`} alt="" />{n}</span>
          ))}
        </div>

        <AppWindowM />
      </div>
    </section>
  );
}

const SIDE: { n: string; s: string; c: string }[] = [
  { n: "Research", s: "brief on Northwind ready.", c: "bd.cw-sky:#38bdf8" },
  { n: "Recruiter", s: "3 intros drafted, held for you.", c: "bd.cw-blue:#2f6df6" },
  { n: "Expense Manager", s: "report filed. 9 receipts.", c: "bd.cw-orange:#f5a524" },
  { n: "Social Media", s: "4 posts queued for the week.", c: "bd.cw-pink:#e6338f" },
  { n: "QA Tester", s: "2 regressions, screenshots attached.", c: "bd.cw-mint:#1fb99a" },
];

const Roamers = memo(function Roamers() {
  return (
    <>
      <div className="l2-roam" style={{ left: "5%", top: 130, ["--d" as string]: "9s" }} aria-hidden="true"><BotAvatar color={av("bd.cw-violet:#7c4dff")} size={74} /></div>
      <div className="l2-roam" style={{ right: "6%", top: 90, ["--d" as string]: "11s", ["--dl" as string]: "-3s" }} aria-hidden="true"><BotAvatar color={av("bd.cw-pink:#e6338f")} size={64} /></div>
      <div className="l2-roam" style={{ left: "9%", top: 470, ["--d" as string]: "10s", ["--dl" as string]: "-6s" }} aria-hidden="true"><BotAvatar color={av("bd.cw-orange:#f5a524")} size={58} /></div>
      <div className="l2-roam" style={{ right: "8%", top: 500, ["--d" as string]: "12s", ["--dl" as string]: "-1s" }} aria-hidden="true"><BotAvatar color={av("bd.cw-mint:#1fb99a")} size={68} /></div>
    </>
  );
});

function AppWindow() {
  return (
    <div className="l2-win" aria-label="The AgenticVenus app">
      <aside className="l2-win-side">
        <div className="l2-dots"><i /><i /><i /><span><b>&#8981;</b><b>+</b></span></div>
        <div className="l2-pinned">
          {[["Chief of Staff", "bd.cw-slab-violet:#8b5cf6"], ["Accounting", "bd.cw-orange:#fb923c"], ["Inbox Manager", "bd.cw-violet:#7c4dff"]].map(([n, c], k) => (
            <div key={n} className={`l2-pin${k === 1 ? " on" : ""}`}><BotAvatar color={av(c)} size={46} /><span>{n}</span></div>
          ))}
        </div>
        {SIDE.map((r) => (
          <div key={r.n} className="l2-row"><BotAvatar color={av(r.c)} size={42} /><div><b>{r.n}</b><small>{r.s}</small></div></div>
        ))}
      </aside>
      <div className="l2-win-main">
        <div className="l2-win-top"><span><BotAvatar color={av("bd.cw-orange:#fb923c")} size={28} /> Accounting</span></div>
        <div className="l2-chat">
          <div className="l2-time">17:19</div>
          <div className="l2-msg me" style={{ ["--t" as string]: "0.4s" }}>Send me every unpaid invoice from this month</div>
          <div className="l2-msg bot" style={{ ["--t" as string]: "1.3s" }}>On it. Looking in Gmail and your invoice sheet.</div>
          <div className="l2-msg card" style={{ ["--t" as string]: "2.3s" }}>
            <div className="l2-kv"><span>Found</span><div>3 unpaid invoices</div></div>
            <div className="l2-kv"><span>Wrote</span><div>3 reminders in your voice</div></div>
            <div className="l2-kv"><span>Sends</span><div>When you say yes</div></div>
          </div>
        </div>
        <div className="l2-composer"><b><Plus size={16} /></b>Message Accounting<em><ArrowUp size={18} /></em></div>
      </div>
    </div>
  );
}

const AppWindowM = memo(AppWindow);
