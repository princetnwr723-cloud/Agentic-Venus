"use client";

// The shopping card of the chat: real products with a photo, the price, the store and the agent's own opinion, one top pick,
// a preview of each product, "Explore more" (all products + search) and a one-click "Order now".
// The model never writes this block: the shop.show tool does (lib/tools/shop.ts), and every picture is a signed address of our own server.
import { Component, useEffect, useMemo, useState, type ReactNode } from "react";
import { Check, ChevronRight, ExternalLink, ImageOff, Loader2, Search, ShoppingBag, Sparkles, Star, X } from "lucide-react";
import GlassSheet from "@/components/ui/GlassSheet";
import { parseBlock } from "./parse-block";
import { chooseMessage, normShop, orderMessage, type ShopItem } from "@/lib/shop";
import { money, savingsPct } from "@/lib/pay-product";
import { getActiveChat } from "@/lib/avatar-activity";
import "./vrun.css";
import "./vshop.css";

class Safe extends Component<{ children: ReactNode; fallback: ReactNode }, { bad: boolean }> {
  state = { bad: false };
  static getDerivedStateFromError() { return { bad: true }; }
  render() { return this.state.bad ? this.props.fallback : this.props.children; }
}

/** Sends a message into the open chat, as if the owner had typed it. */
const sendToChat = (text: string) => window.dispatchEvent(new CustomEvent("venus:send-chat", { detail: { chatId: getActiveChat() ?? undefined, text } }));

const priceOf = (it: ShopItem) => (it.price !== null ? money(it.price, it.currency) : "See store");

function Photo({ src, alt, className = "" }: { src: string; alt: string; className?: string }) {
  const [bad, setBad] = useState(false);
  useEffect(() => setBad(false), [src]);
  if (!src || bad) {
    return <div className={`flex items-center justify-center bg-white/5 text-faint ${className}`} aria-label={alt}><ImageOff size={22} /></div>;
  }
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt={alt} loading="lazy" referrerPolicy="no-referrer" onError={() => setBad(true)} className={`bg-white object-contain ${className}`} />;
}

function Rating({ it }: { it: ShopItem }) {
  if (it.rating === null) return null;
  return (
    <span className="inline-flex items-center gap-1 text-[12px] text-muted">
      <Star size={12} className="fill-gold text-gold" aria-hidden="true" />
      {it.rating}
      {it.reviews ? <span className="text-faint">({it.reviews.toLocaleString()})</span> : null}
    </span>
  );
}

type OrderState = Record<string, "sent" | undefined>;

function OrderButton({ it, state, onOrder, small = false }: { it: ShopItem; state: OrderState; onOrder: (it: ShopItem) => void; small?: boolean }) {
  const sent = state[it.id] === "sent";
  return (
    <button
      type="button"
      disabled={sent}
      onClick={() => onOrder(it)}
      aria-label={sent ? `Order for ${it.name} sent to your agent` : `Order ${it.name} now`}
      className={`vshop-order flex w-full items-center justify-center gap-1.5 rounded-full font-semibold text-white transition-colors disabled:cursor-default ${small ? "px-3 py-2 text-[13px]" : "px-4 py-2.5 text-[14px]"} ${sent ? "bg-avatar-teal/25 text-avatar-teal" : "bg-accent hover:opacity-90"}`}
    >
      {sent ? <><Check size={15} strokeWidth={2.6} /> Sent to your agent</> : <><ShoppingBag size={15} /> Order now</>}
    </button>
  );
}

function ProductCard({ it, i, state, onOrder, onPreview, compact = false }: { it: ShopItem; i: number; state: OrderState; onOrder: (it: ShopItem) => void; onPreview: (it: ShopItem) => void; compact?: boolean }) {
  const pct = savingsPct(it);
  return (
    <article
      className={`vshop-card vrun-row flex min-w-0 flex-col rounded-2xl border p-2.5 ${it.pick ? "border-gold/60 bg-goldSoft/30" : "border-line bg-panel/70"}`}
      style={{ animationDelay: `${80 + i * 90}ms` }}
      aria-label={it.name}
    >
      <button type="button" onClick={() => onPreview(it)} aria-label={`Preview ${it.name}`} className="vshop-photo group relative block overflow-hidden rounded-xl">
        <Photo src={it.image} alt={it.name} className="aspect-square w-full transition-transform duration-300 group-hover:scale-[1.04]" />
        {(it.pick || it.badge) && (
          <span className={`absolute left-2 top-2 inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold shadow ${it.pick ? "bg-gold text-black" : "bg-black/70 text-white"}`}>
            {it.pick && <Sparkles size={11} aria-hidden="true" />}
            {it.pick ? it.badge || "Top pick" : it.badge}
          </span>
        )}
      </button>
      <h3 className="mt-2 line-clamp-2 text-[14px] font-medium leading-snug text-ink">{it.name}</h3>
      <p className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <span className="text-[17px] font-semibold text-ink">{priceOf(it)}</span>
        {it.was ? <span className="text-[12px] text-faint line-through">{money(it.was, it.currency)}</span> : null}
        {pct > 0 && <span className="rounded-full bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-300">{pct}% off</span>}
      </p>
      <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[12px] text-faint">
        <span className="truncate">{it.store}</span>
        <Rating it={it} />
      </p>
      {it.take && (
        <p className="mt-2 flex gap-1.5 rounded-xl bg-panel2/80 px-2.5 py-2 text-[12.5px] leading-snug text-muted">
          <Sparkles size={13} className="mt-0.5 shrink-0 text-gold" aria-hidden="true" />
          <span>{it.take}</span>
        </p>
      )}
      <div className="mt-auto flex items-center gap-2 pt-2.5">
        <OrderButton it={it} state={state} onOrder={onOrder} small={compact} />
        {it.url && (
          <a href={it.url} target="_blank" rel="noopener noreferrer" aria-label={`Open ${it.name} on ${it.store}`} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-line text-muted hover:text-ink">
            <ExternalLink size={15} />
          </a>
        )}
      </div>
    </article>
  );
}

function Preview({ it, state, onOrder, onClose }: { it: ShopItem; state: OrderState; onOrder: (it: ShopItem) => void; onClose: () => void }) {
  const pics = [it.image, ...it.gallery].filter(Boolean);
  const [at, setAt] = useState(0);
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [onClose]);
  const pct = savingsPct(it);
  return (
    <div role="dialog" aria-modal="true" aria-label={`Preview of ${it.name}`} className="fixed inset-0 z-[90] flex items-end justify-center bg-black/80 p-0 sm:items-center sm:p-4" onClick={onClose}>
      <div className="vshop-preview max-h-[92dvh] w-full max-w-md overflow-y-auto rounded-t-3xl border border-line bg-panel p-4 sm:rounded-3xl" onClick={(e) => e.stopPropagation()}>
        <div className="mb-2 flex items-center justify-between">
          <span className="text-[12px] font-semibold uppercase tracking-[0.12em] text-faint">{it.store}</span>
          <button type="button" onClick={onClose} aria-label="Close preview" className="rounded-full bg-panel2 p-1.5 text-muted hover:text-ink"><X size={16} /></button>
        </div>
        <Photo src={pics[at] ?? ""} alt={it.name} className="aspect-square w-full rounded-2xl" />
        {pics.length > 1 && (
          <div className="mt-2 flex gap-2">
            {pics.map((p, k) => (
              <button key={k} type="button" onClick={() => setAt(k)} aria-label={`Picture ${k + 1}`} className={`h-14 w-14 overflow-hidden rounded-lg border-2 ${k === at ? "border-gold" : "border-transparent"}`}>
                <Photo src={p} alt="" className="h-full w-full" />
              </button>
            ))}
          </div>
        )}
        <h3 className="mt-3 text-[16px] font-semibold leading-snug text-ink">{it.name}</h3>
        <p className="mt-1 flex flex-wrap items-baseline gap-x-2">
          <span className="text-[22px] font-semibold text-ink">{priceOf(it)}</span>
          {it.was ? <span className="text-[13px] text-faint line-through">{money(it.was, it.currency)}</span> : null}
          {pct > 0 && <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-semibold text-emerald-300">{pct}% off</span>}
          <Rating it={it} />
        </p>
        {it.take && (
          <p className="mt-3 flex gap-2 rounded-xl bg-goldSoft/40 px-3 py-2.5 text-[14px] leading-snug text-ink">
            <Sparkles size={15} className="mt-0.5 shrink-0 text-gold" aria-hidden="true" />
            <span>{it.take}</span>
          </p>
        )}
        <div className="mt-4 space-y-2">
          <OrderButton it={it} state={state} onOrder={(x) => { onOrder(x); }} />
          <button type="button" onClick={() => { sendToChat(chooseMessage(it)); onClose(); }} className="w-full rounded-full border border-line px-4 py-2.5 text-[14px] font-medium text-ink hover:bg-panel2">
            Choose this, but check it first
          </button>
          {it.url && (
            <a href={it.url} target="_blank" rel="noopener noreferrer" className="flex w-full items-center justify-center gap-1.5 rounded-full px-4 py-2 text-[13px] text-muted hover:text-ink">
              Open on {it.store} <ExternalLink size={13} />
            </a>
          )}
        </div>
        <p className="mt-2 text-center text-[11px] text-faint">You approve the payment in the next step. Nothing is bought before that.</p>
      </div>
    </div>
  );
}

const SHOWN = 4;

function ShopView({ code }: { code: string }) {
  const spec = useMemo(() => { const raw = parseBlock(code); return raw ? normShop(raw) : null; }, [code]);
  const [state, setState] = useState<OrderState>({});
  const [preview, setPreview] = useState<ShopItem | null>(null);
  const [more, setMore] = useState(false);
  const [q, setQ] = useState("");
  if (!spec) return null;

  const order = (it: ShopItem) => {
    if (state[it.id] === "sent") return;
    setState((s) => ({ ...s, [it.id]: "sent" }));
    setPreview(null);
    setMore(false);
    sendToChat(orderMessage(it));
  };
  const shown = spec.items.slice(0, SHOWN);
  const rest = spec.items.length - shown.length;
  const needle = q.trim().toLowerCase();
  const all = needle ? spec.items.filter((x) => (x.name + " " + x.store).toLowerCase().includes(needle)) : spec.items;

  return (
    <section className="my-1 w-full max-w-[36rem]" aria-label={spec.title || "Products"}>
      <div className="vrun-row mb-2 flex items-center gap-2 px-0.5 text-[14px] font-medium text-muted">
        <ShoppingBag size={15} className="text-gold" aria-hidden="true" />
        <span className="min-w-0 truncate">{spec.title || "Products for you"}</span>
      </div>
      {spec.verdict && (
        <p className="vrun-row mb-2.5 flex gap-2 rounded-2xl border border-gold/40 bg-goldSoft/30 px-3.5 py-2.5 text-[14px] leading-snug text-ink">
          <Sparkles size={15} className="mt-0.5 shrink-0 text-gold" aria-hidden="true" />
          <span>{spec.verdict}</span>
        </p>
      )}
      <div className="grid grid-cols-1 gap-3 min-[430px]:grid-cols-2">
        {shown.map((it, i) => <ProductCard key={it.id + i} it={it} i={i} state={state} onOrder={order} onPreview={setPreview} />)}
      </div>
      {rest > 0 && (
        <button type="button" onClick={() => setMore(true)} className="vrun-row mt-3 inline-flex items-center gap-1 rounded-xl border border-line bg-panel px-4 py-2 text-[14px] text-ink hover:bg-panel2">
          Explore more <span className="text-faint">· {rest} more</span> <ChevronRight size={15} className="text-faint" />
        </button>
      )}
      <p className="mt-2 px-0.5 text-[11px] text-faint">Prices come from the store pages at the time of the search and can change. Tap a photo to preview.</p>

      <GlassSheet open={more} onClose={() => setMore(false)} title="Shop">
        <label className="mb-3 flex items-center gap-2 rounded-xl border border-line bg-panel2/60 px-3 py-2.5 text-muted">
          <Search size={16} aria-hidden="true" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search these products" aria-label="Search these products" className="min-w-0 flex-1 bg-transparent text-[14px] text-ink outline-none placeholder:text-faint" />
        </label>
        {all.length ? (
          <div className="grid grid-cols-2 gap-3">
            {all.map((it, i) => <ProductCard key={it.id + i} it={it} i={i} state={state} onOrder={order} onPreview={(x) => { setMore(false); setPreview(x); }} compact />)}
          </div>
        ) : (
          <p className="py-8 text-center text-[13px] text-faint">No product matches “{q}”.</p>
        )}
      </GlassSheet>

      {preview && <Preview it={preview} state={state} onOrder={order} onClose={() => setPreview(null)} />}
    </section>
  );
}

export function VShopSkeleton() {
  return (
    <div className="my-1 w-full max-w-[36rem]" role="status" aria-live="polite" aria-label="Finding products">
      <div className="mb-2 flex items-center gap-2 px-0.5 text-[14px] font-medium text-muted">
        <Loader2 size={15} className="animate-spin text-gold" aria-hidden="true" /> Laying out the products…
      </div>
      <div className="grid grid-cols-2 gap-3">
        {[0, 1].map((k) => (
          <div key={k} className="rounded-2xl border border-line bg-panel/70 p-2.5">
            <div className="vrun-skel aspect-square w-full rounded-xl" />
            <div className="vrun-skel mt-2 h-3.5 w-4/5 rounded" />
            <div className="vrun-skel mt-2 h-4 w-1/3 rounded" />
          </div>
        ))}
      </div>
    </div>
  );
}

export default function VShopCard({ code, fallback }: { code: string; fallback: ReactNode }) {
  const ok = useMemo(() => { const raw = parseBlock(code); return Boolean(raw && normShop(raw)); }, [code]);
  if (!ok) return <>{fallback}</>;
  return (
    <Safe fallback={fallback}>
      <ShopView code={code} />
    </Safe>
  );
}
