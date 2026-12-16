import type { MetadataRoute } from "next";
import { SITE_URL } from "@/lib/seo";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      // private or app-only areas: no reason for Google to crawl them
      disallow: [
        "/api/",
        "/dashboard",
        "/account",
        "/agent",
        "/control",
        "/checkout",
        "/channel-pay",
        "/choose-plan",
        "/app-login",
        "/desktop-login",
        "/native-login",
        "/mcp-authorize",
        "/vpassword",
        "/runs",
        "/setup",
      ],
    },
    sitemap: `${SITE_URL}/sitemap.xml`,
    host: SITE_URL,
  };
}
