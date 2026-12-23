"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Check, Clock, Globe, Plus, ShieldCheck, Sparkles } from "lucide-react";
import BotAvatar from "@/components/BotAvatar";
import { useAuth } from "@/lib/auth-context";
import { BUILTIN } from "@/lib/marketplace-data";
import { CONNECTORS, KIND_LABEL, permsOf, scheduleText, type Listing } from "@/lib/marketplace-core";
import { gradientArt } from "@/lib/gradient-art";
import { altsOf } from "@/lib/coworker-gate";
import type { AvatarColor } from "@/lib/bots";
import "./listing.css";

const LOGO_SLUG: Record<string, string> = { google: "gmail", microsoft: "outlook", github_oauth: "github", notion_oauth: "notion", x: "twitter", meta: "facebook" };
const logoOf = (id: string) => `https://logos.composio.dev/api/${LOGO_SLUG[id] ?? id}`;
const TAB: Record<Listing["kind"], string> = { agent: "bots", skill: "skills", automation: "routines" };
const NOUN: Record<Listing["kind"], string> = { agent: "bots", skill: "skills", automation: "routines" };
const href = (id: string) => `/marketplace/${encodeURIComponent(id)}`;

function Tile({ l, size }: { l: Listing; size: number }) {
  return (
    <span className="lp-tile" style={{ width: size, height: size, background: gradientArt(l.name) }}>
      {l.kind === "agent"
        ? <BotAvatar color={((l.color as AvatarColor) || "teal") as AvatarColor} size={Math.round(size * 0.62)} />
        : <b style={{ fontSize: size * 0.4 }}>{l.name.slice(0, 1)}</b>}
    </span>
  );
}

function AppTile({ id }: { id: string }) {
  const [bad, setBad] = useState(false);
  const name = CONNECTORS[id] ?? id;
  return (
    <Link href="/marketplace?tab=apps" className="lp-card">
      <div className="lp-art" style={{ background: gradientArt(`app-${id}`) }}>
        <span className="lp-logo">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {bad ? <b>{name[0]}</b> : <img src={logoOf(id)} alt="" loading="lazy" onError={() => setBad(true)} />}
        </span>
      </div>
      <div className="lp-cap"><span>{name}</span></div>
    </Link>
  );
}

export default function ListingPage({ id }: { id: string }) {
  const router = useRouter();
  const { user } = useAuth();
  const [community, setCommunity] = useState<Listing[] | null>(null);
  const builtin = useMemo(() => BUILTIN.find((x) => x.id === id), [id]);

  useEffect(() => {
    if (builtin) return;
    let alive = true;
    fetch("/api/marketplace").then((r) => r.json()).then((d) => { if (alive) setCommunity(Array.isArray(d.items) ? d.items : []); }).catch(() => { if (alive) setCommunity([]); });
    return () => { alive = false; };
  }, [builtin]);

  const l = builtin ?? community?.find((x) => x.id === id);
  const [faq, setFaq] = useState(0);
  const add = () => router.push(`/marketplace?add=${encodeURIComponent(id)}`);

  if (!l) {
    return (
      <main className="lp"><Header user={!!user} />
        <div className="lp-wrap" style={{ paddingTop: 120 }}>
          {community === null ? <p className="lp-muted">Loading…</p> : <><h1 className="lp-h1">Not found</h1><p className="lp-muted">This listing is gone or the link is wrong.</p><Link href="/marketplace" className="lp-btn">Back to the Marketplace</Link></>}
        </div>
      </main>
    );
  }

  const apps = (l.kind === "agent" ? l.agent?.requires : l.needs)?.flatMap((r) => altsOf(r)).filter((x, i, a) => a.indexOf(x) === i) ?? [];
  const gated = l.kind === "agent" && !!l.agent?.requires?.length;
  const skills = l.kind === "agent" ? l.agent?.skills ?? [] : l.kind === "skill" && l.skill ? [l.skill] : [];
  const appNames = (l.kind === "agent" ? l.agent?.requires : l.needs)?.map((r) => altsOf(r).map((a) => CONNECTORS[a] ?? a).join(" or ")) ?? [];
  const more = BUILTIN.filter((x) => x.kind === l.kind && x.category === l.category && x.id !== l.id).slice(0, 4);
  const date = l.createdAt ? new Date(l.createdAt).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" }) : "Official listing";
  const steps: React.ReactNode[] = [
    <>Get AgenticVenus on your computer, or use it in the browser.</>,
    <>Press <b>Add to AgenticVenus</b> on this page{l.fields?.length ? <>, fill in the few details it asks for,</> : null} then <b>{l.kind === "agent" ? "Add this coworker" : "Add"}</b>.</>,
    apps.length
      ? <>Connect {appNames.join(" and ")} in <b>Connect apps</b>{gated ? <>. {l.name} waits until they are connected.</> : <>, if they are not connected yet.</>}</>
      : <>Nothing to connect. It works with what you already have.</>,
    l.kind === "automation" || l.routine ? <>Turn it on when you want it. It stays off until you do.</> : l.kind === "skill" ? <>Ask for it by name in any chat and it is used.</> : <>Say hello in its chat and give it the first job.</>,
  ];
  const faqs: [string, string][] = [
    ["What does it need?", apps.length ? `${l.name} needs ${appNames.join(" and ")}. ${gated ? "It does nothing until they are connected, and it tells you what is missing." : "Connect them once and it can use them."}` : `Nothing extra. ${l.name} uses what your account already has.`],
    ["Does it cost anything?", "Marketplace listings cost nothing extra. Running your agent needs a plan or trial ($1 for 3 days, then $29/mo), and your AI provider's own fees and limits apply on your account."],
    ["Can it do things on its own?", l.kind === "automation" || l.routine ? "Only on the schedule it shows, and only after you turn it on. You can switch it off any time." : "It works when you ask. Sending or paying always follows the autonomy level you chose for the chat."],
    ["Is it safe to add?", "A listing is only text and settings. It cannot run code by itself, and it never touches your other chats."],
  ];

  return (
    <main className="lp">
      <Header user={!!user} />
      <div className="lp-hero">
        <div className="lp-wrap">
          <div className="lp-head">
            <Tile l={l} size={144} />
            <div>
              <h1 className="lp-h1">{l.name}</h1>
              <p className="lp-sub">{l.tagline}</p>
            </div>
          </div>
          <button type="button" className="lp-btn" onClick={add}><Globe size={20} /> Add to AgenticVenus</button>

          <div className="lp-banner" style={{ background: gradientArt(l.name) }}>
            {l.kind === "agent"
              ? <BotAvatar color={((l.color as AvatarColor) || "teal") as AvatarColor} size={190} />
              : <span className="lp-bigname">{l.name}</span>}
          </div>
          <div className="lp-pills">
            <span>{l.category}</span>
            <span>by {l.author || "AgenticVenus"}{l.official && <ShieldCheck size={15} />}</span>
            <span>v1.0.0</span>
            <span>{date}</span>
            <span>{KIND_LABEL[l.kind]}</span>
          </div>
        </div>
      </div>

      <div className="lp-wrap">
        <section className="lp-sec">
          <h2 className="lp-h2">What {l.name} does</h2>
          <p className="lp-lead">{l.tagline}</p>
          <ul className="lp-perms">{permsOf(l).map((p) => <li key={p}><Check size={18} />{p}</li>)}</ul>
        </section>

        {(skills.length > 0 || l.routine) && (
          <section className="lp-sec">
            <h2 className="lp-h2">Skills and routines</h2>
            <div className="lp-list">
              {l.routine && <div className="lp-item"><b><Clock size={18} /> Scheduled routine</b><p>Runs {scheduleText(l.routine.schedule)}. Off until you turn it on.</p></div>}
              {skills.map((s) => <div key={s.name} className="lp-item"><b><Sparkles size={18} /> {s.name}</b><p>{s.description}</p></div>)}
            </div>
          </section>
        )}

        {apps.length > 0 && (
          <section className="lp-sec">
            <div className="lp-row"><h2 className="lp-h2">Apps it uses</h2><Link href="/marketplace?tab=apps" className="lp-more">All apps</Link></div>
            <div className="lp-grid">{apps.map((a) => <AppTile key={a} id={a} />)}</div>
          </section>
        )}

        <section className="lp-sec">
          <h2 className="lp-h2">Add {l.name}</h2>
          <div className="lp-steps">
            {steps.map((s, i) => <div key={i} className="lp-step"><span>{i + 1}</span><p>{s}</p></div>)}
          </div>
          <button type="button" className="lp-btn" style={{ marginTop: 26 }} onClick={add}><Plus size={20} /> Add to AgenticVenus</button>
        </section>

        <section className="lp-sec">
          <h2 className="lp-h2">Questions</h2>
          <div className="lp-faq">
            {faqs.map(([q, a], i) => (
              <div key={q} className={i === faq ? "open" : ""}>
                <button type="button" aria-expanded={i === faq} onClick={() => setFaq(i === faq ? -1 : i)}>{q}<Plus size={20} /></button>
                {i === faq && <p>{a}</p>}
              </div>
            ))}
          </div>
        </section>

        {more.length > 0 && (
          <section className="lp-sec">
            <div className="lp-row"><h2 className="lp-h2">More {l.category.toLowerCase()} {NOUN[l.kind]}</h2><Link href={`/marketplace?tab=${TAB[l.kind]}&cat=${encodeURIComponent(l.category)}`} className="lp-more">All {NOUN[l.kind]}</Link></div>
            <div className="lp-grid">
              {more.map((m) => (
                <Link key={m.id} href={href(m.id)} className="lp-card">
                  <div className="lp-art" style={{ background: gradientArt(m.name) }}>
                    {m.kind === "agent" ? <BotAvatar color={((m.color as AvatarColor) || "teal") as AvatarColor} size={96} /> : <span className="lp-cardname">{m.name}</span>}
                  </div>
                  <div className="lp-cap"><span>{m.name}</span><em>{m.category}</em></div>
                </Link>
              ))}
            </div>
          </section>
        )}
      </div>
    </main>
  );
}

function Header({ user }: { user: boolean }) {
  return (
    <header className="lp-nav">
      <div className="lp-nav-in">
        <Link href="/marketplace" className="lp-back"><ArrowLeft size={18} /> Marketplace</Link>
        <Link href={user ? "/dashboard" : "/"} className="lp-pillw">{user ? "Dashboard" : "Home"}</Link>
      </div>
    </header>
  );
}
