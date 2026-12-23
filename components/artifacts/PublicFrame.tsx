"use client";
// The sandbox for a published page. Visitors are not signed in, so there are no keys and no AI bridge: only the page itself.
import { useEffect, useRef } from "react";
import { saveBlob, saveDataUrl, storageCall } from "@/lib/artifacts-client";
import { friendlyErrorText } from "@/lib/friendly-error";

export default function PublicFrame({ doc, title }: { doc: string | null; title: string }) {
  const el = useRef<HTMLIFrameElement>(null);
  useEffect(() => {
    const ns = `pub:${location.pathname}`;
    const post = (m: Record<string, unknown>) => { try { el.current?.contentWindow?.postMessage({ __art: 1, ...m }, "*"); } catch { /* gone */ } };
    const on = (e: MessageEvent) => {
      if (e.source !== el.current?.contentWindow) return;
      const d = e.data as Record<string, any> | null;
      if (!d || d.__art !== 1) return;
      if (d.t === "storage") { try { post({ t: "storage-res", id: d.id, value: storageCall(ns, String(d.op), Array.isArray(d.args) ? d.args : []) }); } catch (err) { post({ t: "storage-res", id: d.id, err: friendlyErrorText(err, "failed") }); } }
      else if (d.t === "ai") post({ t: "ai-res", id: d.id, err: "AI is not available on a published page." });
      else if (d.t === "download") {
        const name = String(d.name || "download").replace(/[^\w.-]+/g, "-").slice(0, 80);
        if (d.blob instanceof Blob) saveBlob(name, d.blob);
        else if (typeof d.data === "string" && d.data.startsWith("data:")) saveDataUrl(name, d.data);
      }
      else if (d.t === "open") { const u = String(d.url ?? ""); if (/^https:\/\/[^\s]+$/.test(u) && window.confirm(`Open ${u} in a new tab?`)) window.open(u, "_blank", "noopener,noreferrer"); }
      else if (d.t === "fullscreen") void el.current?.requestFullscreen?.().catch(() => undefined);
    };
    window.addEventListener("message", on);
    return () => window.removeEventListener("message", on);
  }, []);
  if (!doc) return <div className="flex h-full items-center justify-center text-sm text-white/60">Nothing to show.</div>;
  return <iframe ref={el} title={title} srcDoc={doc} sandbox="allow-scripts allow-forms allow-modals allow-popups allow-pointer-lock" referrerPolicy="no-referrer" allow="fullscreen; autoplay" style={{ border: 0, width: "100%", height: "100%", background: "#fff" }} />;
}
