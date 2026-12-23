"use client";

// The "Open & pay" card: what the agent chose, the real price, what the link
// already carries, and the exact taps left. One button opens it in the owner's
// own browser. Built only by handoff.link (lib/handoff-core verifies the link).
import { Check, ExternalLink, Hand, Plane, BedDouble, ShoppingBag, TrainFront, UtensilsCrossed, Ticket, Link2 } from "lucide-react";
import { normHandoff, type HandoffKind } from "@/lib/handoff-core";

const ICONS: Record<HandoffKind, typeof Plane> = {
  flight: Plane, hotel: BedDouble, shopping: ShoppingBag, train: TrainFront,
  food: UtensilsCrossed, tickets: Ticket, generic: Link2,
};

/** A damaged card payload must still leave a tappable link, never silence. */
function plainLinkFallback(code: string, fallback: React.ReactNode) {
  const m = /https:\/\/[^\s"'<>\]]+/.exec(String(code ?? ""));
  const url = m?.[0]?.replace(/[.,;]+$/, "");
  if (!url) return <>{fallback}</>;
  let host = url;
  try { host = new URL(url).hostname.replace(/^www\./, ""); } catch { /* keep the url */ }
  return (
    <a href={url} target="_blank" rel="noreferrer" className="flex w-full min-w-0 max-w-[520px] items-center justify-center gap-2 rounded-full bg-accent px-4 py-3 text-[15px] font-semibold text-white transition-opacity hover:opacity-90">
      Open &amp; pay on {host} <ExternalLink size={15} aria-hidden="true" />
    </a>
  );
}

export default function VHandoffCard({ code, fallback }: { code: string; fallback: React.ReactNode }) {
  let raw: unknown = null;
  try { raw = JSON.parse(code); } catch { return plainLinkFallback(code, fallback); }
  const h = normHandoff(raw);
  if (!h) return plainLinkFallback(code, fallback);
  const Icon = ICONS[h.kind];
  return (
    <div className="w-full min-w-0 max-w-[520px] rounded-3xl border border-gold/50 bg-panel p-4 shadow-panel" role="group" aria-label={`Ready for you: ${h.title}`}>
      <div className="flex items-start gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-goldSoft text-gold" aria-hidden="true">
          <Icon size={19} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-gold">Ready for you</p>
          <p className="break-words text-[15px] font-semibold leading-snug text-ink">{h.title}</p>
          {h.detail && <p className="mt-0.5 break-words text-[13px] leading-relaxed text-muted">{h.detail}</p>}
        </div>
        {h.price && <p className="shrink-0 text-[17px] font-bold tabular-nums text-ink">{h.price}</p>}
      </div>

      {h.carried.length > 0 && (
        <div className="mt-3 rounded-2xl bg-panel2 px-3 py-2.5">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">Already selected in the link</p>
          <ul className="mt-1.5 space-y-1">
            {h.carried.map((c, i) => (
              <li key={i} className="flex items-start gap-1.5 text-[13px] text-ink">
                <Check size={14} className="mt-0.5 shrink-0 text-avatar-teal" aria-hidden="true" />
                <span className="min-w-0 break-words">{c}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="mt-3 flex items-start gap-1.5 text-[13px] leading-relaxed text-muted">
        <Hand size={14} className="mt-0.5 shrink-0 text-gold" aria-hidden="true" />
        <p className="min-w-0 break-words">
          <span className="font-medium text-ink">You only need to:</span> {h.tap.join(" → ")}
        </p>
      </div>

      <a
        href={h.url}
        target="_blank"
        rel="noreferrer"
        className="mt-3.5 flex w-full items-center justify-center gap-2 rounded-full bg-accent px-4 py-3 text-[15px] font-semibold text-white transition-opacity hover:opacity-90"
      >
        Open &amp; pay <ExternalLink size={16} aria-hidden="true" />
      </a>
      <p className="mt-2 text-center text-[11px] leading-relaxed text-faint">
        Opens {h.site} in your own browser. The agent never pays for you.
      </p>
    </div>
  );
}
