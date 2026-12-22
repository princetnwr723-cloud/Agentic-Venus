"use client";

// One gentle, dismissible nudge to turn notifications on — shown only after
// the person has settled into the dashboard (60s), never on first open, and
// never again once dismissed or decided. Permission is requested only from
// the button tap. On iPhone/iPad in a browser tab there is no push to turn
// on, so the card explains Add to Home Screen instead of asking pointlessly.
import { useEffect, useState } from "react";
import { BellRing, X } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import {
  enableWebPush, needsHomeScreenForPush, webPushSupported,
} from "@/lib/web-notifications";
import { toast } from "@/lib/toast";

const DISMISSED_KEY = "av:notify-prompt-dismissed";
const SETTLE_MS = 60_000;

export default function NotificationPrompt() {
  const { user } = useAuth();
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const homeScreenHint = needsHomeScreenForPush();

  useEffect(() => {
    if (!user) return;
    try { if (localStorage.getItem(DISMISSED_KEY) === "1") return; } catch { /* private mode */ }
    if (!homeScreenHint) {
      // Only nudge when a tap can actually turn push on: supported, undecided.
      if (!webPushSupported() || Notification.permission !== "default") return;
    }
    const id = window.setTimeout(() => {
      // Re-check at show time: they may have decided in Settings meanwhile.
      if (!homeScreenHint && (!webPushSupported() || Notification.permission !== "default")) return;
      setShow(true);
    }, SETTLE_MS);
    return () => window.clearTimeout(id);
  }, [user, homeScreenHint]);

  if (!show || !user) return null;

  const dismiss = () => {
    try { localStorage.setItem(DISMISSED_KEY, "1"); } catch { /* private mode */ }
    setShow(false);
  };

  const turnOn = async () => {
    setBusy(true);
    const ok = await enableWebPush(user, { requestPermission: true });
    setBusy(false);
    dismiss();
    toast(ok
      ? "Notifications are on. Your coworkers can reach you here."
      : "Notifications stayed off. You can turn them on anytime in Settings → Notifications.");
  };

  return (
    <div
      role="status"
      className="fixed inset-x-3 bottom-24 z-[60] sm:bottom-3 mx-auto max-w-xl rounded-2xl border border-line bg-panel px-4 py-3 text-ink shadow-panel sm:inset-x-0"
      style={{ marginBottom: "env(safe-area-inset-bottom)" }}
    >
      <div className="flex items-start gap-3">
        <BellRing size={18} className="mt-0.5 shrink-0 text-accent" />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium">Know when a coworker writes back</p>
          <p className="mt-0.5 text-[13px] leading-relaxed text-muted">
            {homeScreenHint
              ? "On iPhone and iPad, notifications work from the installed app: tap Share, then “Add to Home Screen” (iOS 16.4 or newer), open AgenticVenus from there and turn notifications on in Settings."
              : "Turn on notifications and a reply, a finished task or something needing your OK will reach you even when AgenticVenus is closed."}
          </p>
          {!homeScreenHint && (
            <button
              type="button"
              onClick={turnOn}
              disabled={busy}
              className="press mt-2.5 rounded-xl bg-accent px-4 py-2 text-sm font-medium text-white shadow-[0_4px_14px_rgba(91,76,245,0.3)] disabled:opacity-60"
            >
              {busy ? "Turning on…" : "Turn on notifications"}
            </button>
          )}
        </div>
        <button
          type="button"
          onClick={dismiss}
          aria-label="Dismiss notification prompt"
          className="press shrink-0 rounded-full p-1.5 text-muted hover:text-ink"
        >
          <X size={16} />
        </button>
      </div>
    </div>
  );
}
