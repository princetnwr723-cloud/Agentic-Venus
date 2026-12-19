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
import "./venus-dive.css";

export const metadata: Metadata = {
  title: "Venus Dive — give a command, watch it work on your PC",
  description:
    "Venus Dive is the AgenticVenus desktop overlay for Windows and Mac. Type a command, watch it work in your real apps, approve anything that sends, deletes or pays, and stop it any time. Watch the demo and download the app.",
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
    description: "Command it, watch it work on your Windows or Mac, approve the sensitive steps, stop any time.",
    images: ["/venus-dive-logo.png"],
  },
};

/**
 * Download links. Set NEXT_PUBLIC_VENUS_DIVE_WINDOWS_URL /
 * NEXT_PUBLIC_VENUS_DIVE_MAC_URL (or one NEXT_PUBLIC_DESKTOP_DOWNLOAD_URL for
 * both) once the desktop build with Venus Dive is published. Until then the
 * buttons honestly say the download is coming — never a dead or fake link.
 */
function downloadUrls() {
  const generic = process.env.NEXT_PUBLIC_DESKTOP_DOWNLOAD_URL?.trim() || "";
  return {
    windows: process.env.NEXT_PUBLIC_VENUS_DIVE_WINDOWS_URL?.trim() || generic,
    mac: process.env.NEXT_PUBLIC_VENUS_DIVE_MAC_URL?.trim() || generic,
  };
}

function DownloadButton({ href, label, primary = false }: { href: string; label: string; primary?: boolean }) {
  if (!href) {
    return (
      <span className={`vd-btn${primary ? " primary" : ""}`} aria-disabled="true" title="The Venus Dive desktop download is coming soon">
        <Download size={19} /> {label} <small>Coming soon</small>
      </span>
    );
  }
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
    title: "Download and sign in",
    body: "Install the AgenticVenus desktop app on Windows or Mac and sign in with the same account. Venus Dive lives inside it — no separate setup, no browser extension.",
  },
  {
    n: "Step 2",
    icon: <Keyboard size={24} />,
    title: "Give one command",
    body: "Open Venus Dive from the sidebar and type what you want done — “reply to Priya, invoice paid, receipt attached”. The overlay pill sits at the top centre of your screen and shows what it is doing, step by step.",
  },
  {
    n: "Step 3",
    icon: <MousePointerClick size={24} />,
    title: "Watch, approve, done",
    body: "It works in your real apps while you watch. Anything that sends, deletes or pays waits for your approval, and STOP hands your computer straight back to you.",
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
    title: "Screenshots are not stored",
    body: "To see your screen, Venus Dive takes one screenshot per step, sends it to the model you chose, and drops it. Frames are never saved to disk, a database or logs.",
  },
];

const FAQ = [
  {
    q: "Which computers does Venus Dive work on?",
    a: "Windows 10 or later and macOS 12 or later, through the AgenticVenus desktop app. The website shows the demo and the download — the actual control of your computer happens in the desktop app, never from a web page.",
  },
  {
    q: "Which model should I choose?",
    a: "Choose the best model — GPT-6.3 Astra and Fable 5.2 work best. If something goes wrong while working, it is usually the model, try the other one. Which models you can pick depends on the AI provider or plan you have connected in AgenticVenus; if a recommended model is not on your account yet, use the strongest vision model available to you.",
  },
  {
    q: "What permissions does it need?",
    a: "On Mac, macOS will ask you to allow Screen Recording (so it can see the screen) and Accessibility (so it can click and type) for the AgenticVenus app. On Windows it runs as your normal user. You can revoke either permission in system settings at any time, and Venus Dive stops working the moment you do.",
  },
  {
    q: "Are my screenshots stored anywhere?",
    a: "No. Each step sends one screenshot to the model you chose and then discards it. Frames are not written to disk, a database or logs on our side. Your chosen AI provider's own data terms apply to what it receives, the same as any chat with a screenshot.",
  },
  {
    q: "What if it gets stuck or does the wrong thing?",
    a: "Tap STOP in the overlay pill and it lets go instantly. It also pauses by itself for approval before anything that sends, deletes or pays, and it will say it is stuck rather than guess. If a task keeps going wrong, it is usually the model — try the other recommended one.",
  },
  {
    q: "Can the website control my PC?",
    a: "No — and that is deliberate. On the web you get this page: the demo and the download. Venus Dive itself runs in the desktop app on your computer, signed in as you, where you can see it and stop it.",
  },
];

export default function VenusDivePage() {
  const dl = downloadUrls();
  const anyDownload = Boolean(dl.windows || dl.mac);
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
            One command, and the overlay at the top of your screen gets to work in your real apps —
            opening, typing, filing, drafting — while you watch every step. It asks before anything
            that sends, deletes or pays, and STOP is always one tap away.
          </p>
          <div className="vd-hero-btns">
            <DownloadButton href={dl.windows} label="Download for Windows" primary />
            <DownloadButton href={dl.mac} label="Download for Mac" />
            <a className="vd-btn" href="#demo">Watch the demo</a>
          </div>
          <p className="vd-hero-note">
            {anyDownload
              ? "Free with your AgenticVenus account. Runs on the AI you already pay for."
              : "The desktop download is coming soon. Watch the demo below — this is exactly how it feels."}
          </p>

          <div id="demo">
            <VenusDiveDemo />
          </div>
        </section>

        <section className="vd-sec" id="how">
          <h2>How it works</h2>
          <p className="vd-lead">No new workflow to learn. If you can type the instruction, Venus Dive can follow it on your screen.</p>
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
            Venus Dive works on your computer, in your apps, signed in as you. That only works if
            you can trust it — so the guardrails are built in, not bolted on.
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
              Venus Dive is part of the AgenticVenus desktop app. On the web you get the demo and
              the download; the diving happens on your PC.
            </p>
          </div>
          <div className="vd-dl">
            <article className="vd-os">
              <Monitor size={34} />
              <h3 style={{ marginTop: 14 }}>Windows</h3>
              <p>Windows 10 or later. Sign in, open Venus Dive from the sidebar, give your first command.</p>
              <DownloadButton href={dl.windows} label="Download for Windows" primary />
            </article>
            <article className="vd-os">
              <Laptop size={34} />
              <h3 style={{ marginTop: 14 }}>Mac</h3>
              <p>macOS 12 or later, Apple silicon and Intel. macOS will ask for Screen Recording and Accessibility — that is how Venus Dive sees and clicks.</p>
              <DownloadButton href={dl.mac} label="Download for Mac" primary />
            </article>
          </div>
          {!anyDownload && (
            <p className="vd-hero-note" style={{ textAlign: "center", marginTop: 20 }}>
              Downloads open as soon as the desktop build with Venus Dive is published — the buttons
              above will light up, no fake links in the meantime.
            </p>
          )}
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
