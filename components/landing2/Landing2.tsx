"use client";

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import { useAccess } from "@/lib/billing-client";
import { useBrandColor } from "@/components/landing/useBrandColor";
import { Nav, Hero } from "@/components/landing2/Top";
import { Duo, GateDemo, Steps3 } from "@/components/landing2/Sections";
import { Jobs, Independent, BringAI, TeamsRoutines, Integrations } from "@/components/landing2/Jobs";
import { Pricing, Faq, Download, Closing, Footer } from "@/components/landing2/Lower";
import SeeItWork from "@/components/landing2/SeeItWork";
import VideoProofs from "@/components/landing2/VideoProofs";
import { track } from "@/lib/analytics";
import { detectDesktopOs, downloadUrlForOs } from "@/lib/download-links";
import "@/components/landing2/landing2.css";

export const PROMPT_KEY = "av:landing-prompt";

export default function Landing2() {
  const { user, loading } = useAuth();
  const router = useRouter();
  const brand = useBrandColor();
  const access = useAccess();
  const root = useRef<HTMLElement>(null);

  // old or slow devices: no endless animation, no blur layers (see .l2.lite in landing2.css)
  useEffect(() => {
    const el = root.current; if (!el) return;
    const n = navigator as Navigator & { deviceMemory?: number; connection?: { saveData?: boolean } };
    const slow = (n.hardwareConcurrency || 8) <= 4 || (n.deviceMemory ?? 8) <= 4 || !!n.connection?.saveData;
    if (slow) el.classList.add("lite");
    // sections that are off screen stop animating, so only what you see costs anything
    if (!("IntersectionObserver" in window)) return;
    const io = new IntersectionObserver((es) => es.forEach((e) => e.target.classList.toggle("off", !e.isIntersecting)), { rootMargin: "120px" });
    el.querySelectorAll("section").forEach((x) => io.observe(x));
    // scroll reveal: items fade up one after another as they enter the screen (skipped for reduced motion / slow devices)
    let rv: IntersectionObserver | undefined;
    if (!slow && !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      rv = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { e.target.classList.add("in"); rv?.unobserve(e.target); } }), { threshold: 0.12 });
      el.querySelectorAll(".l5-light :is(.l2-h2,.l2-lead,.l3-job,.l3-feat,.l4-profile,.l5-tiles span,.l6-step,.l6-panel,.l2-card,.l2-plan,.l2-os,.l2-qa)").forEach((x, i) => {
        (x as HTMLElement).style.setProperty("--d", `${(i % 4) * 70}ms`);
        x.classList.add("rv"); rv!.observe(x);
      });
    }
    return () => { io.disconnect(); rv?.disconnect(); };
  }, []);

  // the PC app has no use for the marketing page: signed out, it starts at the login page
  useEffect(() => { track("visitor", { page: "landing" }); }, []);
  useEffect(() => {
    if (!loading && !user && "venusDesktop" in window) router.replace("/login");
  }, [user, loading, router]);

  const signin = () => router.push("/login?mode=signin");
  const signup = () => router.push("/login?mode=signup");
  const primary = () => (user ? router.push("/dashboard") : signup());
  const download = () => {
    const url = downloadUrlForOs(detectDesktopOs(navigator.userAgent, navigator.platform));
    if (url.startsWith("http")) { window.location.href = url; return; }
    document.getElementById("download")?.scrollIntoView({ behavior: "smooth" });
  };

  function run(prompt: string) {
    try { sessionStorage.setItem(PROMPT_KEY, prompt); } catch { /* private mode: the prompt is just not carried over */ }
    primary();
  }

  return (
    <main ref={root} className="l2 l3" style={{ "--brand": brand } as React.CSSProperties}>
      <Nav signedIn={!!user} onDownload={download} onSignin={signin} onPrimary={primary} />
      <Hero onRun={run} />
      <div className="l5-light">
      <SeeItWork />
      <VideoProofs />
      <Jobs />
      <Independent />
      <BringAI />
      <TeamsRoutines />
      <Integrations />
      <Duo />
      <GateDemo />
      <Steps3 />
      <Pricing
        current={user && access?.access === "paid" ? access.plan : null}
        cancelled={Boolean(access?.cancelled)}
        onFree={primary}
        onPaid={(id) => (user ? router.push(`/checkout?plan=${id}`) : signup())}
        trialOffer={!user ? "new" : access?.trialEligible ? "eligible" : access ? "none" : undefined}
      />
      <Faq />
      <Download />
      </div>
      <Closing signedIn={!!user} onPrimary={primary} />
      <Footer />
    </main>
  );
}
