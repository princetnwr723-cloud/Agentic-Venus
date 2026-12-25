import type { Metadata } from "next";

// pricing/page.tsx is a client component, so its search text lives here
export const metadata: Metadata = {
  title: "Pricing — AgenticVenus",
  description:
    "Simple plans for AgenticVenus AI teammates. Compare the four plans, cloud computer hours and limits, and pick the one that fits your work. No sign-in needed to look.",
  alternates: { canonical: "/pricing" },
};

export default function PricingLayout({ children }: { children: React.ReactNode }) {
  return children;
}
