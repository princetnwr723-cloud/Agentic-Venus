"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import { useAccess } from "@/lib/billing-client";
import { useBrandColor } from "@/components/landing/useBrandColor";
import { Nav, Hero } from "@/components/landing2/Top";
import { Duo, Schedule, Quad, GateDemo, Rings, Steps3, MarketStrip } from "@/components/landing2/Sections";
import { Pricing, Faq, Download, Closing, Footer } from "@/components/landing2/Lower";
import "@/components/landing2/landing2.css";

export const PROMPT_KEY = "av:landing-prompt";

export default function Landing2() {
  const { user, loading } = useAuth();
  const router = useRouter();
  const brand = useBrandColor();
  const access = useAccess();

  // the PC app has no use for the marketing page: signed out, it starts at the login page
  useEffect(() => {
    if (!loading && !user && "venusDesktop" in window) router.replace("/login");
  }, [user, loading, router]);

  const signin = () => router.push("/login?mode=signin");
  const signup = () => router.push("/login?mode=signup");
  const primary = () => (user ? router.push("/dashboard") : signup());
  const download = () => document.getElementById("download")?.scrollIntoView({ behavior: "smooth" });

  function run(prompt: string) {
    try { sessionStorage.setItem(PROMPT_KEY, prompt); } catch { /* private mode: the prompt is just not carried over */ }
    primary();
  }

  return (
    <main className="l2" style={{ "--brand": brand } as React.CSSProperties}>
      <Nav signedIn={!!user} onDownload={download} onSignin={signin} onPrimary={primary} />
      <Hero onRun={run} />
      <Duo />
      <Schedule />
      <Quad />
      <GateDemo />
      <Rings />
      <Steps3 />
      <MarketStrip />
      <Pricing
        current={user ? access?.plan ?? null : null}
        onFree={primary}
        onPaid={(id) => (user ? router.push(`/checkout?plan=${id}`) : signup())}
      />
      <Faq />
      <Download />
      <Closing signedIn={!!user} onPrimary={primary} />
      <Footer />
    </main>
  );
}
