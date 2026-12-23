"use client";

// Video proofs (Prince, 23 Dec 2026): showing, not free usage. Short demo
// videos on the landing page so a visitor sees the agent at work before the
// trial. Honest labels: every video is a simulated demo with sample data —
// no user testimonials, no invented results. Poster + click to play,
// preload="none": nothing downloads or plays until tapped (light on CPU
// and mobile data).
import { useRef, useState } from "react";
import { Play } from "lucide-react";
import { track } from "@/lib/analytics";

const VIDEOS = [
  {
    id: "inbox",
    title: "Inbox, sorted for you",
    text: "Your teammate finds the work in Gmail, asks first, and drafts the replies. Nothing sends without your yes.",
    src: "/demo/demo-inbox.mp4",
    poster: "/demo/demo-inbox-poster.jpg",
  },
  {
    id: "browser",
    title: "Browser task, ready to pay",
    text: "Give one task. Your agent searches, compares and selects in the browser — then hands you an Open & pay link. It never pays.",
    src: "/demo/demo-browser.mp4",
    poster: "/demo/demo-browser-poster.jpg",
  },
  {
    id: "dive",
    title: "Venus Dive on your live screen",
    text: "Tap Venus Dive in any chat: the same agent works on your live screen while you watch, with STOP always one tap away.",
    src: "/demo/demo-dive.mp4",
    poster: "/demo/demo-dive-poster.jpg",
  },
] as const;

function ProofCard({ v }: { v: (typeof VIDEOS)[number] }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  const play = () => {
    track("demo_video_play", { video: v.id });
    setPlaying(true);
    // load only now, on tap
    requestAnimationFrame(() => { void ref.current?.play().catch(() => {}); });
  };
  return (
    <article style={{ border: "1px solid #e6e6ec", borderRadius: 24, background: "#fff", overflow: "hidden", color: "#17171d", boxShadow: "0 24px 60px -34px rgba(16,16,20,.35)" }}>
      <div style={{ position: "relative", aspectRatio: "16 / 9", background: "#0b0b10" }}>
        <video
          ref={ref}
          src={playing ? v.src : undefined}
          poster={v.poster}
          preload="none"
          playsInline
          controls={playing}
          aria-label={`${v.title} — demo video`}
          style={{ width: "100%", height: "100%", display: "block", objectFit: "cover" }}
        />
        {!playing && (
          <button
            type="button"
            onClick={play}
            aria-label={`Play demo video: ${v.title}`}
            style={{ position: "absolute", inset: 0, width: "100%", height: "100%", border: 0, background: "transparent", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" }}
          >
            <span style={{ display: "flex", alignItems: "center", gap: 8, borderRadius: 999, background: "rgba(11,11,16,.72)", color: "#fff", padding: "12px 20px", fontSize: 14, fontWeight: 600 }}>
              <Play size={16} /> Play demo
            </span>
          </button>
        )}
        <span style={{ position: "absolute", top: 12, right: 12, borderRadius: 999, background: "#14b8a6", color: "#04201d", padding: "4px 10px", fontSize: 11, fontWeight: 700, letterSpacing: "0.04em" }}>
          DEMO VIDEO
        </span>
      </div>
      <div style={{ padding: "16px 18px 18px" }}>
        <h3 style={{ fontSize: 16.5, fontWeight: 650, letterSpacing: "-0.01em" }}>{v.title}</h3>
        <p style={{ marginTop: 5, fontSize: 13.5, lineHeight: 1.55, color: "#5c5c68" }}>{v.text}</p>
      </div>
    </article>
  );
}

export default function VideoProofs() {
  return (
    <section id="video-proofs" style={{ padding: "64px 20px 8px" }}>
      <div style={{ maxWidth: 1120, margin: "0 auto" }}>
        <p style={{ textAlign: "center", fontSize: 13, fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase", color: "#0d9488" }}>
          Video proofs · Demo videos
        </p>
        <h2 className="l2-h2" style={{ textAlign: "center" }}>See your agent at work, before you start.</h2>
        <p style={{ margin: "12px auto 0", maxWidth: 640, textAlign: "center", fontSize: 14.5, lineHeight: 1.6, color: "#5c5c68" }}>
          Short demo videos with sample data — tap to play. Then start your trial to run your own agent:
          $1 for 3 days, then $29/mo.
        </p>
        <div style={{ marginTop: 28, display: "grid", gap: 18, gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 300px), 1fr))" }}>
          {VIDEOS.map((v) => <ProofCard key={v.id} v={v} />)}
        </div>
      </div>
    </section>
  );
}
