/* eslint-disable @next/next/no-img-element -- external tool logos with CSS sizing */
"use client";
// Rerun-type landing sections, written for AgenticVenus: job cards first,
// then what makes each teammate independent, bring-your-own-AI, teams,
// routines and integrations. Copy is ours; only the page shape follows the
// competitor layout Prince pointed at.
import Link from "next/link";
import { AlarmClock, AppWindow, Brain, Check, KeyRound, Monitor, Sparkles, Users } from "lucide-react";
import BotAvatar from "@/components/BotAvatar";
import type { AvatarColor } from "@/lib/bots";

const av = (c: string) => c as AvatarColor;

const JOBS = [
  { bot: "Sales Outbound", color: "bd.cw-orange:#f5a524", title: "Build the prospect list", body: "Prospects who fit your offer, a first message written for each one, and every reply sorted with the next step drafted.", rows: [["Found", "42 prospects that fit"], ["Wrote", "42 first messages"], ["Waiting", "Your OK to send"]] },
  { bot: "Inbox Manager", color: "bd.cw-blue:#2f6df6", title: "Clear the inbox", body: "Every mail sorted, the urgent ones on top, replies drafted in your voice and the noise archived before you open it.", rows: [["Sorted", "128 mails this morning"], ["Drafted", "9 replies for review"], ["Flagged", "2 that need you"]] },
  { bot: "Marketing Head", color: "bd.cw-pink:#e6338f", title: "Run the week's posts", body: "A week of posts written for each network, published when you say go, with a read on what people actually reacted to.", rows: [["Planned", "7 posts for the week"], ["Live", "Today's post at 11:30"], ["Report", "Friday, with numbers"]] },
  { bot: "Finance", color: "bd.cw-mint:#1fb99a", title: "Chase every unpaid invoice", body: "Unpaid invoices found, reminders written politely in your voice, and payments matched as they land. Nothing sends without your yes.", rows: [["Found", "3 unpaid invoices"], ["Wrote", "3 reminders"], ["Sends", "When you say yes"]] },
  { bot: "Recruiter", color: "bd.cw-violet:#7c4dff", title: "Screen the applications", body: "Candidates checked against your criteria, the strong ones shortlisted with reasons, and interview questions drafted for each.", rows: [["Screened", "63 applications"], ["Shortlist", "5 worth meeting"], ["Drafted", "Interview kits"]] },
  { bot: "Site Builder", color: "bd.cw-sky:#38bdf8", title: "Build and publish the page", body: "Landing pages, small apps and fixes, built on its own cloud computer and published with a link you can share.", rows: [["Built", "Landing page v2"], ["Checked", "Phone and desktop"], ["Live", "Link in your chat"]] },
];

export function Jobs() {
  return (
    <section className="l2-sec" id="jobs">
      <div className="l2-wrap">
        <p className="l2-eyebrow">Start with one job</p>
        <h2 className="l2-h2" style={{ marginTop: 14 }}>Give each <span className="l4-chip light"><BotAvatar color={av("bd.cw-mint:#1fb99a")} size={40} />teammate</span> a job.</h2>
        <p className="l2-lead">Teammates are AI agents shaped for your business. Start with the job you would hand a new hire on their first morning.</p>
        <div className="l3-jobs">
          {JOBS.map((j) => (
            <article key={j.title} className="l3-job">
              <div className="l6-art">
                <span className="l6-app a"><img src="https://logos.composio.dev/api/gmail" alt="Gmail" /></span>
                <span className="l6-bot"><BotAvatar color={av(j.color)} size={110} /><b>{j.bot}</b></span>
                <span className="l6-app b"><img src="https://logos.composio.dev/api/slack" alt="Slack" /></span>
              </div>
              <h3>{j.title}</h3>
              <p>{j.body}</p>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}

const INDEPENDENT = [
  { icon: Brain, title: "Its own memory", body: "It keeps what you told it once: your customers, your tone, what never to do again. Main chat knows what every teammate has done." },
  { icon: Sparkles, title: "Its own skills", body: "The steps of its job, written down. Teach it once and it does the job the same way every time, or install a ready-made skill." },
  { icon: AppWindow, title: "Its own apps", body: "Gmail, Slack, GitHub, Notion and more, connected once. It signs in and works in them on its own, and asks before anything risky." },
  { icon: Monitor, title: "Its own computer", body: "A cloud computer with a real browser. Watch it work live, take over the mouse when you want, hand it back when you are done." },
];

export function Independent() {
  return (
    <section className="l2-sec">
      <div className="l2-wrap">
        <p className="l2-eyebrow">Why it works</p>
        <h2 className="l2-h2" style={{ marginTop: 14 }}>Each <span className="l4-chip light"><BotAvatar color={av("bd.cw-orange:#f5a524")} size={40} />teammate</span> is independent.</h2>
        <div className="l4-ind">
          <div className="l4-rows">
            {INDEPENDENT.map((f) => (
              <article key={f.title} className="l3-feat">
                <span className="l3-ic"><f.icon size={22} /></span>
                <div><h3>{f.title}</h3><p>{f.body}</p></div>
              </article>
            ))}
          </div>
          <aside className="l4-profile" aria-label="Teammate profile">
            <div className="l4-profile-top"><span>Share</span><span aria-hidden="true">×</span></div>
            <BotAvatar color={av("bd.cw-orange:#f5a524")} size={110} />
            <b className="l4-profile-name">Finance</b>
            <small>Invoices, reminders, payments</small>
            <div className="l6-btns">{["Apps","Skills","Knowledge","Routines"].map((t) => <span key={t}>{t}</span>)}</div>
            <div className="l6-row">Files <span>›</span></div>
            <div className="l6-row">Database <span>›</span></div>
            <div className="l6-screen"><small>● Working on its computer</small><div><img src="https://logos.composio.dev/api/stripe" alt="Stripe" />Invoices</div></div>
            <div className="l6-btns two"><span>Activity</span><span>Settings</span></div>
            <div className="l4-profile-input">Message Finance…</div>
          </aside>
        </div>
      </div>
    </section>
  );
}

const PROVIDER_ROWS = [
  ["Claude", "Your own Anthropic key, billed per token"],
  ["ChatGPT", "Your plan or your OpenAI key"],
  ["Gemini", "Google models behind one key"],
  ["Grok and DeepSeek", "Pick the model per teammate"],
  ["OpenRouter", "Every model behind one key"],
];

export function BringAI() {
  return (
    <section className="l2-sec">
      <div className="l2-wrap l3-split">
        <div>
          <p className="l2-eyebrow">No second AI bill</p>
          <h2 className="l2-h2" style={{ marginTop: 14 }}>Bring the AI you already pay for.</h2>
          <p className="l2-lead">Plug in your own API key or the plan you already have. The Free plan runs entirely on your keys, so your first teammate costs nothing to start.</p>
          <ul className="l3-checks">
            <li><Check size={17} /> Free forever on your own keys</li>
            <li><Check size={17} /> A different model for every teammate</li>
            <li><Check size={17} /> Paid plans add a ready cloud computer, 30 to 100 hours a month</li>
          </ul>
        </div>
        <div className="l3-panel">
          <div className="l3-panel-head"><KeyRound size={18} /><b>Your AI, connected once</b></div>
          {PROVIDER_ROWS.map(([n, d]) => (
            <div key={n} className="l3-prov"><span className="l3-dot" /><div><b>{n}</b><small>{d}</small></div><span className="l3-ok">Ready</span></div>
          ))}
        </div>
      </div>
    </section>
  );
}

const ROUTINES = [
  ["Chase unpaid invoices", "Every weekday at 07:00"],
  ["Clear the inbox and brief me", "Every day at 09:00"],
  ["Post today's drafts", "Every day at 11:30"],
  ["Weekly ranking report", "Every Friday at 09:00"],
  ["Close the month", "On the last day of the month"],
];

export function TeamsRoutines() {
  return (
    <section className="l2-sec">
      <div className="l2-wrap l3-split">
        <div className="l3-panel">
          <div className="l3-panel-head"><AlarmClock size={18} /><b>Routines</b><span className="l3-ok">{ROUTINES.length} active</span></div>
          {ROUTINES.map(([n, when]) => (
            <div key={n} className="l3-prov"><span className="l3-dot" /><div><b>{n}</b><small>{when}</small></div></div>
          ))}
        </div>
        <div>
          <p className="l2-eyebrow">Made for teams, on a schedule</p>
          <h2 className="l2-h2" style={{ marginTop: 14 }}>It starts on its own, at the exact minute.</h2>
          <p className="l2-lead">Every morning, every Monday, or the moment something happens. Routines run on the server and on your phone alarm clock, so they fire on time even with the app closed and your laptop shut.</p>
          <ul className="l3-checks">
            <li><Users size={17} /> Invite your whole team for free, no per-seat fees</li>
            <li><Check size={17} /> Anyone on the team can answer a teammate that is waiting</li>
            <li><Check size={17} /> Every run is on the board, nothing happens unseen</li>
          </ul>
        </div>
      </div>
    </section>
  );
}

const TOOLS = ["Gmail", "Slack", "GitHub", "Notion", "Google Drive", "HubSpot", "Stripe", "Linear", "Calendar", "Sheets", "WhatsApp", "MCP servers"];

const LOGOS = ["gmail","slack","notion","stripe","hubspot","googlecalendar","linkedin","shopify","twitter","instagram","youtube","whatsapp","figma","outlook","googledrive","github"];

export function Integrations() {
  return (
    <section className="l2-sec">
      <div className="l2-wrap" style={{ textAlign: "center" }}>
        <p className="l2-eyebrow">Your tools</p>
        <h2 className="l2-h2" style={{ marginTop: 14 }}><span className="l4-chip light"><BotAvatar color={av("bd.cw-blue:#2f6df6")} size={40} />Teammates</span> work in the apps<br />you already use.</h2>
        <p className="l2-lead" style={{ marginInline: "auto" }}>Connect an app once and every teammate can use it. No connector for a tool? It opens it on its own computer, the way you would.</p>
        <div className="l5-tiles">
          {LOGOS.map((l) => (
            // eslint-disable-next-line @next/next/no-img-element
            <span key={l}><img src={`https://logos.composio.dev/api/${l}`} alt={l} loading="lazy" /></span>
          ))}
        </div>
        <p className="l3-more">Ready-made coworkers, skills and routines are waiting in the <Link href="/marketplace?tab=bots">Marketplace</Link>.</p>
      </div>
    </section>
  );
}
