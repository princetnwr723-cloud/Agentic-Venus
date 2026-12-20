"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowUpRight, Check, Code2, Lock, Monitor, PhoneCall } from "lucide-react";
import BotAvatar from "@/components/BotAvatar";
import { gradientArt } from "@/lib/gradient-art";
import type { AvatarColor } from "@/lib/bots";

const av = (c: string) => c as AvatarColor;

/* ---------- Ask in seconds / You stay in charge ---------- */
const LEVELS = ["Ask me before anything", "Ask only for sending and paying", "Do it, tell me after"];

export function Duo() {
  const [lvl, setLvl] = useState(0);
  return (
    <section className="l2-sec" id="features">
      <div className="l2-wrap">
        <p className="l2-eyebrow">What it does</p>
        <h2 className="l2-h2" style={{ marginTop: 14 }}>Everything you need to put<br />teammates to work.</h2>
        <div className="l2-duo">
          <article className="l2-card blue">
            <h3>Ask in seconds</h3>
            <p>Say what you want in plain words. Your teammate opens the real apps and does it.</p>
            <div className="l2-bubble">Send me every unpaid invoice from this month</div>
            <div className="l2-mini">
              <div className="l2-mini-head">
                <BotAvatar color={av("bd.cw-orange:#fb923c")} size={44} />
                <div><b>Accounting</b><small>just now</small></div>
                <span className="done">Done</span>
              </div>
              <div className="l2-kv"><span>Found</span><div>3 unpaid invoices in Gmail</div></div>
              <div className="l2-kv"><span>Total</span><div>$4,280 across 3 clients</div></div>
              <div className="l2-kv"><span>Next</span><div>Reminders ready for your yes</div></div>
            </div>
          </article>
          <article className="l2-card pink">
            <h3>You stay in charge</h3>
            <p>Choose how much each teammate may do alone. You can change it any time.</p>
            <div className="l2-radio" role="radiogroup" aria-label="Autonomy">
              {LEVELS.map((t, i) => (
                <button key={t} type="button" role="radio" aria-checked={lvl === i} className={`l2-opt${lvl === i ? " on" : ""}`} onClick={() => setLvl(i)}>
                  <i />{t}
                </button>
              ))}
            </div>
            <div className="l2-toast"><span className="l2-tick"><Check size={22} /></span>{lvl === 0 ? "3 emails waiting for your yes" : lvl === 1 ? "3 drafts ready, sending needs you" : "3 emails sent"}</div>
          </article>
        </div>
      </div>
    </section>
  );
}

/* ---------- weekly schedule ---------- */
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri"];
const ROWS: { n: string; c: string; slots: [number, string, string][] }[] = [
  { n: "Inbox Manager", c: "bd.cw-violet:#7c4dff", slots: [[0, "8:00", "v"], [1, "8:00", "v"], [2, "8:00", "v"], [3, "8:00", "v"], [4, "8:00", "v"]] },
  { n: "Accounting", c: "bd.cw-orange:#fb923c", slots: [[0, "10:30", "o"], [4, "16:00", "o"]] },
  { n: "Social Media", c: "bd.cw-pink:#e6338f", slots: [[1, "12:00", "p"], [3, "12:00", "p"]] },
  { n: "QA Tester", c: "bd.cw-mint:#1fb99a", slots: [[2, "14:00", "t"]] },
];

export function Schedule() {
  return (
    <section className="l2-wrap">
      <article className="l2-card violet l2-sched">
        <div>
          <h3>Day and night, on a schedule</h3>
          <p>Routines run while you sleep. Open the app to find the work done and only the decisions left.</p>
        </div>
        <div className="l2-grid" aria-label="A weekly schedule of routines">
          <span />{DAYS.map((d) => <span key={d} className="dow">{d}</span>)}
          {ROWS.map((r, ri) => (
            <Row key={r.n} r={r} ri={ri} />
          ))}
          <i className="l2-now" aria-hidden="true" />
          <div className="l2-addrow"><b>+</b>Add a routine</div>
        </div>
      </article>
    </section>
  );
}

function Row({ r, ri }: { r: (typeof ROWS)[number]; ri: number }) {
  return (
    <>
      <div className="who"><BotAvatar color={av(r.c)} size={34} /><span>{r.n}</span></div>
      {DAYS.map((_, d) => {
        const s = r.slots.find((x) => x[0] === d);
        return s ? <div key={d} className={`l2-slot ${s[2]}`} style={{ ["--dl" as string]: `${(ri + d) * 0.4}s` }}>{s[1]}</div> : <span key={d} />;
      })}
    </>
  );
}

/* ---------- four feature tiles ---------- */
const TILES = [
  { t: "Cloud PC", d: "A computer of their own, so work continues when your laptop is shut.", s: "tile-cloud", g: <Monitor size={30} /> },
  { t: "Venus Call", d: "Teammates make real phone calls and book, confirm and chase for you.", s: "tile-call", g: <PhoneCall size={30} /> },
  { t: "Venus Code", d: "Build and ship websites and apps from one sentence.", s: "tile-code", g: <Code2 size={30} /> },
  { t: "V Password", d: "Budgets and daily limits for anything that costs money.", s: "tile-pass", g: <Lock size={30} /> },
];

export function Quad() {
  return (
    <section className="l2-wrap">
      <div className="l2-quad">
        {TILES.map((x) => (
          <div key={x.t} className="l2-tile l2-grain" style={{ background: gradientArt(x.s) }}>
            <span className="glyph">{x.g}</span>
            <div><h3>{x.t}</h3><p>{x.d}</p></div>
          </div>
        ))}
      </div>
    </section>
  );
}

/* ---------- coworker gate demo ---------- */
const GATE_APPS = [
  { id: "gmail", n: "Gmail", slug: "gmail" },
  { id: "hubspot", n: "HubSpot", slug: "hubspot" },
  { id: "slack", n: "Slack", slug: "slack" },
];

export function GateDemo() {
  const [on, setOn] = useState<Record<string, boolean>>({});
  const need = ["gmail", "hubspot"];
  const missing = need.filter((k) => !on[k]);
  const ready = missing.length === 0;
  return (
    <section className="l2-wrap">
      <div className="l2-gate">
        <div className="l2-gate-copy">
          <p className="l2-eyebrow">Coworkers</p>
          <h3 style={{ marginTop: 14 }}>Trained on your apps. Works only when they are connected.</h3>
          <p>Every coworker in the Marketplace is trained for one job on specific apps. Until those apps are connected it stays put and tells you exactly what is missing, so it never guesses.</p>
          <div style={{ marginTop: 28 }}><Link href="/marketplace?tab=bots" className="l2-pill white">Browse coworkers</Link></div>
        </div>
        <div className="l2-gate-demo">
          <div className={`l2-bot${ready ? " ready" : ""}`}>
            <BotAvatar color={av("bd.cw-blue:#2f6df6")} size={54} />
            <div>
              <b>Sales Closer</b>
              <small>{ready ? "Ready. Working your pipeline." : `Waiting for ${missing.map((k) => GATE_APPS.find((a) => a.id === k)!.n).join(" and ")}`}</small>
            </div>
          </div>
          <div className="l2-apps">
            {GATE_APPS.map((a) => (
              <button key={a.id} type="button" className={`l2-app${on[a.id] ? " on" : ""}`} aria-pressed={!!on[a.id]} onClick={() => setOn((s) => ({ ...s, [a.id]: !s[a.id] }))}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={`https://logos.composio.dev/api/${a.slug}`} alt="" loading="lazy" onError={(e) => { (e.currentTarget as HTMLImageElement).style.visibility = "hidden"; }} />
                {a.n}
                <span className="st">{on[a.id] ? "Connected" : need.includes(a.id) ? "Connect" : "Not needed"}</span>
              </button>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

/* ---------- rings ---------- */
const SATS = [
  { n: "Claude", c: "#e8825c", s: 380, sp: 46, dl: 0 },
  { n: "ChatGPT", c: "#10a37f", s: 380, sp: 46, dl: -15 },
  { n: "Gemini", c: "#5fa6f0", s: 380, sp: 46, dl: -30 },
  { n: "Grok", c: "#b3b3bb", s: 540, sp: 70, dl: -10 },
  { n: "DeepSeek", c: "#4d6bfe", s: 540, sp: 70, dl: -45 },
];

export function Rings() {
  return (
    <section className="l2-wrap">
      <div className="l2-rings">
        <div className="l2-rings-copy">
          <h2 className="l2-h2">Your AI.<br />Your plan.</h2>
          <p>Bring the key or the plan you already have. Claude, ChatGPT, Gemini, Grok or DeepSeek. We never mark up your AI.</p>
        </div>
        <div className="l2-orbit" aria-hidden="true">
          <div className="l2-oin">
            <i className="l2-ring" style={{ ["--s" as string]: "380px", ["--sp" as string]: "46s" }} />
            <i className="l2-ring" style={{ ["--s" as string]: "540px", ["--sp" as string]: "70s", ["--a" as string]: "140deg" }} />
            <i className="l2-ring" style={{ ["--s" as string]: "700px", ["--sp" as string]: "100s", ["--a" as string]: "260deg" }} />
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <div className="l2-core"><img src="/logo.png" alt="" /></div>
            {SATS.map((s) => (
              <div key={s.n} className="l2-sat" style={{ ["--s" as string]: `${s.s}px`, ["--sp" as string]: `${s.sp}s`, ["--dl" as string]: `${s.dl}s` }}>
                <span><i style={{ ["--c" as string]: s.c }} />{s.n}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

/* ---------- three steps ---------- */
export function Steps3() {
  const [step, setStep] = useState(0);
  const steps = [
    ["Connect your AI", "Use your own API key or your ChatGPT plan. In the PC app, coding agents also run on your Claude plan, ChatGPT plan or OpenCode."],
    ["Hire a teammate", "Pick a ready-made coworker or describe the job yourself."],
    ["Teammates get the job done", "They work on their own computer and come back only for decisions."],
  ];
  const ai = [["ChatGPT plan", "chatgpt.com"], ["Claude API key", "anthropic.com"], ["Google API key", "gemini.google.com"], ["OpenRouter API key", "openrouter.ai"], ["OpenCode on your PC", "opencode.ai"]];
  return (
    <section className="l2-sec">
      <div className="l2-wrap l6-steps">
        <div>
          <h2 className="l2-h2">Three simple steps<br />to start for free.</h2>
          {steps.map(([t, d], i) => (
            <div key={t} className="l6-step">
              <button type="button" aria-expanded={step === i} onClick={() => setStep(i)}><i>{i + 1}</i>{t}</button>
              {step === i && <p>{d}</p>}
            </div>
          ))}
          <a className="l6-cta" href="/login?mode=signup">Start now for free ›</a>
        </div>
        <div className="l6-panel">
          <h3>AI providers</h3>
          <p>What your teammates run on.</p>
          {ai.map(([n, d]) => (
            // eslint-disable-next-line @next/next/no-img-element
            <div key={n}><img src={`https://www.google.com/s2/favicons?domain=${d}&sz=64`} alt="" /><b>{n}</b><span>Connect</span></div>
          ))}
        </div>
      </div>
    </section>
  );
}

/* ---------- marketplace strip ---------- */
const STRIP = [
  { n: "Taste", k: "Skill", m: "Design", href: "/marketplace?tab=skills&q=Taste" },
  { n: "Grill Me", k: "Skill", m: "Thinking", href: "/marketplace?tab=skills&q=Grill" },
  { n: "Inbox Cleaner", k: "Coworker", m: "Needs Gmail or Outlook", href: "/marketplace?tab=bots&q=Inbox%20Cleaner" },
  { n: "Impeccable UI", k: "Skill", m: "Design", href: "/marketplace?tab=skills&q=Impeccable" },
  { n: "Sales Closer", k: "Coworker", m: "Needs HubSpot and mail", href: "/marketplace?tab=bots&q=Sales%20Closer" },
];

export function MarketStrip() {
  return (
    <section className="l2-sec" id="market">
      <div className="l2-wrap">
        <div className="l2-head-row">
          <h2 className="l2-h2">Skills and coworkers,<br />ready to add.</h2>
          <Link href="/marketplace" className="l2-more">Open the Marketplace</Link>
        </div>
        <div className="l2-strip">
          {STRIP.map((s) => (
            <Link key={s.n} href={s.href} className="l2-tcard">
              <div className="l2-art" style={{ background: gradientArt(s.n) }}>
                <span className="title">{s.n}</span>
                <span className="go"><ArrowUpRight size={20} /></span>
                <span className="tag">{s.k}</span>
              </div>
              <div className="nm">{s.n}</div>
              <div className="meta">{s.m}</div>
            </Link>
          ))}
        </div>
      </div>
    </section>
  );
}
