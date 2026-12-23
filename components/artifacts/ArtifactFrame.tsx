"use client";
// The sandbox. An artifact runs in an iframe WITHOUT allow-same-origin: it cannot read the app's cookies, storage or
// Firebase session, and a strict CSP (set inside the page) limits what it can load. The only way out is postMessage,
// and only these messages are understood: storage, ai, error, log, open, download, fullscreen, slide, ready.
import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef } from "react";
import { buildSrcDoc, type Artifact, type EnvValues } from "@/lib/artifacts";
import { saveBlob, saveDataUrl, storageCall } from "@/lib/artifacts-client";
import { useKeys } from "@/lib/keys-context";
import { useAuth } from "@/lib/auth-context";
import { getModelPref } from "@/lib/model-pref";
import { friendlyErrorText } from "@/lib/friendly-error";

export type FrameHandle = { post: (m: Record<string, unknown>) => void; reload: () => void };
export type FrameEvents = {
  onError?: (msg: string) => void;
  onLog?: (level: string, msg: string) => void;
  onFullscreen?: () => void;
  onSlide?: (i: number, n: number) => void;
  /** the titles of a deck's slides (for the slide list) */
  onSlides?: (titles: string[]) => void;
  /** a click on a link to another page of a multi-page project */
  onNavigate?: (path: string, root: string) => void;
  onReady?: () => void;
};

const ArtifactFrame = forwardRef<FrameHandle, {
  artifact: Pick<Artifact, "kind" | "content" | "files">;
  /** namespace for window.storage (chat + artifact id) */
  ns: string;
  title?: string;
  /** a non-interactive picture (the card in the chat) */
  inert?: boolean;
  /** an already built page (public pages and previews) */
  doc?: string | null;
  /** code projects with several pages: which html file is shown */
  entry?: string;
  /** Preview > Env: the owner's keys, given to the page as window.ENV */
  env?: EnvValues;
  className?: string;
  events?: FrameEvents;
}>(function ArtifactFrame({ artifact, ns, title, inert, doc, entry, env, className, events }, ref) {
  const el = useRef<HTMLIFrameElement>(null);
  const evRef = useRef(events); evRef.current = events;
  const { apiKeys } = useKeys();
  const { user } = useAuth();
  const keysRef = useRef(apiKeys); keysRef.current = apiKeys;
  const uidRef = useRef(user?.uid); uidRef.current = user?.uid;

  const srcDoc = useMemo(() => (doc !== undefined ? doc : buildSrcDoc(artifact, { entry, env })), [doc, entry, env, artifact.kind, artifact.content, artifact.files]); // eslint-disable-line react-hooks/exhaustive-deps

  const post = useCallback((m: Record<string, unknown>) => { try { el.current?.contentWindow?.postMessage({ __art: 1, ...m }, "*"); } catch { /* the frame is gone */ } }, []);
  useImperativeHandle(ref, () => ({ post, reload: () => { const f = el.current; if (f) { const d = f.srcdoc; f.srcdoc = ""; requestAnimationFrame(() => { if (el.current) el.current.srcdoc = d; }); } } }), [post]);

  useEffect(() => {
    const on = async (e: MessageEvent) => {
      if (e.source !== el.current?.contentWindow) return;
      const d = e.data as Record<string, any> | null;
      if (!d || d.__art !== 1) return;
      const ev = evRef.current;
      switch (d.t) {
        case "storage": {
          try { post({ t: "storage-res", id: d.id, value: storageCall(ns, String(d.op), Array.isArray(d.args) ? d.args : []) }); }
          catch (err) { post({ t: "storage-res", id: d.id, err: friendlyErrorText(err, "failed") }); }
          break;
        }
        case "ai": {
          // window.claude.complete(prompt): answered with the model the owner picked for the chat (their own key, through the app's chat endpoint)
          try {
            const pref = getModelPref();
            const uid = uidRef.current;
            if (!pref || !uid) throw new Error("Pick a model in the chat first.");
            const key = keysRef.current[pref.provider];
            if (!key) throw new Error("No API key for the chosen model yet.");
            const res = await fetch("/api/chat", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ uid, provider: pref.provider, apiKey: key, model: pref.model, messages: [{ role: "user", content: String(d.prompt ?? "").slice(0, 12000) }], systemPrompt: "You are the AI inside a small app. Answer only what is asked, briefly." }) });
            const j = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(j?.error || `AI error (HTTP ${res.status})`);
            post({ t: "ai-res", id: d.id, value: String(j.reply ?? "") });
          } catch (err) { post({ t: "ai-res", id: d.id, err: friendlyErrorText(err, "AI failed") }); }
          break;
        }
        case "error": ev?.onError?.(String(d.msg ?? "Error")); break;
        case "log": ev?.onLog?.(String(d.level ?? "log"), String(d.msg ?? "")); break;
        case "ready": ev?.onReady?.(); break;
        case "fullscreen": ev?.onFullscreen?.(); break;
        case "slide": ev?.onSlide?.(Number(d.i) || 0, Number(d.n) || 0); break;
        case "slides": if (Array.isArray(d.titles)) ev?.onSlides?.(d.titles.map((x: unknown) => String(x)).slice(0, 80)); break;
        case "nav": if (typeof d.path === "string") ev?.onNavigate?.(String(d.path).slice(0, 200), String(d.root ?? "").slice(0, 200)); break;
        case "open": { const u = String(d.url ?? ""); if (/^https:\/\/[^\s]+$/.test(u) && window.confirm(`This artifact wants to open:\n${u}\n\nOpen it in a new tab?`)) window.open(u, "_blank", "noopener,noreferrer"); break; }
        case "download": {
          const name = String(d.name || "download").replace(/[^\w.-]+/g, "-").slice(0, 80);
          if (d.blob instanceof Blob) saveBlob(name, d.blob);
          else if (typeof d.data === "string" && d.data.startsWith("data:")) saveDataUrl(name, d.data);
          break;
        }
      }
    };
    window.addEventListener("message", on);
    return () => window.removeEventListener("message", on);
  }, [ns, post]);

  if (srcDoc === null) return <div className={`flex items-center justify-center text-xs text-faint ${className ?? ""}`}>Nothing to show yet.</div>;
  return (
    <iframe
      ref={el}
      title={title || "Artifact"}
      srcDoc={srcDoc}
      sandbox="allow-scripts allow-forms allow-modals allow-popups allow-pointer-lock"
      referrerPolicy="no-referrer"
      allow="fullscreen; autoplay"
            className={className}
      style={{ display: "block", width: "100%", height: "100%", border: 0, background: "#fff", colorScheme: "normal", pointerEvents: inert ? "none" : undefined }}
    />
  );
});
export default ArtifactFrame;
