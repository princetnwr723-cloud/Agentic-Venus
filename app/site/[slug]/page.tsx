"use client";
// A published website (https://<name>.agenticvnus.xyz). Anyone with the link sees it; each visit is counted (no cookies).
import { useEffect, useMemo, useState } from "react";
import { useParams } from "next/navigation";
import dynamic from "next/dynamic";
import { buildSrcDoc, type Artifact } from "@/lib/artifacts";
import { friendlyErrorText } from "@/lib/friendly-error";

const Frame = dynamic(() => import("@/components/artifacts/SiteFrame"), { ssr: false });
const Markdown = dynamic(() => import("@/components/Markdown"), { ssr: false });
type Site = Artifact & { slug: string; settings: { title: string; description: string; emoji: string; trackVisits: boolean; supabaseUrl: string; supabaseKey: string } };

export default function PublishedSite() {
  const { slug } = useParams<{ slug: string }>();
  const [s, setS] = useState<Site | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    let live = true;
    const q = String(slug) === "__domain" ? `host=${encodeURIComponent(window.location.host)}` : `slug=${encodeURIComponent(String(slug))}`; // a custom domain asks by its host name
    fetch(`/api/site-public?${q}`, { cache: "no-store" })
      .then(async (r) => { const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d?.error || "Could not load this website."); if (live) setS(d); })
      .catch((e) => live && setErr(friendlyErrorText(e, "Could not load this website.")));
    return () => { live = false; };
  }, [slug]);
  const doc = useMemo(() => (s ? buildSrcDoc(s) : null), [s]);
  useEffect(() => {
    if (!s) return;
    document.title = s.settings.title || s.title;
    const set = (n: string, v: string) => { if (!v) return; let m = document.querySelector(`meta[name="${n}"]`) as HTMLMetaElement | null; if (!m) { m = document.createElement("meta"); m.name = n; document.head.appendChild(m); } m.content = v; };
    set("description", s.settings.description);
    const e = encodeURIComponent(s.settings.emoji || "🌐");
    let l = document.querySelector('link[rel="icon"]') as HTMLLinkElement | null; if (!l) { l = document.createElement("link"); l.rel = "icon"; document.head.appendChild(l); }
    l.href = `data:image/svg+xml,<svg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 100 100%22><text y=%22.9em%22 font-size=%2290%22>${e}</text></svg>`;
    if (s.settings.trackVisits !== false) {
      let vid = ""; try { vid = localStorage.getItem("venus:vid") || ""; if (!vid) { vid = Math.random().toString(36).slice(2) + Date.now().toString(36); localStorage.setItem("venus:vid", vid); } } catch { vid = "anon"; }
      void fetch("/api/site-track", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ slug: s.slug, vid, ref: document.referrer, path: "home" }), keepalive: true }).catch(() => undefined);
    }
  }, [s]);

  if (err) return <main className="flex min-h-screen items-center justify-center bg-bg px-6 text-center text-sm text-muted">{err}</main>;
  if (!s) return <main className="flex min-h-screen items-center justify-center bg-bg text-sm text-faint">Loading…</main>;
  if (s.kind === "markdown") return <main className="min-h-screen bg-bg"><div className="mx-auto max-w-3xl px-5 py-10 text-[15px] leading-relaxed text-ink"><Markdown text={s.content} /></div></main>;
  return (
    <main className="fixed inset-0 bg-black">
      <Frame doc={doc} title={s.title} backend={{ slug: s.slug, supabaseUrl: s.settings.supabaseUrl, supabaseKey: s.settings.supabaseKey }} />
      <a href={`https://${process.env.NEXT_PUBLIC_SITES_DOMAIN || "agenticvnus.xyz"}`} className="fixed bottom-3 right-3 rounded-full bg-black/60 px-3 py-1 text-[11px] text-white/80 backdrop-blur hover:text-white">Made with AgenticVenus</a>
    </main>
  );
}
