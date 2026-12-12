"use client";

// The tools the agent used, one line each: ✓ [logo] Firecrawl → 3 pricing pages crawled.
// The model (or our own code, from the tool calls that really ran) writes a ```vrun block with JSON; everything is drawn here.
import { Component, useMemo, type ReactNode } from "react";
import { Check, X } from "lucide-react";
import BrandLogo from "./BrandLogo";
import { parseBlock } from "./parse-block";
import { normRun } from "@/lib/rich-feed";
import "./vrun.css";

class Safe extends Component<{ children: ReactNode; fallback: ReactNode }, { bad: boolean }> {
  state = { bad: false };
  static getDerivedStateFromError() { return { bad: true }; }
  render() { return this.state.bad ? this.props.fallback : this.props.children; }
}

export default function VRunCard({ code, fallback }: { code: string; fallback: ReactNode }) {
  const spec = useMemo(() => { const raw = parseBlock(code); return raw ? normRun(raw) : null; }, [code]);
  if (!spec) return <>{fallback}</>;
  return (
    <Safe fallback={fallback}>
      <div role="list" aria-label="Tools used" className="my-1 inline-flex max-w-full flex-col gap-2.5 rounded-2xl border border-line bg-panel2/70 px-3.5 py-3 shadow-panel">
        {spec.steps.map((s, i) => (
          <div key={i} role="listitem" className="vrun-row flex min-w-0 items-center gap-2.5 text-[14px] leading-tight" style={{ animationDelay: `${i * 110}ms` }}>
            <span
              className={`vrun-tick flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full ${s.ok ? "text-avatar-teal" : "bg-avatar-coral/20 text-avatar-coral"}`}
              style={{ animationDelay: `${i * 110 + 120}ms` }}
              aria-label={s.ok ? "Done" : "Did not finish"}
            >
              {s.ok ? <Check size={16} strokeWidth={2.6} /> : <X size={12} strokeWidth={3} />}
            </span>
            <BrandLogo brand={s.brand} name={s.label} color={s.color} icon={s.icon} size={22} round />
            <span className="shrink-0 font-semibold text-ink">{s.label}</span>
            {s.result && (
              <>
                <span className="shrink-0 text-faint" aria-hidden="true">→</span>
                <span className={`min-w-0 truncate ${s.ok ? "text-muted" : "text-avatar-coral"}`}>{s.result}</span>
              </>
            )}
          </div>
        ))}
      </div>
    </Safe>
  );
}
