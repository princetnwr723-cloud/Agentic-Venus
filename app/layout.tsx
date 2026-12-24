import type { Metadata, Viewport } from "next";
import { Inter } from "next/font/google";
import { AuthProvider } from "@/lib/auth-context";
import { KeysProvider } from "@/lib/keys-context";
import LimitModal from "@/components/LimitModal";
import NativeBridge from "@/components/NativeBridge";
import KeyboardViewport from "@/components/KeyboardViewport";
import RunKeeper from "@/components/agent/RunKeeper";
import ThemeProvider from "@/components/ThemeProvider";
import I18nEngine from "@/components/I18nEngine";
import AnalyticsPageview from "@/components/AnalyticsPageview";
import AutoRepair, { FixBoundary } from "@/components/autorepair/AutoRepair";
import "./globals.css";
import "./mobile.css";
import "./app-feel.css";
import "./theme.css";
import { SITE_DESCRIPTION, SITE_NAME, SITE_TITLE } from "@/lib/seo";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
  display: "swap",
});

const THEME_BOOT = `try{var d=document.documentElement;if(matchMedia("(display-mode: standalone)").matches||navigator.standalone)d.setAttribute("data-standalone","1");if(matchMedia("(pointer: coarse)").matches)d.setAttribute("data-touch","1")}catch(e){}try{if(window.venusDesktop)document.documentElement.setAttribute("data-desktop","1")}catch(e){}try{var t=localStorage.getItem("av:theme");document.documentElement.setAttribute("data-theme",t==="light"?"light":"dark");{var a=localStorage.getItem("av:accent");if(/^(blue|emerald|orange|rose)$/.test(a||""))document.documentElement.setAttribute("data-accent",a);var z=+localStorage.getItem("av:ui-size");if(z>=90&&z<=150)document.documentElement.style.fontSize=z+"%";var pv=JSON.parse(localStorage.getItem("av:preset-vars")||"null");if(pv&&pv.m===document.documentElement.getAttribute("data-theme")&&pv.v)for(var k in pv.v)if(/^[a-z0-9]+$/.test(k)&&/^[0-9 ]+$/.test(pv.v[k]))document.documentElement.style.setProperty("--c-"+k,pv.v[k])}}catch(e){}`;

export const metadata: Metadata = {
  title: SITE_TITLE,
  description: SITE_DESCRIPTION,
  applicationName: SITE_NAME,
  // App/agent only: no SEO/OG surface here (that is the landing site's job).
  robots: { index: false, follow: false },
  // Installed app (PWA): manifest + iOS home-screen behaviour. iOS ignores the
  // manifest for these, so appleWebApp emits apple-mobile-web-app-capable,
  // apple-mobile-web-app-status-bar-style and the home-screen title.
  manifest: "/manifest.webmanifest",
  appleWebApp: {
    capable: true,
    title: SITE_NAME,
    statusBarStyle: "black-translucent",
  },
  icons: {
    icon: [
      { url: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
  other: { "mobile-web-app-capable": "yes" },
};


export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  // Android: shrink the page when the keyboard opens, so the message box
  // rides just above it instead of hiding behind it.
  interactiveWidget: "resizes-content",
  themeColor: "#0a0a0b",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className={inter.variable} data-theme="dark" suppressHydrationWarning>
      <head>
        {/* sets the saved theme before the first paint, so there is no dark/light flash */}
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOT }} />
      </head>
      <body className="font-sans antialiased">
        <AuthProvider>
          <KeysProvider>
            <FixBoundary>{children}</FixBoundary>
            <AutoRepair />
          </KeysProvider>
          <LimitModal />
          <KeyboardViewport /><NativeBridge />
          <RunKeeper />
          <ThemeProvider />
          <I18nEngine />
          <AnalyticsPageview />
        </AuthProvider>
      </body>
    </html>
  );
}
