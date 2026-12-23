// One-shot short video (launch / promo / announcement): the scene is built by
// code from the owner's words, so a 5-second video is ONE tool call instead of
// a fragile chain of studio steps that a provider limit can break halfway.
// Pure: no imports, safe in tests. Custom/creative videos still use the studio.

export type VideoMakeInput = {
  title: string;
  subtitle?: string;
  lines?: string[];
  seconds?: number;
  format?: "landscape" | "portrait" | "square";
  accent?: string;
};

const esc = (s: string) =>
  String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").slice(0, 160);

export function videoMakeSpec(input: VideoMakeInput): { title: string; subtitle: string; lines: string[]; seconds: number; width: number; height: number; accent: string } {
  const title = String(input.title ?? "").trim().slice(0, 90) || "AgenticVenus";
  const subtitle = String(input.subtitle ?? "").trim().slice(0, 140);
  const lines = (Array.isArray(input.lines) ? input.lines : []).map((l) => String(l ?? "").trim().slice(0, 90)).filter(Boolean).slice(0, 4);
  const seconds = Math.min(30, Math.max(3, Math.round(Number(input.seconds) || 5)));
  const dims = input.format === "portrait" ? [720, 1280] : input.format === "square" ? [960, 960] : [1280, 720];
  const accent = /^#[0-9a-f]{6}$/i.test(String(input.accent ?? "")) ? String(input.accent) : "#2dd4bf";
  return { title, subtitle, lines, seconds, width: dims[0], height: dims[1], accent };
}

/** Deterministic HTML scene: CSS animations only, seeked frame-by-frame by the capture helper. */
export function videoMakeScene(input: VideoMakeInput): string {
  const s = videoMakeSpec(input);
  const lineHtml = s.lines
    .map((l, i) => `<div class="line" style="animation-delay:${(1.1 + i * 0.55).toFixed(2)}s">${esc(l)}</div>`)
    .join("\n");
  return `<!doctype html>
<html><head><meta charset="utf-8"><style>
  * { margin:0; box-sizing:border-box; font-family: system-ui, "Segoe UI", Roboto, sans-serif; }
  body { width:${s.width}px; height:${s.height}px; overflow:hidden; background:#0b0f14; color:#f4f7f9;
         display:flex; flex-direction:column; align-items:center; justify-content:center; text-align:center; padding:64px; }
  .glow { position:absolute; width:70%; height:55%; border-radius:50%; background:${s.accent}; opacity:.22; filter:blur(90px);
          animation: pulse ${s.seconds}s ease-in-out both; }
  @keyframes pulse { 0%{transform:scale(.7);opacity:.08} 45%{transform:scale(1.05);opacity:.26} 100%{transform:scale(1);opacity:.2} }
  .buddy { width:120px; height:120px; border-radius:38% 42% 40% 44%; background:${s.accent};
           animation: pop .8s cubic-bezier(.2,1.6,.4,1) both, bob 2.2s ease-in-out .8s infinite; position:relative; }
  .buddy::before,.buddy::after { content:""; position:absolute; top:44px; width:15px; height:20px; border-radius:50%; background:#0b0f14; }
  .buddy::before { left:34px; } .buddy::after { right:34px; }
  @keyframes pop { from{transform:scale(.4);opacity:0} to{transform:scale(1);opacity:1} }
  @keyframes bob { 0%,100%{transform:translateY(0)} 50%{transform:translateY(-10px)} }
  h1 { margin-top:40px; font-size:${s.width < s.height ? 64 : 76}px; line-height:1.08; letter-spacing:-.02em;
       animation: rise .7s ease-out .35s both; position:relative; }
  .sub { margin-top:18px; font-size:32px; color:#b9c6cf; animation: rise .7s ease-out .7s both; position:relative; }
  .lines { margin-top:34px; display:flex; flex-direction:column; gap:12px; position:relative; }
  .line { font-size:28px; color:#e8f0f3; background:rgba(255,255,255,.07); border:1px solid rgba(255,255,255,.12);
          border-radius:999px; padding:10px 26px; animation: rise .55s ease-out both; }
  @keyframes rise { from{transform:translateY(26px);opacity:0} to{transform:translateY(0);opacity:1} }
  .foot { position:absolute; bottom:38px; font-size:22px; color:#7d8b95; animation: rise .7s ease-out 1s both; }
</style></head><body>
  <div class="glow"></div>
  <div class="buddy"></div>
  <h1>${esc(s.title)}</h1>
  ${s.subtitle ? `<div class="sub">${esc(s.subtitle)}</div>` : ""}
  ${lineHtml ? `<div class="lines">${lineHtml}</div>` : ""}
  <div class="foot">agenticvnus.xyz</div>
  <script>window.VIDEO_DURATION = ${s.seconds};</script>
</body></html>`;
}

/** Short honest status lines. Never a technical paragraph, never fake monitoring. */
export const videoStatusText = {
  rendering: "Your video is rendering. I will post it here as soon as it is ready.",
  setup: "The video studio is setting up in the computer (first time only, about a minute). I will continue automatically.",
  needsComputer: "Videos need the cloud computer. Add an E2B key in Settings → Keys, then ask again and I will make it.",
  failed: "The video could not be rendered this time. Ask me to try again and I will use the backup route.",
} as const;
