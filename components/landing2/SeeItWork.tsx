"use client";

// "See it work" — a labelled sample, no login. Sample inbox -> proactive card -> Yes -> sorted result.
import { useState } from "react";
import { ArrowRight, Check, RotateCcw, ShieldCheck, X } from "lucide-react";
import { track } from "@/lib/analytics";
import BrandLogo from "@/components/rich/BrandLogo";
import { brandByName } from "@/lib/brand-logos";

const gmail = brandByName("gmail");

const SAMPLE = [
  { from: "Priya · Client", subject: "Invoice #1042 — payment update?", tag: "Needs you" },
  { from: "Rohan · Lead", subject: "Loved the demo. Send pricing?", tag: "Hot lead" },
  { from: "Newsletter", subject: "10 growth hacks this week", tag: "Later" },
  { from: "Bank alerts", subject: "Statement ready", tag: "Later" },
];
const SORTED = [
  { title: "Reply drafted to Priya", detail: "Polite payment nudge in your voice. Waiting for your approval to send." },
  { title: "Pricing reply drafted to Rohan", detail: "With your plan link. Nothing sent yet." },
  { title: "2 low-priority emails filed", detail: "Newsletter and statement moved out of your way." },
];

export default function SeeItWork() {
  const [phase, setPhase] = useState<"inbox" | "card" | "done" | "skipped">("inbox");
  return (
    <section id="see-it-work" style={{ padding: "72px 20px 8px" }}>
      <div style={{ maxWidth: 760, margin: "0 auto" }}>
        <p style={{ textAlign: "center", fontSize: 13, fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase", color: "#6d5cff" }}>See it work · Sample, no login needed</p>
        <h2 className="l2-h2" style={{ textAlign: "center" }}>Connect Gmail. Your teammate finds the work and asks — just say yes.</h2>
        <div style={{ marginTop: 28, border: "1px solid #e6e6ec", borderRadius: 28, background: "#fff", boxShadow: "0 30px 70px -34px rgba(16,16,20,.35)", overflow: "hidden", color: "#17171d" }}>
          <div style={{ height: 4, background: "linear-gradient(90deg,#6d5cff,#b04dff,#ff6fae)" }} />
          <div style={{ padding: 20 }}>
            {phase === "inbox" && (
              <>
                <div style={{ display: "flex", alignItems: "center", gap: 10, fontWeight: 600 }}><BrandLogo brand={gmail} name="Gmail" color="#EA4335" size={36} /> Gmail · your inbox this morning <span style={{ marginLeft: "auto", fontSize: 12, color: "#8a8a96" }}>sample data</span></div>
                <div style={{ marginTop: 14, display: "grid", gap: 8 }}>
                  {SAMPLE.map((m) => (
                    <div key={m.subject} style={{ display: "flex", gap: 10, alignItems: "center", border: "1px solid #eeeef2", borderRadius: 16, padding: "12px 14px" }}>
                      <div style={{ minWidth: 0 }}><div style={{ fontSize: 13.5, fontWeight: 600 }}>{m.from}</div><div style={{ fontSize: 13, color: "#5c5c68", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{m.subject}</div></div>
                      <span style={{ marginLeft: "auto", fontSize: 11.5, fontWeight: 600, borderRadius: 999, padding: "4px 10px", background: m.tag === "Later" ? "#f0f0f4" : "#efeaff", color: m.tag === "Later" ? "#8a8a96" : "#6d5cff" }}>{m.tag}</span>
                    </div>
                  ))}
                </div>
                <button onClick={() => setPhase("card")} style={{ marginTop: 16, width: "100%", height: 48, borderRadius: 999, border: 0, background: "linear-gradient(180deg,#7a68ff,#4f46e5)", color: "#fff", fontWeight: 600, fontSize: 14.5, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", gap: 8 }}>
                  <BrandLogo brand={gmail} name="Gmail" color="#EA4335" size={26} /> Connect Gmail (sample) <ArrowRight size={15} />
                </button>
              </>
            )}
            {phase === "card" && (
              <article>
                <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src="/logo.png" alt="AgenticVenus" width={34} height={34} style={{ borderRadius: 10 }} />
                  <div style={{ lineHeight: 1.25 }}><div style={{ fontSize: 13.5, fontWeight: 600 }}>AgenticVenus</div><div style={{ fontSize: 11.5, color: "#8a8a96" }}>Your teammate noticed work</div></div>
                  <span style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: 6, fontSize: 12, fontWeight: 600, color: "#5c5c68", border: "1px solid #eeeef2", borderRadius: 999, padding: "4px 10px 4px 5px" }}><BrandLogo brand={gmail} name="Gmail" color="#EA4335" size={20} /> Gmail</span>
                </div>
                <h3 style={{ marginTop: 14, fontSize: 17, fontWeight: 600, letterSpacing: "-0.01em" }}>I found work waiting in your inbox. Shall I sort it?</h3>
                <p style={{ marginTop: 6, fontSize: 13.5, lineHeight: 1.55, color: "#5c5c68" }}>2 emails need you: a payment follow-up and a hot lead asking for pricing. I can draft both replies in your voice and file the rest. Nothing sends without your yes.</p>
                <p style={{ marginTop: 12, display: "flex", gap: 6, alignItems: "center", fontSize: 12, fontWeight: 500, color: "#5c5c68" }}><ShieldCheck size={14} color="#10b981" /> Nothing sends, posts or pays without your approval.</p>
                <div style={{ marginTop: 14, display: "flex", gap: 8 }}>
                  <button onClick={() => { track("demo_yes"); setPhase("done"); }} style={{ flex: 1, height: 48, borderRadius: 999, border: 0, background: "linear-gradient(180deg,#7a68ff,#4f46e5)", color: "#fff", fontWeight: 600, fontSize: 14.5, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", gap: 7 }}><Check size={16} /> Yes, do it <ArrowRight size={15} /></button>
                  <button onClick={() => setPhase("skipped")} style={{ minWidth: 84, height: 48, borderRadius: 999, border: "1px solid #e6e6ec", background: "#fff", fontWeight: 500, fontSize: 14, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", gap: 5 }}><X size={15} /> No</button>
                </div>
              </article>
            )}
            {phase === "done" && (
              <>
                <div style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 600 }}><span style={{ display: "flex", width: 26, height: 26, borderRadius: 999, background: "#e7f8f0", color: "#059669", alignItems: "center", justifyContent: "center" }}><Check size={15} /></span> Done. Here is what I prepared:</div>
                <div style={{ marginTop: 14, display: "grid", gap: 8 }}>
                  {SORTED.map((s) => (
                    <div key={s.title} style={{ border: "1px solid #eeeef2", borderRadius: 16, padding: "12px 14px" }}>
                      <div style={{ fontSize: 14, fontWeight: 600 }}>{s.title}</div><div style={{ fontSize: 13, color: "#5c5c68", marginTop: 2 }}>{s.detail}</div>
                    </div>
                  ))}
                </div>
                <p style={{ marginTop: 12, fontSize: 12.5, color: "#8a8a96" }}>Sample only. With your real Gmail connected, this card appears by itself.</p>
              </>
            )}
            {phase === "skipped" && <p style={{ fontSize: 14.5, lineHeight: 1.6 }}>Skipped. I will not suggest that again. <span style={{ color: "#5c5c68" }}>That is the deal: I prepare, you decide.</span></p>}
            {phase !== "inbox" && (
              <button onClick={() => setPhase("inbox")} style={{ marginTop: 14, display: "flex", gap: 6, alignItems: "center", border: 0, background: "none", color: "#6d5cff", fontWeight: 600, fontSize: 13, cursor: "pointer", padding: 0 }}><RotateCcw size={13} /> Replay the sample</button>
            )}
          </div>
        </div>
        <p style={{ marginTop: 18, textAlign: "center", fontSize: 13, color: "#5c5c68", display: "flex", flexWrap: "wrap", gap: "6px 18px", justifyContent: "center" }}>
          <span>Approval before anything sends</span><span>·</span><span>Runs on your own AI plan or key</span><span>·</span><span>Cancel anytime</span><span>·</span>
          <a href="/privacy" style={{ color: "inherit", textDecoration: "underline" }}>Privacy</a><span>·</span><a href="/terms" style={{ color: "inherit", textDecoration: "underline" }}>Terms</a>
        </p>
      </div>
    </section>
  );
}
