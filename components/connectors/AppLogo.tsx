"use client";

import { useState } from "react";

/** An app's logo on a light tile (logos are drawn for white backgrounds), with its first letter as the fallback. */
export default function AppLogo({ src, name, size = 40 }: { src?: string; name: string; size?: number }) {
  const [bad, setBad] = useState(false);
  const box = { width: size, height: size, borderRadius: Math.round(size * 0.28) } as const;
  if (!src || bad) {
    return <span style={box} className="flex shrink-0 items-center justify-center border border-line bg-panel2 text-sm font-semibold text-muted" aria-hidden="true">{(name || "?").slice(0, 1).toUpperCase()}</span>;
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt="" width={size} height={size} loading="lazy" referrerPolicy="no-referrer" onError={() => setBad(true)} style={box} className="shrink-0 border border-line bg-white object-contain p-[18%]" />
  );
}
