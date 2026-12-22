"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import Logo from "@/components/Logo";
import AuthModal from "@/components/AuthModal";
import PricingSection from "@/components/plans/PricingSection";
import LanguageSwitcher from "@/components/LanguageSwitcher";
import { useAuth } from "@/lib/auth-context";
import { useAccess } from "@/lib/billing-client";

/** Public pricing page (no sign-in needed): the same four plans as the landing page. */
export default function PricingPage() {
  const { user } = useAuth();
  const access = useAccess();
  const router = useRouter();
  const [authOpen, setAuthOpen] = useState(false);

  const go = () => { if (user) router.push("/dashboard"); else setAuthOpen(true); };

  return (
    <main className="min-h-screen bg-bg">
      <header className="border-b border-line">
        <div className="mx-auto flex max-w-[1760px] items-center justify-between px-6 py-4">
          <Logo />
          <div className="flex items-center gap-2">
            <LanguageSwitcher />
            <Link href="/" className="rounded-full px-4 py-2 text-sm text-muted hover:text-ink">Home</Link>
            <button onClick={go} className="rounded-full bg-white px-5 py-2.5 text-sm font-medium text-bg hover:opacity-90">{user ? "Dashboard" : "Get your team"}</button>
          </div>
        </div>
      </header>
      <PricingSection
        current={user ? (access?.access === "paid" ? access.plan : access ? "free" : null) : null}
        cancelled={Boolean(access?.cancelled)}
        loading={Boolean(user) && !access}
        onFree={go}
        onPaid={(id) => (user ? router.push(`/checkout?plan=${id}`) : setAuthOpen(true))}
        trialOffer={!user ? "new" : access?.trialEligible ? "eligible" : access ? "none" : undefined}
      />
      <AuthModal open={authOpen} initialTab="signup" onClose={() => setAuthOpen(false)} />
    </main>
  );
}
