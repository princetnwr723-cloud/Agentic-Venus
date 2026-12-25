// The loading screen: our fuzzy orange square buddy. No name, no text.
// Its motion is copied frame by frame from a 60 fps screen recording: rest and blink, look left while it stretches
// into a small hop, look right, look back to the middle, breathe. The eyes are separate pictures on an eyeless body so
// they can look around. Used by app/loading.tsx, the login page while it checks who is signed in, and the PC app start.
export default function BuddyLoader() {
  return (
    <div className="av-bl" role="status" aria-label="Loading">
      <style>{`
        .av-bl { position: fixed; inset: 0; z-index: 90; display: flex; align-items: center; justify-content: center; background: #0e0e0e; }
        .av-bl-body { position: relative; width: 56px; height: 56px; transform-origin: 50% 93%;
          filter: drop-shadow(0 9px 20px rgba(234, 83, 4, 0.28)); animation: av-bl-body 3.58s linear infinite; }
        .av-bl-body > img { display: block; width: 100%; height: 100%; filter: hue-rotate(-9deg) saturate(1.08); }
        .av-bl-eyes { position: absolute; inset: 0; animation: av-bl-look 3.58s linear infinite; }
        .av-bl-eyes img { position: absolute; top: 36.2%; width: 14%; height: 18.6%; animation: av-bl-blink 3.58s linear infinite; }
        @keyframes av-bl-body { 0.00% { transform: translateY(0.0px) scale(1.000, 1.000); } 11.63% { transform: translateY(0.0px) scale(1.000, 0.992); } 13.49% { transform: translateY(0.0px) scale(1.017, 0.992); } 18.60% { transform: translateY(0.0px) scale(1.017, 0.975); } 27.44% { transform: translateY(0.0px) scale(1.033, 0.975); } 31.16% { transform: translateY(-5.4px) scale(1.000, 0.983); } 31.63% { transform: translateY(-5.4px) scale(1.000, 1.000); } 34.42% { transform: translateY(-9.4px) scale(0.983, 1.025); } 34.88% { transform: translateY(-10.6px) scale(0.983, 1.017); } 35.81% { transform: translateY(-10.6px) scale(0.975, 1.034); } 37.21% { transform: translateY(-12.0px) scale(0.967, 1.025); } 38.60% { transform: translateY(-10.6px) scale(0.967, 1.034); } 39.53% { transform: translateY(-10.6px) scale(0.983, 1.017); } 42.79% { transform: translateY(-5.4px) scale(1.000, 1.008); } 43.26% { transform: translateY(-5.4px) scale(1.000, 0.992); } 44.65% { transform: translateY(-2.6px) scale(1.000, 0.992); } 45.12% { transform: translateY(-2.6px) scale(1.000, 0.975); } 45.58% { transform: translateY(-1.4px) scale(1.017, 0.983); } 46.98% { transform: translateY(0.0px) scale(1.017, 0.983); } 52.09% { transform: translateY(0.0px) scale(1.000, 1.000); } 79.07% { transform: translateY(0.0px) scale(1.000, 0.992); } 80.00% { transform: translateY(0.0px) scale(1.017, 0.992); } 89.77% { transform: translateY(0.0px) scale(1.033, 0.975); } 100.00% { transform: translateY(0.0px) scale(1.000, 1.000); } }
        @keyframes av-bl-look { 0.00% { transform: translateX(-0.6px); } 25.58% { transform: translateX(-0.6px); } 26.98% { transform: translateX(-1.4px); } 31.16% { transform: translateX(-7.0px); } 35.81% { transform: translateX(-8.0px); } 52.09% { transform: translateX(-8.0px); } 54.42% { transform: translateX(-5.0px); } 57.67% { transform: translateX(4.4px); } 60.00% { transform: translateX(6.6px); } 79.07% { transform: translateX(6.6px); } 81.40% { transform: translateX(5.0px); } 83.26% { transform: translateX(2.4px); } 89.77% { transform: translateX(-0.6px); } 100.00% { transform: translateX(-0.6px); } }
        @keyframes av-bl-blink { 0.00% { transform: scaleY(1.00); } 11.63% { transform: scaleY(0.96); } 12.56% { transform: scaleY(0.81); } 14.42% { transform: scaleY(0.07); } 16.74% { transform: scaleY(0.93); } 18.60% { transform: scaleY(1.00); } 100.00% { transform: scaleY(1.00); } }
        @media (prefers-reduced-motion: reduce) { .av-bl-body, .av-bl-eyes, .av-bl-eyes img { animation: none; } }
      `}</style>
      <div className="av-bl-body" aria-hidden="true">
        <img src="/buddies/loader-body.webp" alt="" fetchPriority="high" />
        <span className="av-bl-eyes">
          <img src="/buddies/loader-eye.webp" alt="" style={{ left: "28%" }} />
          <img src="/buddies/loader-eye.webp" alt="" style={{ left: "58%" }} />
        </span>
      </div>
    </div>
  );
}
