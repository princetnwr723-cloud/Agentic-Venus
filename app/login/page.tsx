import type { Metadata } from "next";
import LoginScreen from "@/components/auth/LoginScreen";

// a login page should not show up in Google results
export const metadata: Metadata = {
  title: "Sign in — AgenticVenus",
  robots: { index: false, follow: false },
};

export default function Page() {
  return <LoginScreen />;
}
