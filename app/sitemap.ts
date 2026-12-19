import type { MetadataRoute } from "next";
import { SITE_URL } from "@/lib/seo";

// Only public pages belong here. Login, dashboard, checkout and other private pages are left out on purpose.
export default function sitemap(): MetadataRoute.Sitemap {
  const now = new Date();
  const pages: { path: string; freq: "daily" | "weekly" | "monthly" | "yearly"; priority: number }[] = [
    { path: "", freq: "weekly", priority: 1 },
    { path: "/pricing", freq: "weekly", priority: 0.9 },
    { path: "/docs", freq: "weekly", priority: 0.8 },
    { path: "/marketplace", freq: "weekly", priority: 0.7 },
    { path: "/business", freq: "monthly", priority: 0.6 },
    { path: "/venus-dive", freq: "weekly", priority: 0.9 },
    { path: "/status", freq: "daily", priority: 0.4 },
    { path: "/privacy", freq: "yearly", priority: 0.3 },
    { path: "/terms", freq: "yearly", priority: 0.3 },
  ];
  return pages.map((p) => ({
    url: `${SITE_URL}${p.path}`,
    lastModified: now,
    changeFrequency: p.freq,
    priority: p.priority,
  }));
}
