import type { Metadata } from "next";
import Landing2 from "@/components/landing2/Landing2";
import DesktopGate from "@/components/DesktopGate";

// agenticvnus.xyz/free — same landing page (trial cards + video proofs).
// "free" is only the address Prince shares; the offer stays trial-only
// ($1/$1/$5 for 3 days), there is no free plan.
export const metadata: Metadata = {
  title: "AgenticVenus — Start your trial",
  description:
    "AI coworkers that work in the background on their own cloud computer. Start for $1 for 3 days.",
  alternates: { canonical: "https://www.agenticvnus.xyz/free" },
};

export default function FreePage() {
  return (
    <DesktopGate>
      <Landing2 />
    </DesktopGate>
  );
}
