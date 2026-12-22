"use client";

import { useEffect, useState } from "react";
import BuddyAvatar from "@/components/BuddyAvatar";
import { makeBuddy } from "@/lib/buddies";

// The loading screen: only a plush buddy, no name and no text. It blinks, bobs, and every couple of seconds
// the next buddy pops in with a ring and a few sparkles. All of them are mounted from the start (hidden), so their
// pictures are already loaded when it is their turn. Used by app/loading.tsx, the login page while it checks
// who is signed in, and the PC app start.
const SEQ: { value: string; hex: string }[] = (
  [
    ["fz-puff", "#2f9bf0"],
    ["fz-ears", "#1fb5ac"],
    ["fz-daisy", "#f59e1b"],
    ["fz-hexeyes", "#8e5be0"],
    ["fz-specs", "#f6c915"],
    ["fz-googly", "#ff6fa8"],
    ["fz-tile", "#4cc97a"],
    ["fz-goggles", "#4a90e2"],
    ["fz-felt", "#ff8c1a"],
    ["fz-hexbuttons", "#7a3fe0"],
  ] as const
).map(([id, hex]) => ({ value: makeBuddy(id, hex), hex }));

const SPARKS = [0, 60, 120, 180, 240, 300];

export default function BuddyLoader() {
  const [i, setI] = useState(0);

  useEffect(() => {
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const t = setInterval(() => setI((n) => (n + 1) % SEQ.length), 2300);
    return () => clearInterval(t);
  }, []);

  const hex = SEQ[i].hex;

  return (
    <div className="av-bl" role="status" aria-label="Loading" style={{ "--g": hex } as React.CSSProperties}>
      <style>{`
        .av-bl { position: fixed; inset: 0; z-index: 90; display: flex; align-items: center; justify-content: center;
          background: #050507; overflow: hidden; }
        .av-bl-glow { position: absolute; left: 50%; top: 47%; width: 520px; height: 520px; max-width: 120vw; max-height: 120vw;
          transform: translate(-50%, -50%); border-radius: 50%; pointer-events: none;
          background: radial-gradient(closest-side, color-mix(in srgb, var(--g) 34%, transparent), color-mix(in srgb, var(--g) 10%, transparent) 55%, transparent 74%);
          transition: background 0.7s ease; animation: av-bl-glow 2.6s ease-in-out infinite; }
        .av-bl-stage { position: relative; width: 220px; height: 220px; display: flex; align-items: center; justify-content: center; }
        .av-bl-floor { position: absolute; left: 50%; bottom: 22px; width: 110px; height: 16px; transform: translateX(-50%);
          border-radius: 50%; background: radial-gradient(closest-side, color-mix(in srgb, var(--g) 55%, #000), transparent);
          opacity: 0.55; animation: av-bl-floor 2.2s ease-in-out infinite; }
        .av-bl-item { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; visibility: hidden; }
        .av-bl-item.on { visibility: visible; animation: av-bl-pop 0.66s cubic-bezier(0.2, 1.35, 0.4, 1) both; }
        .av-bl-ring { position: absolute; left: 50%; top: 50%; width: 120px; height: 120px; margin: -60px 0 0 -60px; border-radius: 50%;
          border: 2px solid var(--g); opacity: 0; pointer-events: none; animation: av-bl-ring 0.95s ease-out both; }
        .av-bl-spark { position: absolute; left: 50%; top: 50%; width: 7px; height: 7px; margin: -3.5px 0 0 -3.5px; border-radius: 50%;
          background: var(--g); opacity: 0; pointer-events: none; animation: av-bl-spark 0.85s ease-out both; }
        @keyframes av-bl-pop { 0% { opacity: 0; transform: translateY(26px) scale(0.35); }
          55% { opacity: 1; transform: translateY(-6px) scale(1.1); } 100% { opacity: 1; transform: none; } }
        @keyframes av-bl-ring { 0% { opacity: 0.7; transform: scale(0.55); } 100% { opacity: 0; transform: scale(2.1); } }
        @keyframes av-bl-spark { 0% { opacity: 0.95; transform: rotate(var(--a)) translateY(-34px) scale(1); }
          100% { opacity: 0; transform: rotate(var(--a)) translateY(-104px) scale(0.3); } }
        @keyframes av-bl-glow { 0%, 100% { opacity: 0.7; transform: translate(-50%, -50%) scale(1); }
          50% { opacity: 1; transform: translate(-50%, -50%) scale(1.07); } }
        @keyframes av-bl-floor { 0%, 100% { transform: translateX(-50%) scale(1); opacity: 0.55; }
          50% { transform: translateX(-50%) scale(0.84); opacity: 0.36; } }
        @media (prefers-reduced-motion: reduce) {
          .av-bl-glow, .av-bl-floor, .av-bl-item.on, .av-bl-ring, .av-bl-spark { animation: none; }
          .av-bl-ring, .av-bl-spark { display: none; }
          .av-bl-item.on { opacity: 1; }
        }
      `}</style>
      <div className="av-bl-glow" aria-hidden="true" />
      <div className="av-bl-stage" aria-hidden="true">
        <div className="av-bl-floor" />
        {SEQ.map((b, n) => (
          <div key={b.value} className={`av-bl-item${n === i ? " on" : ""}`}>
            <BuddyAvatar value={b.value} size={150} />
          </div>
        ))}
        {i > 0 && (
          <div key={`fx${i}`}>
            <div className="av-bl-ring" />
            {SPARKS.map((a) => (
              <i key={a} className="av-bl-spark" style={{ "--a": `${a}deg` } as React.CSSProperties} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
