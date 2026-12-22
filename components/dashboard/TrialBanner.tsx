"use client";

// In-app $1/$5 trial status banner: days left, the exact charge date and
// amount, and the cancel route. Turns into a clear reminder on day 2
// (charge within 2 days). Renders nothing when no trial is running.
import { useState } from "react";
import { useAccess } from "@/lib/billing-client";
import { planById } from "@/lib/plans";

export default function TrialBanner() {
  const access = useAccess();
  const [opening, setOpening] = useState(false);
  const trial = access?.trial;
  if (!trial?.active) return null;
  const plan = planById(trial.plan);

  async function manage() {
    if (opening) return;
    setOpening(true);
    try {
      const r = await fetch("/api/billing/portal", { method: "POST" });
      const d = await r.json().catch(() => ({}));
      if (r.ok && d.url) window.open(d.url, "_blank", "noopener");
    } catch { /* Settings → Plans has the same button */ }
    setOpening(false);
  }

  return (
    <div
      role="status"
      className={`fixed inset-x-3 bottom-3 z-[60] mx-auto max-w-xl rounded-2xl border px-4 py-3 shadow-panel sm:inset-x-0 ${
        trial.reminder ? "border-gold/70 bg-panel text-ink" : "border-line bg-panel text-ink"
      }`}
    >
      <p className="text-[13px] leading-relaxed">
        {trial.cancelled ? (
          <>
            <strong>{plan.name} trial cancelled.</strong> You keep it until {trial.chargeDate},
            then you return to Free and pay nothing more.
          </>
        ) : (
          <>
            <strong>
              {trial.reminder ? "Reminder: " : ""}{plan.name} trial — {trial.daysLeft}{" "}
              day{trial.daysLeft === 1 ? "" : "s"} left.
            </strong>{" "}
            On {trial.chargeDate} your card is charged ${trial.chargeAmount} automatically,
            then ${trial.chargeAmount}/month. Cancel anytime before {trial.chargeDate} and pay nothing more.
          </>
        )}
      </p>
      {!trial.cancelled && (
        <button
          onClick={manage}
          disabled={opening}
          className="mt-2 rounded-md border border-line px-3 py-1.5 text-xs text-ink hover:bg-panel2 disabled:opacity-60"
        >
          {opening ? "Opening…" : "Manage or cancel trial"}
        </button>
      )}
    </div>
  );
}
