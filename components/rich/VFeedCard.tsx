"use client";

// A short list of findings with a headline, e.g. "3 competitors, 1 real change": each row has a logo (or a coloured letter),
// a name, one line about it and a time / status pill. The row that needs attention (hot) is highlighted.
import { Component, useMemo, type ReactNode } from "react";
import { Sparkles } from "lucide-react";
import BrandLogo from "./BrandLogo";
import { parseBlock } from "./parse-block";
import { normFeed } from "@/lib/rich-feed";
import "./vrun.css";

class Safe extends Component<{ children: ReactNode; fallback: ReactNode }, { bad: boolean }> {
  state = { bad: false };
  static getDerivedStateFromError() { return { bad: true }; }
  render() { return this.state.bad ? this.props.fallback : this.props.children; }
}

export default function VFeedCard({ code, fallback }: { code: string; fallback: ReactNode }) {
  const spec = useMemo(() => { const raw = parseBlock(code); return raw ? normFeed(raw) : null; }, [code]);
  if (!spec) return <>{fallback}</>;
  return (
    <Safe fallback={fallback}>
      <section className="my-1 w-full max-w-[44rem]" aria-label={spec.title || "Findings"}>
        {spec.title && (
          <div className="vrun-row mb-2.5 flex items-center gap-2 px-0.5 text-[14px] font-medium text-muted">
            <Sparkles size={15} className="text-gold" aria-hidden="true" />
            <span>{spec.title}</span>
          </div>
        )}
        <ul className="space-y-2.5">
          {spec.items.map((it, i) => (
            <li
              key={i}
              className={`vrun-row vfeed-card flex items-center gap-3.5 rounded-2xl border px-3.5 py-3 ${it.hot ? "border-gold/50 bg-goldSoft/40" : "border-line bg-panel/70"}`}
              style={{ animationDelay: `${120 + i * 110}ms` }}
            >
              <BrandLogo brand={it.brand} name={it.name} color={it.color} glyph={it.glyph} size={44} />
              <div className="min-w-0 flex-1">
                <div className="truncate text-[16px] font-semibold leading-snug text-ink">{it.name}</div>
                {it.text && <div className="text-[14px] leading-snug text-muted">{it.text}</div>}
              </div>
              {it.tag && (
                <span className={`shrink-0 self-start whitespace-nowrap rounded-full px-3 py-1 text-[12px] font-medium sm:self-center ${it.hot ? "bg-gold/15 text-gold" : "bg-panel2 text-muted"}`}>
                  {it.tag}
                </span>
              )}
            </li>
          ))}
        </ul>
      </section>
    </Safe>
  );
}
