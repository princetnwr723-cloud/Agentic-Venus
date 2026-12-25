"use client";

import { useEffect, useState } from "react";
import { Check, CircleStop, Mail, Mic, Pause, Play } from "lucide-react";
import VenusDiveLogo from "@/components/VenusDiveLogo";

/**
 * Animated Venus Dive demo — PC only (Windows / Mac desktop overlay).
 * Mock desktop window with the centre-top overlay pill, live interim transcript (safe preparation starts while you are still speaking),
 * approval card and STOP. Preview only — it never touches the visitor's
 * computer. The real overlay runs in the desktop app and calls
 * /api/venus-dive/step.
 */
const PHASES = ["command", "working", "approval", "done"] as const;
type Phase = (typeof PHASES)[number];

const PILL_TEXT: Record<Phase, string> = {
  command: "Reply to Priya: invoice paid, receipt attached",
  working: "Opening Priya's email and drafting your reply…",
  approval: "Ready to send — needs your approval",
  done: "Done — reply sent with your approval",
};
/** Interim (still-speaking) transcript shown while safe preparation runs. */
const INTERIM: Record<Phase, string> = {
  command: "\u201cReply to Priya, invoice paid, receipt attach—\u201d",
  working: "\u201cReply to Priya, invoice paid, receipt attached.\u201d",
  approval: "Command complete — waiting for your approval.",
  done: "Done. Say the next command whenever you are ready.",
};
const MODELS = ["GPT-6.3 Astra", "Fable 5.2"] as const;

export default function VenusDiveDemo() {
  const [phase, setPhase] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [stopped, setStopped] = useState(false);
  const [model, setModel] = useState<(typeof MODELS)[number]>(MODELS[0]);

  useEffect(() => {
    if (typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      setPlaying(false);
    }
  }, []);

  useEffect(() => {
    if (!playing || stopped) return;
    const t = setTimeout(() => setPhase((p) => (p + 1) % PHASES.length), phase === 2 ? 3600 : 2800);
    return () => clearTimeout(t);
  }, [phase, playing, stopped]);

  const current = PHASES[phase];
  const cursorPos = [
    { left: "72%", top: "78%" },
    { left: "46%", top: "38%" },
    { left: "63%", top: "72%" },
    { left: "80%", top: "30%" },
  ][phase];

  return (
    <div className="vd-demo">
      <p className="vd-device-note">
        On Windows and Mac, Venus Dive is a floating overlay that works in your real apps while you watch.
      </p>

      <div className="vd-demo-bar">
        <span className="vd-demo-badge">Demo</span>
        <div className="vd-model-picker" role="group" aria-label="Recommended model">
          {MODELS.map((m) => (
            <button
              key={m}
              type="button"
              aria-pressed={model === m}
              className={`vd-model-chip${model === m ? " on" : ""}`}
              onClick={() => setModel(m)}
            >
              {m} <small>Recommended</small>
            </button>
          ))}
        </div>
        <button
          type="button"
          className="vd-demo-play"
          aria-label={playing ? "Pause the demo" : "Play the demo"}
          onClick={() => { setStopped(false); setPlaying((v) => !v); }}
        >
          {playing ? <Pause size={16} /> : <Play size={16} />}
        </button>
      </div>

      <div className="vd-window" role="img" aria-label={`Venus Dive demo on PC: ${PILL_TEXT[current]}`}>
        <div className="vd-win-top">
          <i /><i /><i />
          <span>Mail — Inbox</span>
          <em>Demo</em>
        </div>

        {/* centre-top overlay pill, as in the desktop app */}
        <div className={`vd-pill${current === "done" ? " done" : ""}${current === "approval" ? " ask" : ""}`}>
          <VenusDiveLogo size={26} />
          <span className="vd-pill-text" key={current}>{stopped ? "Stopped. You're in control." : PILL_TEXT[current]}</span>
          <span className="vd-pill-model">{model}</span>
          <button type="button" className="vd-stop" onClick={() => setStopped(true)} aria-label="Stop Venus Dive (demo)">
            <CircleStop size={15} /> STOP
          </button>
        </div>

        <div className="vd-win-body">
          <aside className="vd-win-side" aria-hidden="true">
            <span className="on"><Mail size={16} /> Inbox</span>
            <span>Sent</span>
            <span>Drafts</span>
            <span>Receipts</span>
          </aside>
          <div className="vd-win-main">
            <div className={`vd-row${phase >= 1 ? " target" : ""}`}>
              <b>Priya Sharma</b>
              <span>Invoice #1042 — payment reminder</span>
              {current === "done" && <em className="vd-replied"><Check size={13} /> Replied</em>}
            </div>
            <div className="vd-row dim"><b>Design weekly</b><span>New files shared with you</span></div>
            <div className="vd-row dim"><b>Bank alerts</b><span>Your monthly statement is ready</span></div>

            <div className={`vd-draft${phase >= 1 ? " show" : ""}`} aria-hidden={phase < 1}>
              <small>Draft reply to Priya</small>
              <p>Hi Priya, the invoice is paid — receipt attached. Thanks!</p>
              <span className="vd-attach">receipt-1042.pdf</span>
            </div>

            {current === "approval" && !stopped && (
              <div className="vd-approve">
                <b>Send this reply to Priya?</b>
                <p>Venus Dive never sends, deletes or pays without your approval.</p>
                <div>
                  <button type="button" className="vd-approve-yes" onClick={() => setPhase(3)}>Approve &amp; send</button>
                  <button type="button" onClick={() => setPhase(1)}>Edit first</button>
                </div>
              </div>
            )}
            {stopped && (
              <div className="vd-approve">
                <b>Stopped.</b>
                <p>One click on STOP and Venus Dive lets go instantly. Your mouse is yours again.</p>
                <div>
                  <button type="button" className="vd-approve-yes" onClick={() => { setStopped(false); setPhase(0); }}>Run the demo again</button>
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="vd-transcript" aria-hidden="true">
          <Mic size={16} />
          <span key={current} className={current === "command" ? "interim" : ""}>
            {stopped ? "Stopped." : INTERIM[current]}
          </span>
        </div>

        <div className="vd-cursor" style={cursorPos} aria-hidden="true" />
      </div>

      <div className="vd-demo-foot">
        <div className="vd-dots" role="group" aria-label="Demo steps">
          {PHASES.map((p, i) => (
            <button
              key={p}
              type="button"
              aria-label={`Demo step: ${p}`}
              aria-current={phase === i ? "step" : undefined}
              className={phase === i ? "on" : ""}
              onClick={() => { setStopped(false); setPhase(i); }}
            />
          ))}
        </div>
        <p>
          Demo — a preview of the overlay. Venus Dive starts safe preparation while you are still
          speaking and completes the command when you finish; anything that sends, deletes or
          pays still waits for your approval.
        </p>
      </div>
    </div>
  );
}
