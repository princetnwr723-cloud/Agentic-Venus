"use client";

// One click runs a project Venus Code built: a plain web page opens at once; an app that needs a server (Next, Vite, Flask ...) is started
// on the project's computer and shown live. Used by the Apps panel.
import { useCallback, useEffect, useRef, useState } from "react";
import { doc, getDoc } from "firebase/firestore";
import { ExternalLink, LoaderCircle, Play, RefreshCw } from "lucide-react";
import { db } from "@/lib/firebase";
import { useAuth } from "@/lib/auth-context";
import { useKeys } from "@/lib/keys-context";
import { touch } from "@/lib/computers";
import { chatOfProject, type CodeProject } from "@/lib/code-store";

type State =
  | { s: "idle" | "loading" }
  | { s: "html"; html: string }
  | { s: "live"; url: string }
  | { s: "starting"; log: string }
  | { s: "error"; msg: string };

export default function CodeAppRunner({ project }: { project: CodeProject }) {
  const { user } = useAuth();
  const { e2bKey } = useKeys();
  const [st, setSt] = useState<State>({ s: "idle" });
  const run = useRef(0);
  const chatId = project.chatId || chatOfProject(project.id);

  const call = useCallback(async (sandboxId: string, action: string) => {
    if (!user || !e2bKey) throw new Error("Add your computer key first.");
    const res = await fetch("/api/code/preview", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + (await user.getIdToken()) },
      body: JSON.stringify({ action, uid: user.uid, e2bKey, sandboxId, ws: project.id }),
    });
    const text = await res.text();
    let d: any; try { d = JSON.parse(text); } catch { d = { error: `Server returned ${res.status}` }; }
    if (!res.ok) throw new Error(d?.error || "Could not run the project.");
    touch(sandboxId, e2bKey);
    return d;
  }, [user, e2bKey, project.id]);

  const start = useCallback(async () => {
    const me = ++run.current;
    const live = () => me === run.current;
    if (!user) return;
    if (!e2bKey) { setSt({ s: "error", msg: "Add your computer key (E2B) in Settings first, then tap Run." }); return; }
    setSt({ s: "loading" });
    try {
      const snap = await getDoc(doc(db, "users", user.uid, "chats", chatId));
      const c = (snap.data() ?? {}) as { computers?: Record<string, string>; pcSandboxId?: string | null };
      const sandboxId = c.computers?.code ?? c.pcSandboxId ?? "";
      if (!sandboxId) { setSt({ s: "error", msg: "This project's computer is not available any more. Open it on the Code page." }); return; }
      const d = await call(sandboxId, "html");
      if (!live()) return;
      if (d?.html) { setSt({ s: "html", html: String(d.html) }); return; }
      if (!d?.hasPackage) { setSt({ s: "error", msg: "There is no web page in this project yet." }); return; }
      // an app that needs a server: start it and wait until it answers
      setSt({ s: "starting", log: "Starting the app… the first start can take a minute." });
      const cur = await call(sandboxId, "serve_status").catch(() => null);
      if (!live()) return;
      if (cur?.ready && cur.url) { setSt({ s: "live", url: cur.url }); return; }
      await call(sandboxId, "serve");
      for (let n = 0; n < 80; n++) {
        await new Promise((r) => setTimeout(r, 3000));
        if (!live()) return;
        const r = await call(sandboxId, "serve_status");
        if (r.ready && r.url) { setSt({ s: "live", url: r.url }); return; }
        if (r.exited) { setSt({ s: "error", msg: "The app stopped while starting. " + String(r.log ?? "").slice(-300) }); return; }
        setSt({ s: "starting", log: String(r.log ?? "").slice(-300) || "Starting the app…" });
      }
      setSt({ s: "error", msg: "The app took too long to start. Try again or open it on the Code page." });
    } catch (e) { if (live()) setSt({ s: "error", msg: e instanceof Error ? e.message : "Could not run the project." }); }
  }, [user, e2bKey, chatId, call]);

  // one click: opening the project runs it
  useEffect(() => { void start(); return () => { run.current++; }; /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [project.id, user?.uid, e2bKey]);

  const frame = "h-[68dvh] w-full rounded-2xl border border-line bg-white";
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => void start()} className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-line bg-panel2 px-3.5 text-[13px] font-medium text-ink hover:bg-panel active:opacity-70"><RefreshCw size={14} />Run again</button>
        {st.s === "live" && <a href={st.url} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-line bg-panel2 px-3.5 text-[13px] font-medium text-ink hover:bg-panel"><ExternalLink size={14} />Open in new tab</a>}
        <a href={`/code?chat=${encodeURIComponent(chatId)}&project=${encodeURIComponent(project.id)}`} className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-line bg-panel2 px-3.5 text-[13px] font-medium text-ink hover:bg-panel">Open in Code</a>
      </div>
      {(st.s === "idle" || st.s === "loading") && <div className="flex h-48 items-center justify-center gap-2 text-sm text-faint"><LoaderCircle size={16} className="animate-spin" />Opening your app…</div>}
      {st.s === "html" && <iframe title={project.name} srcDoc={st.html} sandbox="allow-scripts allow-forms allow-popups" className={frame} />}
      {st.s === "live" && <iframe title={project.name} src={st.url} sandbox="allow-scripts allow-forms allow-popups allow-same-origin" className={frame} />}
      {st.s === "starting" && (
        <div className="rounded-2xl border border-line bg-panel p-4 text-sm text-muted">
          <div className="flex items-center gap-2 text-ink"><LoaderCircle size={16} className="animate-spin" />Starting the app…</div>
          <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap text-[11px] text-faint">{st.log}</pre>
        </div>
      )}
      {st.s === "error" && (
        <div className="rounded-2xl border border-line bg-panel p-4 text-sm text-muted">
          <p>{st.msg}</p>
          <button type="button" onClick={() => void start()} className="mt-3 inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-white px-3.5 text-[13px] font-medium text-bg"><Play size={14} />Run</button>
        </div>
      )}
    </div>
  );
}
