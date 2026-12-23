import ProactiveCards from "@/components/dashboard/ProactiveCards";
import Onboarding from "@/components/onboarding/Onboarding";
import TrialBanner from "@/components/dashboard/TrialBanner";
import TrialGate from "@/components/dashboard/TrialGate";

// The phone app home shows the same Yes / No cards as the dashboard, so a connected tool
// starts offering work wherever the owner opens the app first.
export default function MobileLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      {children}
      <ProactiveCards />
      <Onboarding />
      <TrialBanner />
      <TrialGate />
    </>
  );
}
