"use client";

import { useId } from "react";

/**
 * Venus Dive logo (Prince's approved direction): a glossy soft cloud/flower
 * blob in icy blue with a white glossy rim, holding a dark navy downward
 * letter V (point down) with two white ring eyes and a small smile on it. Static copies:
 * public/venus-dive-logo.svg / .png (plain mark: public/venus-dive-mark.*).
 */
const BLOB_PATH =
  "M454.5 256.0 L459.2 267.1 L463.2 278.6 L465.6 290.5 L465.8 302.5 L463.5 314.0 L458.7 324.8 L451.7 334.6 L442.9 343.3 L433.2 351.0 L423.2 357.9 L413.7 364.6 L405.2 371.4 L397.7 378.8 L391.2 387.2 L385.4 396.5 L379.8 406.6 L373.8 417.0 L366.9 427.2 L358.8 436.5 L349.4 444.1 L338.7 449.6 L326.9 452.7 L314.6 453.4 L302.2 452.2 L289.9 449.6 L278.1 446.4 L266.8 443.3 L256.0 441.1 L245.3 440.0 L234.6 440.3 L223.5 441.7 L211.8 443.8 L199.6 445.7 L187.1 446.9 L174.7 446.5 L162.6 444.1 L151.5 439.4 L141.7 432.4 L133.4 423.5 L126.7 413.3 L121.1 402.4 L116.3 391.5 L111.8 381.0 L106.8 371.4 L101.0 362.7 L94.1 354.7 L86.0 347.1 L77.1 339.6 L67.9 331.6 L59.2 322.8 L51.7 313.1 L46.2 302.5 L43.1 291.1 L42.6 279.3 L44.5 267.5 L48.5 256.0 L53.9 245.0 L59.7 234.5 L65.3 224.6 L70.0 214.8 L73.4 205.0 L75.5 194.7 L76.6 183.9 L77.1 172.4 L77.8 160.5 L79.5 148.4 L82.6 136.7 L87.7 125.8 L95.0 116.4 L104.1 108.7 L114.9 102.8 L126.7 98.7 L138.9 95.8 L150.9 93.8 L162.4 91.8 L173.2 89.3 L183.3 85.7 L192.8 80.9 L202.2 75.0 L211.8 68.2 L221.9 61.3 L232.7 55.0 L244.1 50.1 L256.0 47.2 L268.1 46.8 L280.0 49.0 L291.5 53.5 L302.2 59.8 L312.0 67.3 L321.2 75.2 L330.0 82.7 L338.8 89.3 L347.9 94.7 L357.7 99.0 L368.4 102.4 L379.8 105.4 L391.6 108.8 L403.4 113.0 L414.5 118.6 L424.3 125.8 L432.2 134.8 L437.9 145.2 L441.4 156.6 L442.9 168.7 L443.0 180.9 L442.4 192.7 L441.9 204.1 L442.0 214.8 L443.3 225.1 L446.0 235.2 L449.9 245.4 Z";
const V_PATH =
  "M188 182 C210 182 238 214 256 232 C274 214 302 182 324 182 C348 182 360 206 350 232 C332 278 300 338 278 372 C266 390 246 390 234 372 C212 338 180 278 162 232 C152 206 164 182 188 182 Z";

export default function VenusDiveLogo({
  size = 28,
  className,
  title,
}: {
  size?: number;
  /** kept for call-site compatibility; the blob is the mark in every context */
  variant?: "tile" | "mark";
  className?: string;
  /** set only when the logo is the sole label (otherwise it stays decorative) */
  title?: string;
}) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "");
  const blobId = `vd-blob-${uid}`;
  const rimId = `vd-rim-${uid}`;
  const glowId = `vd-glow-${uid}`;
  const glossId = `vd-gloss-${uid}`;
  const triId = `vd-tri-${uid}`;
  const clipId = `vd-clip-${uid}`;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 512 512"
      className={className}
      role={title ? "img" : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
      focusable="false"
      style={{ display: "block", flexShrink: 0 }}
    >
      <defs>
        <radialGradient id={blobId} cx="0.5" cy="0.42" r="0.72">
          <stop offset="0" stopColor="#7cc9ff" />
          <stop offset="0.45" stopColor="#c4ecff" />
          <stop offset="0.78" stopColor="#eaf9ff" />
          <stop offset="1" stopColor="#ffffff" />
        </radialGradient>
        <linearGradient id={rimId} x1="70" y1="40" x2="440" y2="480" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#ffffff" />
          <stop offset="0.5" stopColor="#bfe9ff" />
          <stop offset="1" stopColor="#7cc7ff" />
        </linearGradient>
        <radialGradient id={glowId} cx="0.5" cy="0.5" r="0.5">
          <stop offset="0" stopColor="#3fa9ff" stopOpacity="0.65" />
          <stop offset="0.65" stopColor="#3fa9ff" stopOpacity="0.22" />
          <stop offset="1" stopColor="#3fa9ff" stopOpacity="0" />
        </radialGradient>
        <radialGradient id={glossId} cx="0.5" cy="0.5" r="0.5">
          <stop offset="0" stopColor="#ffffff" stopOpacity="0.95" />
          <stop offset="0.6" stopColor="#ffffff" stopOpacity="0.35" />
          <stop offset="1" stopColor="#ffffff" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={triId} x1="170" y1="150" x2="300" y2="390" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#0a3a5c" />
          <stop offset="0.55" stopColor="#07224a" />
          <stop offset="1" stopColor="#040736" />
        </linearGradient>
        <clipPath id={clipId}>
          <path d={BLOB_PATH} />
        </clipPath>
      </defs>
      <path d={BLOB_PATH} fill={`url(#${blobId})`} />
      <g clipPath={`url(#${clipId})`}>
        <ellipse cx="256" cy="272" rx="175" ry="165" fill={`url(#${glowId})`} />
        <ellipse cx="205" cy="112" rx="190" ry="88" fill={`url(#${glossId})`} transform="rotate(-16 205 112)" />
        <ellipse cx="256" cy="478" rx="230" ry="86" fill={`url(#${glossId})`} opacity="0.8" />
      </g>
      <path d={BLOB_PATH} fill="none" stroke={`url(#${rimId})`} strokeWidth="7" />
      <ellipse cx="256" cy="384" rx="88" ry="22" fill={`url(#${glowId})`} />
      <path d={V_PATH} fill={`url(#${triId})`} />
      <circle cx="234" cy="262" r="14" fill="none" stroke="#ffffff" strokeWidth="8" />
      <circle cx="278" cy="262" r="14" fill="none" stroke="#ffffff" strokeWidth="8" />
      <path d="M244 292 Q256 301 268 292" fill="none" stroke="#ffffff" strokeWidth="7" strokeLinecap="round" />
    </svg>
  );
}
