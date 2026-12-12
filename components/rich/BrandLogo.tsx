"use client";

import { useEffect, useState } from "react";
import { Calendar, Code2, FileText, Globe, Image as ImageIcon, Mail, MapPin, MessageSquare, Phone, Search, Sparkles, Video, Wrench, type LucideIcon } from "lucide-react";
import { logoUrls, type Brand, type BrandIcon } from "@/lib/brand-logos";

const ICON: Record<BrandIcon, LucideIcon> = {
  globe: Globe, file: FileText, mail: Mail, map: MapPin, image: ImageIcon, code: Code2, calendar: Calendar,
  message: MessageSquare, video: Video, phone: Phone, search: Search, wrench: Wrench, sparkles: Sparkles,
};

/**
 * One logo tile. A known brand shows its real logo on a white tile (logos are drawn for light backgrounds); if the logo
 * cannot load, or the name has no brand, a coloured tile with a symbol or the first letter is drawn (like "T" for Tenley).
 */
export default function BrandLogo({ brand, name, color, glyph, icon, size = 40, round = false }: {
  brand?: Brand | null; name: string; color: string; glyph?: string; icon?: BrandIcon | null; size?: number; round?: boolean;
}) {
  const urls = logoUrls(brand ?? null);
  const key = urls.join("|");
  const [i, setI] = useState(0);
  useEffect(() => { setI(0); }, [key]);
  const radius = round ? "9999px" : Math.round(size * 0.3);
  const box = { width: size, height: size, borderRadius: radius } as const;
  const url = urls[i];

  if (url) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        key={url} src={url} alt="" width={size} height={size} decoding="async" loading="lazy" referrerPolicy="no-referrer"
        onError={() => setI((n) => n + 1)}
        style={{ ...box, padding: Math.round(size * 0.17) }}
        className="shrink-0 bg-white object-contain shadow-[0_1px_2px_rgba(0,0,0,0.25)] ring-1 ring-black/5"
      />
    );
  }
  const Icon = icon ? ICON[icon] : null;
  return (
    <span
      aria-hidden="true"
      style={{ ...box, background: `linear-gradient(145deg, ${color}, ${color}d9)`, fontSize: Math.round(size * 0.46) }}
      className="flex shrink-0 select-none items-center justify-center font-semibold leading-none text-white shadow-[0_1px_2px_rgba(0,0,0,0.3)] ring-1 ring-white/10"
    >
      {Icon ? <Icon size={Math.round(size * 0.52)} strokeWidth={2.2} /> : (glyph || (name || "?").slice(0, 1).toUpperCase())}
    </span>
  );
}
