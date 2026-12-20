// Loading screen: our logo with a soft glow on black, the name under it,
// and a thin progress shimmer. Self-contained (no CSS import) so it can
// paint instantly on any route transition. The dashboard reuses it while
// auth resolves (app/dashboard/page.tsx).
export default function Loading() {
  return (
    <div className="av-loading" role="status" aria-label="Loading AgenticVenus">
      <style>{`
        .av-loading { position: fixed; inset: 0; z-index: 90; display: flex; flex-direction: column;
          align-items: center; justify-content: center; gap: 22px; background: #050507; color: #f4f4f8;
          font-family: var(--font-inter), -apple-system, "Segoe UI", sans-serif; overflow: hidden; }
        .av-loading::before { content: ""; position: absolute; left: 50%; top: 42%; width: 560px; height: 560px;
          transform: translate(-50%, -50%); border-radius: 50%; pointer-events: none;
          background: radial-gradient(closest-side, rgba(139,124,255,0.32), rgba(255,111,174,0.12) 55%, transparent 72%);
          animation: av-loading-glow 2.6s ease-in-out infinite; }
        .av-loading-logo { position: relative; width: 92px; height: 92px; border-radius: 26px;
          box-shadow: 0 24px 70px -18px rgba(139,124,255,0.75), 0 0 0 1px rgba(255,255,255,0.09);
          animation: av-loading-breathe 2.6s ease-in-out infinite; }
        .av-loading-name { position: relative; font-size: 26px; font-weight: 650; letter-spacing: -0.03em; line-height: 1; }
        .av-loading-sub { position: relative; margin-top: -12px; font-size: 13.5px; color: rgba(244,244,248,0.55); letter-spacing: 0.01em; }
        .av-loading-bar { position: relative; width: 148px; height: 3px; border-radius: 999px; overflow: hidden;
          background: rgba(255,255,255,0.12); }
        .av-loading-bar i { position: absolute; top: 0; bottom: 0; width: 44%; border-radius: 999px;
          background: linear-gradient(90deg, #8b7cff, #ff6fae, #ffa95c); animation: av-loading-slide 1.35s ease-in-out infinite; }
        @keyframes av-loading-glow { 0%, 100% { opacity: 0.65; transform: translate(-50%,-50%) scale(1); }
          50% { opacity: 1; transform: translate(-50%,-50%) scale(1.08); } }
        @keyframes av-loading-breathe { 0%, 100% { transform: scale(1); } 50% { transform: scale(1.035); } }
        @keyframes av-loading-slide { 0% { left: -46%; } 100% { left: 102%; } }
        @media (prefers-reduced-motion: reduce) {
          .av-loading::before, .av-loading-logo, .av-loading-bar i { animation: none; }
          .av-loading-bar i { left: 28%; }
        }
      `}</style>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img className="av-loading-logo" src="/logo.png" alt="" width={92} height={92} />
      <div className="av-loading-name">AgenticVenus</div>
      <div className="av-loading-sub">Loading your workspace…</div>
      <div className="av-loading-bar" aria-hidden="true"><i /></div>
    </div>
  );
}
