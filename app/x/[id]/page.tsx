"use client";
// A published artifact, for anyone with the link. It runs in the same sandboxed iframe as in the chat (no same-origin access to this app).
import { useEffect, useMemo, useState } from "react";
import { useParams } from "next/navigation";
import dynamic from "next/dynamic";
import { buildSrcDoc } from "@/lib/artifacts";
import type { Artifact } from "@/lib/artifacts";
import { friendlyErrorText } from "@/lib/friendly-error";

const Frame = dynamic(() => import("@/components/artifacts/PublicFrame"), { ssr: false });
const Markdown = dynamic(() => import("@/components/Markdown"), { ssr: false });

export default function PublishedArtifact() {
  const { id } = useParams<{ id: string }>();
  const [a, setA] = useState<(Artifact & { updatedAt: number }) | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    let live = true;
    fetch(`/api/artifacts-public?id=${encodeURIComponent(String(id))}`, { cache: "no-store" })
      .then(async (r) => { const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d?.error || "Could not load this page."); if (live) setA(d); })
      .catch((e) => live && setErr(friendlyErrorText(e, "Could not load this page.")));
    return () => { live = false; };
  }, [id]);
  const doc = useMemo(() => (a ? buildSrcDoc(a) : null), [a]);
  useEffect(() => { if (a?.title) document.title = a.title; }, [a]);

  if (err) return <main className="flex min-h-screen items-center justify-center bg-bg px-6 text-center text-sm text-muted">{err}</main>;
  if (!a) return <main className="flex min-h-screen items-center justify-center bg-bg text-sm text-faint">Loading…</main>;
  if (a.kind === "markdown") return <main className="min-h-screen bg-bg"><div className="mx-auto max-w-3xl px-5 py-10 text-[15px] leading-relaxed text-ink"><Markdown text={a.content} /></div></main>;
  return (
    <main className="fixed inset-0 bg-black">
      <Frame doc={doc} title={a.title} />
      <a href="/" className="fixed bottom-3 right-3 rounded-full bg-black/60 px-3 py-1 text-[11px] text-white/80 backdrop-blur hover:text-white">Made with AgenticVenus</a>
    </main>
  );
}
