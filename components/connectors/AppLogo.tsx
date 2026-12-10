"use client";

import { useEffect, useState } from "react";

/** An app's logo on a light tile (logos are drawn for white backgrounds). Tries Composio's logo, then its logo service by app name, then the first letter. */
export default function AppLogo({ src, slug, name, size = 40 }: { src?: string; slug?: string; name: string; size?: number }) {
  const chain = [src, slug ? `https://logos.composio.dev/api/${slug}` : ""].filter((x): x is string => Boolean(x));
  const key = chain.join("|");
  const [i, setI] = useState(0);
  useEffect(() => { setI(0); }, [key]);
  const box = { width: size, height: size, borderRadius: Math.round(size * 0.28) } as const;
  const url = chain[i];
  if (!url) {
    return <span style={box} className="flex shrink-0 items-center justify-center border border-line bg-panel2 text-sm font-semibold text-muted" aria-hidden="true">{(name || "?").slice(0, 1).toUpperCase()}</span>;
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img key={url} src={url} alt="" width={size} height={size} decoding="async" onError={() => setI((n) => n + 1)} style={{ ...box, padding: Math.round(size * 0.16) }} className="shrink-0 border border-line bg-white object-contain" />
  );
}
