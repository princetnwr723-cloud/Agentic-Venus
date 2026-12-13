"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

/** Every "sign in" button that used to open a popup now goes to the one login page. */
export default function AuthModal({ open, initialTab = "signup", onClose }: { open: boolean; initialTab?: "signin" | "signup"; onClose: () => void }) {
  const router = useRouter();
  useEffect(() => {
    if (!open) return;
    onClose();
    router.push(`/login?mode=${initialTab}`);
  }, [open, initialTab, onClose, router]);
  return null;
}
