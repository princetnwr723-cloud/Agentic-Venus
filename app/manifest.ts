import type { MetadataRoute } from "next";
import { SITE_DESCRIPTION, SITE_NAME } from "@/lib/seo";

// Installed-app identity: opens straight into the chat (/dashboard), never the
// landing page. id pins the installed app to that start URL across deploys.
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/dashboard",
    name: SITE_NAME,
    short_name: SITE_NAME,
    description: SITE_DESCRIPTION,
    lang: "en",
    dir: "ltr",
    start_url: "/dashboard",
    scope: "/",
    display: "standalone",
    display_override: ["standalone", "minimal-ui"],
    // No orientation lock: phones stay portrait naturally, iPad/tablet can rotate.
    categories: ["productivity", "business"],
    // Splash/background matches the app's own dark surface: no colour flash
    // between the home-screen tap and the buddy loader.
    background_color: "#0a0a0b",
    theme_color: "#0a0a0b",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
      { src: "/apple-touch-icon.png", sizes: "180x180", type: "image/png", purpose: "any" },
    ],
  };
}
