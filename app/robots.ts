import type { MetadataRoute } from "next";

// App/agent only: nothing here is for search engines. The public site is
// https://www.agenticvnus.xyz (separate landing host).
export default function robots(): MetadataRoute.Robots {
  return { rules: { userAgent: "*", disallow: "/" } };
}
