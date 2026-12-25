import type { Metadata } from "next";
import Link from "next/link";
import {
  CircleStop,
  Download,
  EyeOff,
  Hand,
  Keyboard,
  Laptop,
  Monitor,
  MousePointerClick,
  ShieldCheck,
} from "lucide-react";
import VenusDiveLogo from "@/components/VenusDiveLogo";
import VenusDiveDemo from "@/components/venus-dive/VenusDiveDemo";
import { SITE_NAME, SITE_URL } from "@/lib/seo";
import { DOWNLOAD_LINKS } from "@/lib/download-links";
import "./venus-dive.css";

export const metadata: Metadata = {
  title: "Venus Dive — give a command, watch it work on your PC",
  description:
    "Venus Dive is the AgenticVenus overlay for Windows and Mac. Speak or type a command — safe preparation starts while you speak, it watches your screen live, works in your real apps, asks before anything that sends, deletes or pays, and stops any time. Watch the demo and get the app.",
  keywords: ["Venus Dive", "AI computer control", "AI desktop agent", "AgenticVenus", "Windows", "Mac"],
  alternates: { canonical: "/venus-dive" },
  openGraph: {
    type: "website",
    url: `${SITE_URL}/venus-dive`,
    siteName: SITE_NAME,
    title: "Venus Dive — give a command, watch it work on your PC",
    description:
      "The AgenticVenus overlay for Windows and Mac: command it, watch it work, approve the sensitive steps, stop any time.",
    images: [{ url: "/venus-dive-logo.png", alt: "Venus Dive logo" }],
  },
  twitter: {
    card: "summary",
    title: "Venus Dive — give a command, watch it work on your PC",
    description: "Command it, watch it work on Windows or Mac, approve the sensitive steps, stop any time.",
    images: ["/venus-dive-logo.png"],
  },
};

function DownloadButton({ href, label, primary = false }: { href: string; label: string; primary?: boolean }) {
  return (
    <a className={`vd-btn${primary ? " primary" : ""}`} href={href} rel="noopener noreferrer">
      <Download size={19} /> {label}
    </a>
  );
}

const STEPS = [
  {
    n: "Step 1",
    icon: <Download size={24} />,
    title: "Install and sign in",
    body: "Install the AgenticVenus desktop app on Windows or Mac and sign in with the same account. Venus Dive lives inside it — no separate setup, no browser extension.",
  },
  {
    n: "Step 2",
    icon: <Keyboard size={24} />,
    title: "Speak or type one command",
    body: "Just say it — “reply to Priya, invoice paid, receipt attached” — or type it. Safe preparation starts while you are still speaking (opening the app, finding the thread), and your finished sentence completes the command. The live mic keeps listening while it works, so you can redirect mid-task: “stop, do this first”. The pill at the top centre shows live status and what it is doing.",
  },
  {
    n: "Step 3",
    icon: <MousePointerClick size={24} />,
    title: "Watch live, approve, done",
    body: "Venus Dive watches your screen as a continuous live stream (only the changed parts are sent, so it stays light) and works in your real apps while you watch. Anything that sends, deletes or pays waits for your approval, and STOP hands your computer straight back to you.",
  },
];

const SAFETY = [
  {
    icon: <Hand size={24} />,
    title: "Approval before it matters",
    body: "Send, delete, pay, buy, transfer — Venus Dive stops and asks first, every time. Passwords, OTPs and card numbers are never typed for you; that part is always yours.",
  },
  {
    icon: <CircleStop size={24} />,
    title: "STOP, any time",
    body: "The STOP button is always in the overlay pill. One tap and Venus Dive lets go instantly — no finishing the step, no arguing. Your mouse and keyboard are yours again.",
  },
  {
    icon: <EyeOff size={24} />,
    title: "Live stream, nothing stored",
    body: "Venus Dive watches continuously, but only the newest changed frame is ever sent to the model you chose — stale frames are dropped, never queued. Screen frames and mic audio are never saved to disk, a database or logs.",
  },
];

const FAQ = [
  {
    q: "Which devices does Venus Dive work on?",
    a: "Windows 10 or 11 (Intel/AMD and ARM64 PCs) and macOS 11 or later (Intel and Apple silicon Macs), through the AgenticVenus desktop app. Venus Dive is a PC feature — it does not run on phones. Windows 7/8 and macOS 10.15 or older cannot run it — modern Electron/Chromium dropped those systems. The website shows the demo and the downloads — control of your computer happens in the desktop app, never from a web page.",
  },
  {
    q: "Which model should I choose?",
    a: "Choose the best model — GPT-6.3 Astra and Fable 5.2 work best. If something goes wrong while working, it is usually the model, try the other one. Which models you can pick depends on the AI provider or plan you have connected in AgenticVenus; if a recommended model is not on your account yet, use the strongest vision model available to you.",
  },
  {
    q: "What permissions does it need?",
    a: "On Mac, macOS will ask you to allow Screen Recording (live screen), Accessibility (click and type) and Microphone (live mic) for the AgenticVenus app. On Windows it runs as your normal user and asks once for the microphone. Revoke any permission in system settings at any time and that part stops working immediately.",
  },
  {
    q: "Is my screen or voice stored anywhere?",
    a: "No. The live stream sends only the newest changed frame to the model you chose and discards it; mic audio is recognised into text and never stored by us. Nothing is written to disk, a database or logs on our side. Your chosen AI provider's own data terms apply to what it receives.",
  },
  {
    q: "What if it gets stuck or does the wrong thing?",
    a: "Tap STOP in the overlay pill and it lets go instantly. It also pauses by itself for approval before anything that sends, deletes or pays, and it will say it is stuck rather than guess. If a task keeps going wrong, it is usually the model — try the other recommended one.",
  },
  {
    q: "How live is it, really?",
    a: "The screen is captured continuously (up to about 10 frames a second in Fast mode) and the mic listens continuously when you switch it on, showing an interim transcript as you speak. Safe preparation — opening the right app, finding the thread — starts from that interim transcript while you are still speaking, and your finished sentence completes the command; nothing that sends, deletes or pays ever starts early. To stay fast and light, only the newest frame that actually changed is sent to the model — old frames are dropped, never queued — and speaking mid-task cancels the current step and redirects it. It is a continuous stream with changed-region sending, not a stored video.",
  },
  {
    q: "Can the website control my PC?",
    a: "No — and that is deliberate. On the web you get this page: the demo and the downloads. Venus Dive itself runs in the desktop app on your computer, signed in as you, where you can see it and stop it.",
  },
];

export default function VenusDivePage() {
  const dl = DOWNLOAD_LINKS;
  return (
    <main className="vd">
      <div className="vd-wrap">
        <header className="vd-head">
          <Link href="/" className="vd-brand" aria-label="AgenticVenus home">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/logo.png" alt="" width={34} height={34} style={{ borderRadius: 10 }} />
            AgenticVenus
          </Link>
          <nav aria-label="Venus Dive">
            <a href="#demo">Demo</a>
            <a href="#how">How it works</a>
            <a href="#safety">Safety</a>
            <a href="#download" className="vd-head-cta">Download</a>
          </nav>
        </header>

        <section className="vd-hero">
          <div className="vd-hero-logo">
            <VenusDiveLogo size={118} title="Venus Dive logo" />
          </div>
          <p className="vd-eyebrow">Venus Dive · Windows &amp; Mac</p>
          <h1 className="vd-h1">
            Say it. Venus Dive <em>does it on your PC.</em>
          </h1>
          <p className="vd-sub">
            Speak or type one command. Safe preparation starts while you are still speaking, and
            your finished sentence completes it — Venus Dive watches your screen live, listens
            live, and works in your real apps while you watch every step. It asks before anything
            that sends, deletes or pays, and STOP is always one click away.
          </p>
          <div className="vd-hero-btns">
            <DownloadButton href={dl.windows} label="Download for Windows" primary />
            <DownloadButton href={dl.macArm} label="Download for Mac" />
            <a className="vd-btn" href="#demo">Watch the demo</a>
          </div>
          <p className="vd-hero-note">
            Included with your AgenticVenus plan or trial ($1 for 3 days, then $29/mo). Runs on the AI you already pay for.{" "}
            <a href={dl.macIntel} rel="noopener noreferrer" style={{ textDecoration: "underline" }}>Intel Mac? Get that build.</a>
          </p>
          <p className="vd-hero-note">
            One honest heads-up: the Windows/Mac download today is desktop v0.1.0 — the current
            desktop app, without the new Venus Dive overlay yet. The new overlay arrives in
            the next release; the buttons above will point at it as soon as it is published.
          </p>

          <div id="demo">
            <VenusDiveDemo />
          </div>
        </section>

        <section className="vd-sec" id="how">
          <h2>How it works</h2>
          <p className="vd-lead">No new workflow to learn. If you can say the instruction out loud, Venus Dive can follow it on your PC screen, live — safe preparation even starts while you are still speaking.</p>
          <div className="vd-steps">
            {STEPS.map((s) => (
              <article key={s.title} className="vd-card">
                <span className="n">{s.n}</span>
                <div className="ico" style={{ marginTop: 14 }}>{s.icon}</div>
                <h3>{s.title}</h3>
                <p>{s.body}</p>
              </article>
            ))}
          </div>

          <div className="vd-model">
            <div className="vd-model-in">
              <p className="vd-eyebrow" style={{ marginTop: 0 }}>Choosing your model</p>
              <p className="vd-model-quote" style={{ marginTop: 14 }}>
                Choose the best model — GPT-6.3 Astra and Fable 5.2 work best. If something goes wrong while working, it is usually the model, try the other one.
              </p>
              <div className="vd-model-chips">
                <span>GPT-6.3 Astra <small>Recommended</small></span>
                <span>Fable 5.2 <small>Recommended</small></span>
              </div>
              <p className="vd-model-note">
                Venus Dive runs on the AI provider or plan you connect in AgenticVenus, so the exact
                models in your picker depend on your account. Pick a recommended one when it is
                available to you; otherwise use the strongest vision model you have. A weak model
                misreads screens — when a task goes sideways, switching model fixes it more often
                than rewording the command.
              </p>
            </div>
          </div>
        </section>

        <section className="vd-sec" id="safety">
          <h2>You stay in control</h2>
          <p className="vd-lead">
            Venus Dive works on your computer, in your apps, signed in as you.
            That only works if you can trust it — so the guardrails are built in, not bolted on.
          </p>
          <div className="vd-safety">
            {SAFETY.map((s) => (
              <article key={s.title} className="vd-card">
                <div className="ico">{s.icon}</div>
                <h3>{s.title}</h3>
                <p>{s.body}</p>
              </article>
            ))}
          </div>
          <p className="vd-lead" style={{ display: "flex", gap: 10, alignItems: "flex-start" }}>
            <ShieldCheck size={22} style={{ flexShrink: 0, marginTop: 3 }} />
            The safety check also runs on our server: a step that would send, delete or pay never
            reaches your computer as an executable action until you approve it in the overlay.
          </p>
        </section>

        <section className="vd-sec" id="download">
          <div className="vd-center">
            <div className="vd-hero-logo">
              <VenusDiveLogo size={76} />
            </div>
            <h2 style={{ marginTop: 20 }}>Get Venus Dive</h2>
            <p className="vd-lead">
              Venus Dive is part of the AgenticVenus desktop app. On the web you get the demo
              and the downloads; the diving happens on your PC.
            </p>
          </div>
          <div className="vd-dl">
            <article className="vd-os">
              <Monitor size={34} />
              <h3 style={{ marginTop: 14 }}>Windows</h3>
              <p>Windows 10 or 11, Intel/AMD and ARM64. Sign in, open Venus Dive from the sidebar, give your first command.</p>
              <DownloadButton href={dl.windows} label="Download for Windows" primary />
            </article>
            <article className="vd-os">
              <Laptop size={34} />
              <h3 style={{ marginTop: 14 }}>Mac</h3>
              <p>macOS 11 or later, Apple silicon and Intel. macOS will ask for Screen Recording and Accessibility — that is how Venus Dive sees and clicks.</p>
              <DownloadButton href={dl.macArm} label="Download for Mac (Apple silicon)" primary />
              <p className="vd-hero-note" style={{ marginTop: 12 }}>
                <a href={dl.macIntel} rel="noopener noreferrer" style={{ textDecoration: "underline" }}>Intel Mac build</a>
              </p>
            </article>
          </div>
          <p className="vd-hero-note" style={{ textAlign: "center", marginTop: 20 }}>
            Current desktop build: v0.1.0 (8 Nov) — the desktop app without the new Venus Dive
            overlay yet; the overlay arrives in the next release, and these buttons will
            point at it once published. Your system may warn that the app is from
            an unidentified developer — that is the unsigned-build warning; allow it in system
            settings if you trust the download. All builds:{" "}
            <a href={dl.releases} rel="noopener noreferrer" style={{ textDecoration: "underline" }}>GitHub releases</a>.
          </p>
        </section>

        <section className="vd-sec" id="faq">
          <h2>Questions</h2>
          <div className="vd-faq">
            {FAQ.map((f) => (
              <details key={f.q}>
                <summary>{f.q}</summary>
                <p>{f.a}</p>
              </details>
            ))}
          </div>
        </section>

        <footer className="vd-foot">
          <span style={{ display: "inline-flex", alignItems: "center", gap: 10 }}>
            <VenusDiveLogo size={26} /> Venus Dive by AgenticVenus
          </span>
          <nav aria-label="Footer">
            <Link href="/">Home</Link>
            <Link href="/pricing">Pricing</Link>
            <Link href="/docs">Docs</Link>
            <Link href="/privacy">Privacy</Link>
          </nav>
        </footer>
      </div>
    </main>
  );
}
