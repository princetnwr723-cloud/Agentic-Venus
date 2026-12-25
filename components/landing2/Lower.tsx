"use client";

import { useState } from "react";
import Link from "next/link";
import { Check, Globe, Minus, Plus, } from "lucide-react";
import BotAvatar from "@/components/BotAvatar";
import LanguageSwitcher from "@/components/LanguageSwitcher";
import { Brand } from "@/components/landing2/Top";
import { DOWNLOADS, FAQ, FOOTER, INCLUDED } from "@/components/landing2/data";
import { PLANS, paidPlansOpen, COMING_SOON_TEXT } from "@/lib/plans";
import type { PlanId } from "@/lib/plans";
import type { AvatarColor } from "@/lib/bots";
import { isTrialPlan, trialOfferCopy } from "@/lib/trial-core";

const av = (c: string) => c as AvatarColor;

/* ---------- pricing (data comes from lib/plans.ts, read only) ---------- */
export function Pricing({ current, cancelled, onFree, onPaid, trialOffer }: { current: PlanId | null; cancelled?: boolean; onFree: () => void; onPaid: (id: PlanId) => void; trialOffer?: "eligible" | "new" | "none" }) {
  const open = paidPlansOpen();
  return (
    <section className="l2-sec" id="pricing">
      <div className="l2-wrap">
        <p className="l2-eyebrow">Pricing</p>
        <h2 className="l2-h2" style={{ marginTop: 14 }}>Pick your plan.</h2>
        <p className="l2-lead">Start your trial to run your agent. Your AI runs on your own key or plan; plans decide how much cloud computer your team gets.</p>
        <div className="l2-plans">
          {PLANS.filter((p) => p.price > 0).map((p) => {
            const free = p.price === 0;
            const hot = !!p.badge;
            const here = current === p.id && !cancelled;
            const currentPrice = current ? PLANS.find((x) => x.id === current)?.price ?? 0 : 0;
            const lower = current !== null && p.price < currentPrice;
            const locked = (!free && !open) || lower;
            const trial = !free && open && !here && !lower && isTrialPlan(p.id) &&
              (trialOffer === "eligible" || trialOffer === "new") && !(current && current !== "free")
              ? trialOfferCopy(p.id) : null;
            return (
              <article key={p.id} className={`l2-plan${hot ? " hot" : ""}`}>
                <header><h3>{p.name}</h3>{p.badge && <span className="badge">{p.badge}</span>}</header>
                <div className="l2-price">{free ? "Free" : trial ? trial.headline.split(" for ")[0] : `$${p.price}`}{trial ? <small>for 3 days, then ${p.price}/mo</small> : !free && <small>/ month</small>}</div>
                {trial && <p className="l2-ptag">Billed monthly</p>}
                <p className="l2-ptag">{p.tagline}</p>
                <button
                  type="button"
                  className={`l2-pill ${hot ? "warm" : "white"}`}
                  aria-disabled={locked || here}
                  title={locked ? COMING_SOON_TEXT : undefined}
                  onClick={() => { if (locked || here) return; free ? onFree() : onPaid(p.id); }}
                >
                  {here ? "Your plan" : lower ? "Included in your plan" : locked ? "Paused" : trial ? `Start for ${trial.headline.split(" for ")[0]}` : current === p.id && cancelled ? `Renew ${p.name}` : `Get ${p.name}`}
                </button>
                <div className="l2-big">{p.cloudHours === null ? "Own key" : `${p.cloudHours}h`}<small>{p.cloudHours === null ? "cloud computer on your own E2B key" : "cloud computer every month"}</small></div>
                <ul className="l2-feat">
                  {p.features.slice(0, 7).map((f) => (
                    <li key={f.label} className={f.included ? "" : "off"}>
                      {f.included ? <Check size={18} /> : <Minus size={18} />}
                      <span>{f.label}{f.note && <> <em>{f.note}</em></>}</span>
                    </li>
                  ))}
                </ul>
              </article>
            );
          })}
        </div>
        <div className="l2-incl">
          <h3>Every plan includes</h3>
          <ul>{INCLUDED.map((t) => <li key={t}><Check size={18} />{t}</li>)}</ul>
        </div>
        <p className="l2-fine">AI provider fees and limits apply on your own account.</p>
      </div>
    </section>
  );
}

/* ---------- faq ---------- */
export function Faq() {
  const [open, setOpen] = useState<number | null>(null);
  const [tab, setTab] = useState(0);
  const TABS = [["General", [0, 5]], ["How it works", [1, 2, 3]], ["Plans & billing", [4]]] as const;
  return (
    <section className="l2-sec" id="faq">
      <div className="l2-wrap l5-faq">
        <div>
          <h2 className="l2-h2">Frequently asked questions.</h2>
          <p className="l2-lead">Something missing? The <Link href="/docs" style={{ textDecoration: "underline" }}>docs</Link> go deeper.</p>
        </div>
        <div className="l5-tabs">
          {TABS.map(([n], i) => <button key={n} type="button" aria-pressed={tab === i} onClick={() => { setTab(i); setOpen(null); }}>{n}</button>)}
        </div>
        <div className="l5-list">
          {TABS[tab][1].map((i) => [FAQ[i], i] as const).map(([f, i]) => (
            <div key={f.q} className={`l2-qa${open === i ? " open" : ""}`}>
              <button type="button" className="l2-q" aria-expanded={open === i} onClick={() => setOpen(open === i ? null : i)}>
                {f.q}<Plus size={22} />
              </button>
              <div className="l2-a"><div><p>{f.a}</p></div></div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

/* ---------- download ---------- */
const logo = (src: string) => <img src={src} alt="" width={40} height={40} />; // eslint-disable-line @next/next/no-img-element
const OS_ICON: Record<string, React.ReactNode> = {
  web: <Globe size={40} />, mac: logo("https://cdn.simpleicons.org/apple"), win: logo("https://www.google.com/s2/favicons?domain=microsoft.com&sz=128"), linux: logo("https://cdn.simpleicons.org/linux/000000"),
};

export function Download() {
  return (
    <section className="l2-sec" id="download">
      <div className="l2-wrap">
        <h2 className="l2-h2">Get AgenticVenus.</h2>
        <p className="l2-lead">Use it in the browser, or install the desktop app — tap Venus Dive in any chat and your agent works on your live screen.</p>
        <div className="l2-dl">
          {DOWNLOADS.map((d) => (
            <article key={d.id} className="l2-os" style={{ ["--g" as string]: d.glow }}>
              <div className="top"><span className="ico">{OS_ICON[d.id]}</span><span className="av">Available</span></div>
              <h3>{d.name}</h3>
              <p>{d.note}</p>
              <ul>
                {d.links.map((l) => (
                  <li key={l.t}>
                    {l.ext
                      ? <a href={l.href} rel="noopener noreferrer">{l.t}<span aria-hidden="true">&darr;</span></a>
                      : <Link href={l.href}>{l.t}<span aria-hidden="true">&rarr;</span></Link>}
                  </li>
                ))}
              </ul>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}

/* ---------- closing call and footer ---------- */
export function Closing({ signedIn, onPrimary }: { signedIn: boolean; onPrimary: () => void }) {
  return (
    <div className="l2-wrap">
      <section className="l2-cta">
        <h2 className="l2-h2">Hand your work to a team that never logs off.</h2>
        <div className="row">
          <button type="button" className="l2-pill warm lg" onClick={onPrimary}>{signedIn ? "Go to your dashboard" : "Get your first teammate"}</button>
          <Link href="/marketplace" className="l2-pill lg">Browse the Marketplace</Link>
        </div>
      </section>
    </div>
  );
}

export function Footer() {
  return (
    <footer className="l2-wrap l2-foot">
      <div className="l4-giant" aria-hidden="true">AgenticVenus</div>
      <div className="l2-foot-grid">
        <div className="brand">
          <Brand />
          <p>AI teammates with a computer of their own. They sign into your apps, do the work, and come back only for decisions.</p>
          <div className="buddies" aria-hidden="true">
            {["bd.cw-violet:#7c4dff", "bd.cw-pink:#e6338f", "bd.cw-orange:#f5a524", "bd.cw-mint:#1fb99a"].map((c) => <BotAvatar key={c} color={av(c)} size={44} />)}
          </div>
        </div>
        {FOOTER.map((c) => (
          <div key={c.h}>
            <h4>{c.h}</h4>
            <ul>{c.links.map((l) => <li key={l.t}><Link href={l.href}>{l.t}</Link></li>)}</ul>
          </div>
        ))}
      </div>
      <div className="sub"><LanguageSwitcher /></div>
      <div className="l2-copy"><span suppressHydrationWarning>{/* year can differ server/client at New Year midnight */}&copy; {new Date().getFullYear()} AgenticVenus</span><span>Provider fees and limits apply on your own AI account.</span></div>
    </footer>
  );
}
