import type { Metadata, Viewport } from "next";
import { Inter } from "next/font/google";
import { AuthProvider } from "@/lib/auth-context";
import { KeysProvider } from "@/lib/keys-context";
import LimitModal from "@/components/LimitModal";
import NativeBridge from "@/components/NativeBridge";
import BriefCenter from "@/components/BriefCenter";
import RunKeeper from "@/components/agent/RunKeeper";
import ThemeProvider from "@/components/ThemeProvider";
import I18nEngine from "@/components/I18nEngine";
import AutoRepair, { FixBoundary } from "@/components/autorepair/AutoRepair";
import "./globals.css";
import "./mobile.css";
import "./theme.css";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
  display: "swap",
});

const THEME_BOOT = `try{var t=localStorage.getItem("av:theme");document.documentElement.setAttribute("data-theme",t==="light"&&location.pathname!=="/"?"light":"dark");if(location.pathname!=="/"){var a=localStorage.getItem("av:accent");if(/^(blue|emerald|orange|rose)$/.test(a||""))document.documentElement.setAttribute("data-accent",a);var z=+localStorage.getItem("av:ui-size");if(z>=90&&z<=150)document.documentElement.style.fontSize=z+"%";var pv=JSON.parse(localStorage.getItem("av:preset-vars")||"null");if(pv&&pv.m===document.documentElement.getAttribute("data-theme")&&pv.v)for(var k in pv.v)if(/^[a-z0-9]+$/.test(k)&&/^[0-9 ]+$/.test(pv.v[k]))document.documentElement.style.setProperty("--c-"+k,pv.v[k])}}catch(e){}`;

export const metadata: Metadata = {
  title: "AgenticVenus — AI teammates that finish the work",
  description:
    "Give real work to AI teammates with their own computer. They sign into your tools, work while you're away, and only come back when something needs you.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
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
          <NativeBridge />
          <RunKeeper />
          <BriefCenter />
          <ThemeProvider />
          <I18nEngine />
        </AuthProvider>
      </body>
    </html>
  );
}
