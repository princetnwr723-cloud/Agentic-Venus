"use client";

import { useEffect, useRef, useState } from "react";
import { FieldPath, doc, onSnapshot, updateDoc } from "firebase/firestore";
import { Check, Copy, Download, Globe, Eye, AlertTriangle, File as FileIcon, Maximize2, RefreshCw, RotateCcw, Square, Terminal, X } from "lucide-react";
import BotAvatar from "@/components/BotAvatar";
import Markdown from "@/components/Markdown";
import { useAuth } from "@/lib/auth-context";
import { useKeys } from "@/lib/keys-context";
import { db } from "@/lib/firebase";
import { touch } from "@/lib/computers";
import { listChats, type Chat } from "@/lib/chats";
import { getActiveChat } from "@/lib/avatar-activity";
import { sitesApi, type SiteView } from "@/components/sites/api";
import { slugFromName } from "@/lib/site-core";
import { setStop, watchCodeProject, type CodeProject } from "@/lib/code-store";
import { wsCall, type CodeEnv } from "@/lib/code-agent";
import type { ProjectKind } from "@/lib/code-kind";

const fmtTool = (t: string): [string, string] => {
  if (t.startsWith("$ ")) return ["Bash", t.slice(2)];
  const i = t.indexOf(" ");
  const n = i < 0 ? t : t.slice(0, i);
  return [n.charAt(0).toUpperCase() + n.slice(1), i < 0 ? "" : t.slice(i + 1)];
};

const hash = (s: string) => { let h = 0; for (let i = 0; i < s.length; i += 7) h = (h * 31 + s.charCodeAt(i)) | 0; return h; };

function DiffBox({ lines }: { lines: NonNullable<CodeProject["log"][number]["lines"]> }) {
  return (
    <div className="overflow-x-auto border-y border-line bg-black/30 py-1 text-[12px] leading-5">
      {lines.map((l, i) => (
        <div key={i} className={`flex whitespace-pre ${l.t === "+" ? "bg-emerald-500/10 text-emerald-200" : l.t === "-" ? "bg-red-500/10 text-red-200" : "text-muted"}`}>
          <span className="w-9 shrink-0 select-none pr-2 text-right text-faint">{l.n ?? ""}</span>
          <span className="w-4 shrink-0 select-none">{l.t === " " ? "" : l.t}</span>
          <span>{l.text}</span>
        </div>
      ))}
    </div>
  );
}

type Live = { state: "idle" | "starting" | "ready" | "failed"; url: string | null; log: string ; plan?: { label: string; dir: string; cmd: string; note: string } | null };
// Errors inside the preview are caught and shown with a one-tap "Fix it" (the agent gets the error and repairs the app).
const ERR_CATCHER = `<script>(function(){var s=function(m){try{parent.postMessage({venusErr:String(m).slice(0,300)},"*")}catch(e){}};addEventListener("error",function(e){s((e.message||"Error")+(e.lineno?" (line "+e.lineno+")":""))});addEventListener("unhandledrejection",function(e){s("Promise: "+(e.reason&&e.reason.message||e.reason))})})()</script>`;
const withErrCatcher = (html: string): string => (/<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, (m) => m + ERR_CATCHER) : ERR_CATCHER + html);

// ---- Instant render: pages written by the agent are shown at once, assembled in the browser (CSS and JS files inlined) ----
const norm = (p: string) => p.replace(/^.*\/work\/[^/]+\//, "").replace(/^\.?\/+/, "");
const joinRel = (base: string, ref: string) => {
  const out: string[] = [];
  for (const x of ((ref.startsWith("/") ? ref.slice(1) : (base ? base + "/" : "") + ref).split("?")[0].split("#")[0]).split("/")) { if (!x || x === ".") continue; if (x === "..") out.pop(); else out.push(x); }
  return out.join("/");
};
function instantPage(files: Record<string, string>): string | null {
  const htmls = Object.keys(files).filter((f) => /\.html?$/i.test(f)).sort((a, b) => (a === "index.html" ? -1 : b === "index.html" ? 1 : a.split("/").length - b.split("/").length));
  const idx = htmls[0];
  if (!idx) return null;
  const base = idx.includes("/") ? idx.slice(0, idx.lastIndexOf("/")) : "";
  const local = (u: string) => !/^([a-z]+:)?\/\//i.test(u) && !u.startsWith("data:");
  return files[idx]
    .replace(/<link\b[^>]*>/gi, (tag) => {
      const href = /href\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1];
      if (!href || !/rel\s*=\s*["']?stylesheet/i.test(tag) || !local(href)) return tag;
      const css = files[joinRel(base, href)];
      return css === undefined ? tag : `<style>${css.replace(/<\/style/gi, "<\\/style")}</style>`;
    })
    .replace(/<script\b([^>]*)\bsrc\s*=\s*["']([^"']+)["']([^>]*)>\s*<\/script>/gi, (tag, a: string, src: string, b: string) => {
      if (!local(src)) return tag;
      const js = files[joinRel(base, src)];
      return js === undefined ? tag : `<script${a}${b}>${js.replace(/<\/script/gi, "<\\/script")}</script>`;
    });
}
const snapKey = (ws: string) => "venus:snap:" + ws;

type Tab = "preview" | "files" | "terminal" | "checkpoints" | "repo";

/** The one place where an app is built, watched live and run: used inside the Apps panel (there is no separate Code page any more). */
export default function AppWorkspace({ chatId: chatIdProp, projectId }: { chatId: string; projectId: string }) {
  const { user } = useAuth();
  const { apiKeys, e2bKey } = useKeys();
  const [chats, setChats] = useState<Chat[]>([]);
  const chatId: string = chatIdProp;
  const [proj, setProj] = useState<CodeProject | null>(null);
  // wsId = the workspace of the project that is open. The chat's first project uses the chat id itself.
  const wsId: string = projectId;
  const [tab, setTab] = useState<Tab>("preview");
  // phone layout: one panel at a time (projects / the work / the preview side), switched with the bar at the bottom
  const [mview, setMview] = useState<"work" | "side">("side");
  const [tree, setTree] = useState<string[]>([]);
  const [file, setFile] = useState<{ path: string; content: string } | null>(null);
  const [pageErr, setPageErr] = useState("");
  const [instant, setInstant] = useState<string | null>(null);   // the page as the agent wrote it, before the computer has even saved it
  const instFiles = useRef<Record<string, string>>({});
  const [snap, setSnap] = useState<string | null>(null);          // the last finished page, kept on this device: opens at once, no computer needed
  const [pubSite, setPubSite] = useState<SiteView | null>(null);   // the site this chat is already published as
  const [pubBusy, setPubBusy] = useState(false);
  const [pubMsg, setPubMsg] = useState<{ ok: boolean; text: string; url?: string } | null>(null);
  const [pubName, setPubName] = useState("");
  const [pubCopied, setPubCopied] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
  const [checks, setChecks] = useState<Array<{ sha: string; when: string; msg: string }>>([]);
  const [page, setPage] = useState<{ html: string; entry: string; files: string[]; hasPackage?: boolean } | null>(null);
  const [entry, setEntry] = useState("");
  const [device, setDevice] = useState<"desktop" | "tablet" | "mobile">("desktop");
  const [mode, setMode] = useState<"static" | "live">("static");
  const [live, setLive] = useState<Live>({ state: "idle", url: null, log: "" });
  // the kind of project (HTML, Node, Python, PHP, Java ...) decides how it can be previewed; Python / PHP / Go / Ruby web apps need Vercel
  const [kind, setKind] = useState<ProjectKind | null>(null);
  const [runWeb, setRunWeb] = useState(false); // a "run" language (Java, Rust ...) that the owner asked to start as a web server
  const autoFor = useRef("");
  const [vInput, setVInput] = useState("");
  const [vBusy, setVBusy] = useState<"saving" | "deploying" | null>(null);
  const [vMsg, setVMsg] = useState("");
  const [vOut, setVOut] = useState<{ url: string; state: string; note?: string } | null>(null);
  const [zipUrl, setZipUrl] = useState("");
  const [err, setErr] = useState("");
  const [full, setFull] = useState(false);
  const [repoIn, setRepoIn] = useState("");
  const [repoBranch, setRepoBranch] = useState("");
  const [pushMsg, setPushMsg] = useState("");
  const [pushDirect, setPushDirect] = useState(false);
  const [repoBusy, setRepoBusy] = useState<string | null>(null);
  const [repoOut, setRepoOut] = useState<{ ok: boolean; text: string; links?: Array<{ label: string; href: string }> } | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLIFrameElement>(null);

  const chat = chats.find((c) => c.id === chatId) ?? null;
  // The dashboard runs code on the chat's computer; older chats may have a separate "code" computer.
  const sandboxId =
    (chat as unknown as { computers?: Record<string, string> } | null)?.computers?.code ?? chat?.pcSandboxId ?? null;
  const repo = chat?.repo ?? null;

  useEffect(() => {
    if (!user) return;
    listChats(user.uid).then(setChats).catch(() => setChats([]));
  }, [user]);

  // keep the chat's computer id (and cloned repo) fresh: they are created after this page may have loaded
  useEffect(() => {
    if (!user || !chatId) return;
    return onSnapshot(doc(db, "users", user.uid, "chats", chatId), (s) => {
      if (!s.exists()) return;
      const data = s.data() as Omit<Chat, "id">;
      setChats((prev) => prev.map((c) => (c.id === s.id ? { ...c, pcSandboxId: data.pcSandboxId, ...(data as object) } : c)));
    }, () => {});
  }, [user, chatId]);

  useEffect(() => {
    if (!user || !wsId) return;
    setProj(null); setTree([]); setFile(null); setChecks([]); setPage(null); setEntry(""); setZipUrl(""); setRepoOut(null); setKind(null); setVOut(null); setVMsg(""); setRunWeb(false);
    setLive({ state: "idle", url: null, log: "" });
    return watchCodeProject(user.uid, wsId, setProj);
  }, [user, wsId]);

  // building -> finished: show the finished app by itself (like an artifact), and again when the owner presses Run
  const wasRunning = useRef(false);
  useEffect(() => {
    const now = Boolean(proj?.running);
    if (wasRunning.current && !now) { setTab("preview"); setMview("side"); }
    if (!wasRunning.current && now) { setMview("work"); instFiles.current = {}; setInstant(null); }
    if (!now) { instFiles.current = {}; setInstant(null); }
    wasRunning.current = now;
  }, [proj?.running]);
  useEffect(() => { endRef.current?.scrollIntoView({ behavior: "smooth" }); }, [proj?.log?.length]);

  const env = (): CodeEnv | null =>
    user && chat && e2bKey ? { uid: user.uid, token: () => user.getIdToken(), e2bKey, apiKeys, provider: chat.provider, model: chat.model, chatId: chat.id, sandboxId: sandboxId ?? undefined } : null;

  async function pv(action: string, extra: Record<string, unknown> = {}) {
    if (!user || !e2bKey || !sandboxId || !wsId) throw new Error("The computer is not available yet.");
    const res = await fetch("/api/code/preview", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + (await user.getIdToken()) },
      body: JSON.stringify({ action, uid: user.uid, e2bKey, sandboxId, ws: wsId, ...extra }),
    });
    const text = await res.text();
    let data: any;
    try { data = JSON.parse(text); } catch { data = { error: `Server returned ${res.status}` }; }
    if (!res.ok) throw new Error(data?.error || "Preview failed.");
    touch(sandboxId, e2bKey);
    return data;
  }

  async function refreshPreview(en = entry) {
    try { setPage(await pv("html", { entry: en || undefined })); setErr(""); } catch (x) { setErr(x instanceof Error ? x.message : "Preview failed."); }
    try { const d = await pv("detect"); if (d?.kind) { setKind(d.kind as ProjectKind); maybeAutoLive(d.kind as ProjectKind); } } catch { /* the instant preview keeps working */ }
  }

  // An app (Vite, Next.js, Flask, Laravel ...) cannot be shown as a static page: switch to the live server by itself, once per workspace,
  // and reuse a server that is already running instead of restarting it.
  function maybeAutoLive(k: ProjectKind) {
    const key = String(wsId ?? "");
    if (k.mode !== "live" || autoFor.current === key) return;
    autoFor.current = key;
    setMode("live");
    pv("serve_status").then((r) => { if (r.ready) setLive({ state: "ready", url: r.url ?? null, log: r.log ?? "", plan: r.plan ?? null }); else startLive(); }).catch(() => startLive());
  }

  const vToken = (chat?.connectors as Record<string, string> | undefined)?.vercel ?? "";
  async function authHeaders() { return { "Content-Type": "application/json", Authorization: "Bearer " + (await user!.getIdToken()) }; }

  // Python / PHP / Go / Ruby previews are real deployments on Vercel: the token is asked for FIRST
  async function saveVercel() {
    if (!user || !chatId || !vInput.trim()) return;
    setVBusy("saving"); setVMsg("");
    try {
      const name = `conn.${chatId.toLowerCase()}.vercel`;
      const res = await fetch("/api/vault", { method: "POST", headers: await authHeaders(), body: JSON.stringify({ action: "set", name, value: vInput.trim() }) });
      const r = await res.json().catch(() => ({}));
      if (!res.ok || r.error) throw new Error(r.error || "Could not save the token.");
      await updateDoc(doc(db, "users", user.uid, "chats", chatId), new FieldPath("connectors", "vercel"), r.placeholder as string);
      setVInput(""); setVMsg("✅ Vercel is connected. Now deploy the preview.");
    } catch (x) { setVMsg("⚠️ " + (x instanceof Error ? x.message : "Could not save the token.")); }
    finally { setVBusy(null); }
  }
  async function deployPreview() {
    if (!user || !e2bKey || !sandboxId || !wsId || !vToken) return;
    setVBusy("deploying"); setVMsg("Deploying to Vercel… this takes up to a minute."); 
    try {
      const res = await fetch("/api/deploy", { method: "POST", headers: await authHeaders(), body: JSON.stringify({ e2bKey, sandboxId, ws: wsId, vercelToken: vToken }) });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d?.error || "Deploy failed.");
      touch(sandboxId, e2bKey);
      setVOut({ url: String(d.url), state: String(d.state || ""), note: d.warning ? String(d.warning) : undefined });
      setVMsg(d.state && d.state !== "READY" ? `Vercel is still building (${d.state}). Press Redeploy / reload in a minute.` : "");
    } catch (x) { setVMsg("⚠️ " + (x instanceof Error ? x.message : "Deploy failed.")); }
    finally { setVBusy(null); }
  }
  async function refreshSide() {
    const e = env();
    if (!e || !sandboxId || !wsId) return;
    try {
      setTree(((await wsCall(e, "tree", { sandboxId, ws: wsId })).files ?? []) as string[]);
      setChecks(((await wsCall(e, "checkpoints", { sandboxId, ws: wsId })).items ?? []) as Array<{ sha: string; when: string; msg: string }>);
    } catch { /* computer may be off */ }
  }

  // refresh when the agent saved something new (checkpoint) and every 6s while it works
  const ckpt = (proj?.log ?? []).filter((l) => l.kind === "checkpoint").length;
  useEffect(() => {
    if (!sandboxId || !wsId || !user || !e2bKey) return;
    if (tab === "preview" && mode === "static") refreshPreview();
    if (tab === "files" || tab === "checkpoints") refreshSide();
    if (!proj?.running) return;
    const iv = setInterval(() => { if (tab === "preview") { if (mode === "static") refreshPreview(); } else refreshSide(); }, 6000);
    return () => clearInterval(iv);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, mode, sandboxId, wsId, user, e2bKey, proj?.running, ckpt]);

  // live server: detect an already running server when switching to it
  useEffect(() => {
    if (mode !== "live" || !sandboxId || !user || !e2bKey) return;
    pv("serve_status").then((r) => { if (r.ready) setLive({ state: "ready", url: r.url ?? null, log: r.log ?? "", plan: r.plan ?? null }); }).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, sandboxId, wsId, user, e2bKey]);

  useEffect(() => {
    if (live.state !== "starting") return;
    let n = 0;
    const iv = setInterval(async () => {
      n++;
      try {
        const r = await pv("serve_status");
        if (r.ready) setLive((l) => ({ state: "ready", url: r.url ?? null, log: r.log ?? "", plan: r.plan ?? l.plan ?? null }));
        else if (r.exited || n > 80) setLive((l) => ({ state: "failed", url: null, log: r.log ?? "", plan: r.plan ?? l.plan ?? null }));
        else setLive((l) => ({ ...l, log: r.log ?? l.log, plan: r.plan ?? l.plan ?? null }));
      } catch (x) {
        setLive({ state: "failed", url: null, log: x instanceof Error ? x.message : "failed" });
      }
    }, 3000);
    return () => clearInterval(iv);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live.state]);

  async function startLive() {
    setLive({ state: "starting", url: null, log: "Starting the dev server…" });
    try { const r = await pv("serve"); if (r?.plan) setLive((l) => ({ ...l, plan: r.plan })); } catch (x) { setLive({ state: "failed", url: null, log: x instanceof Error ? x.message : "failed" }); }
  }
  async function stopLive() {
    try { await pv("serve_stop"); } catch { /* ignore */ }
    setLive({ state: "idle", url: null, log: "" });
  }

  useEffect(() => { setPageErr(""); }, [page?.html, instant]);

  // the agent just wrote (or edited) a file of this app: show the page right away
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<{ ws?: string; path?: string; content?: string; old?: string; new?: string }>).detail;
      if (!d || d.ws !== wsId || !d.path) return;
      const p = norm(d.path), f = instFiles.current;
      if (typeof d.content === "string") f[p] = d.content;
      else if (typeof d.old === "string" && typeof d.new === "string" && f[p] !== undefined) f[p] = f[p].replace(d.old, d.new);
      else return;
      const html = instantPage(f);
      if (html) setInstant(html);
    };
    window.addEventListener("venus:app-file", on);
    return () => window.removeEventListener("venus:app-file", on);
  }, [wsId]);

  // keep the last finished page on this device, and show it first the next time
  useEffect(() => { try { setSnap(localStorage.getItem(snapKey(wsId))); } catch { setSnap(null); } }, [wsId]);
  useEffect(() => {
    if (page?.html && page.html.length < 700_000 && !proj?.running) { try { localStorage.setItem(snapKey(wsId), page.html); } catch { /* storage full or blocked: only the shortcut is lost */ } }
  }, [page?.html, wsId, proj?.running]);

  // is this chat already published? (then the button says Update and keeps the same address)
  useEffect(() => {
    if (!user) return;
    let off = false;
    sitesApi<{ sites: SiteView[] }>({ action: "list" }).then((r) => { if (!off) setPubSite(r.sites.find((x) => x.chatId === chatId) ?? null); }).catch(() => {});
    return () => { off = true; };
  }, [user, chatId]);

  async function publish(nameIn?: string) {
    if (pubBusy) return;
    const name = slugFromName(nameIn || pubSite?.slug || pubName || proj?.name || "my-app");
    setPubBusy(true); setPubMsg(null);
    try {
      const r = await sitesApi<{ ok: boolean; slug: string; url: string; version: number; created: boolean }>({ action: "publish", chatId, ws: wsId, name, title: proj?.name || name });
      setPubMsg({ ok: true, url: r.url, text: `${r.created ? "Published" : "Updated"} · version ${r.version}` });
      setPubName(r.slug);
      sitesApi<{ sites: SiteView[] }>({ action: "list" }).then((x) => setPubSite(x.sites.find((s) => s.chatId === chatId) ?? null)).catch(() => {});
    } catch (x) {
      setPubName(name);
      setPubMsg({ ok: false, text: x instanceof Error ? x.message : "Publishing failed." });
    } finally { setPubBusy(false); }
  }

  // links between local pages inside the static preview
  useEffect(() => {
    const on = (e: MessageEvent) => {
      if (e.source !== frameRef.current?.contentWindow) return;
      const er = e.data && typeof e.data === "object" ? (e.data as { venusErr?: unknown }).venusErr : null;
      if (typeof er === "string") { setPageErr((cur) => cur || er); return; }
      if (!page) return;
      const h = e.data && typeof e.data === "object" ? (e.data as { venusNav?: unknown }).venusNav : null;
      if (typeof h !== "string") return;
      const cur = entry || page.entry;
      const base = cur.includes("/") ? cur.slice(0, cur.lastIndexOf("/")) : "";
      const raw = h.split("?")[0].split("#")[0];
      const parts = (raw.startsWith("/") ? raw.slice(1) : (base ? base + "/" : "") + raw).split("/");
      const out: string[] = [];
      for (const p of parts) { if (!p || p === ".") continue; if (p === "..") out.pop(); else out.push(p); }
      const target = out.join("/");
      if (page.files.includes(target)) { setEntry(target); refreshPreview(target); }
    };
    window.addEventListener("message", on);
    return () => window.removeEventListener("message", on);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, entry]);

  async function openFile(path: string) {
    const e = env();
    if (!e || !sandboxId) return;
    setFile({ path, content: (await wsCall(e, "readfile", { sandboxId, ws: wsId, path })).content });
  }
  async function restore(sha: string) {
    const e = env();
    if (!e || !sandboxId || !window.confirm("Restore the codespace to this checkpoint? Later changes will be discarded.")) return;
    await wsCall(e, "restore", { sandboxId, ws: wsId, sha });
    refreshSide(); refreshPreview();
  }
  async function zip() {
    const e = env();
    if (!e || !sandboxId) return;
    setZipUrl((await wsCall(e, "backup", { sandboxId, ws: wsId })).url);
  }

  // ---- GitHub repository: clone into this workspace, push all changes back ----
  async function repoCall(action: "clone" | "push" | "status", extra: Record<string, unknown>) {
    const res = await fetch("/api/code/repo", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, ws: chatId, ...extra }) });
    const text = await res.text();
    let data: any;
    try { data = JSON.parse(text); } catch { data = { error: `Server returned ${res.status}` }; }
    if (!res.ok) throw new Error(data?.error || "Repository request failed.");
    return data;
  }
  async function doClone() {
    if (!repoIn.trim() || repoBusy) return;
    setRepoBusy("clone"); setRepoOut(null);
    try {
      const d = await repoCall("clone", { repo: repoIn.trim(), branch: repoBranch.trim() || undefined });
      setRepoOut({ ok: true, text: `Cloned ${d.repo} (branch ${d.branch}, ${d.files} files). The files are in this workspace now.${d.backup ? `\nThe old workspace was kept at ${d.backup}.` : ""}` });
      setTab("files");
      setTimeout(() => { void refreshSide(); void refreshPreview(); }, 1500);
    } catch (x) { setRepoOut({ ok: false, text: x instanceof Error ? x.message : "Clone failed." }); }
    setRepoBusy(null);
  }
  async function doPush() {
    if (repoBusy) return;
    setRepoBusy("push"); setRepoOut(null);
    try {
      const d = await repoCall("push", { message: pushMsg.trim() || undefined, direct: pushDirect, branch: repoBranch.trim() || undefined });
      setRepoOut({ ok: true, text: d.note, links: [{ label: "Open the branch on GitHub", href: d.url }, ...(d.compareUrl ? [{ label: "Open a pull request", href: d.compareUrl }] : [])] });
      void refreshSide();
    } catch (x) { setRepoOut({ ok: false, text: x instanceof Error ? x.message : "Push failed." }); }
    setRepoBusy(null);
  }
  async function doStatus() {
    if (repoBusy) return;
    setRepoBusy("status"); setRepoOut(null);
    try {
      const d = await repoCall("status", {});
      setRepoOut({ ok: true, text: d.cloned ? `${d.repo} · branch ${d.branch} · ${d.files} files · ${d.dirty} changed file(s) not pushed yet${d.last ? `\nLast commit: ${d.last}` : ""}${d.changes ? `\n\n${d.changes}` : ""}` : `No repository is cloned in this workspace.${d.note ? " " + d.note : ""}` });
    } catch (x) { setRepoOut({ ok: false, text: x instanceof Error ? x.message : "Status failed." }); }
    setRepoBusy(null);
  }

  if (!user) return <div className="flex h-48 items-center justify-center text-sm text-muted">Loading…</div>;

  const log = proj?.log ?? [];
  const shown = log.filter((e) => e.kind !== "term");
  const term = log.filter((e) => e.kind === "term");
  const shownHtml: string | null = (proj?.running && instant) ? instant : (page?.html ?? snap ?? null);
  const devW = device === "mobile" ? 390 : device === "tablet" ? 768 : undefined;
  const frameCls = `mx-auto rounded-md border border-line bg-white ${full ? "h-[calc(100dvh-24px)]" : "h-full min-h-[420px]"}`;
  const vercelPanel = kind && (kind.mode === "vercel" || (kind.mode === "run" && !runWeb)) ? (
    kind.mode === "run" ? (
      <div className="mx-auto mt-10 max-w-sm space-y-3 text-center text-xs text-muted">
        <p className="text-sm text-ink">{kind.label} project</p>
        <p>{kind.note}</p>
        <div className="flex flex-wrap justify-center gap-2">
          <button onClick={() => setTab("terminal")} className="rounded-md border border-line px-3 py-1.5 text-ink hover:bg-panel2">Open the Terminal tab</button>
          <button onClick={() => { setRunWeb(true); setMode("live"); startLive(); }} className="rounded-md bg-white px-3 py-1.5 font-medium text-bg">Run it as a web server</button>
        </div>
      </div>
    ) : vOut?.url ? (
      <div className="flex h-full flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-muted">{kind.label} on Vercel:</span>
          <a href={vOut.url} target="_blank" rel="noreferrer" className="truncate text-gold underline">{vOut.url}</a>
          <button onClick={deployPreview} disabled={vBusy !== null} className="ml-auto rounded border border-line px-2 py-0.5 text-ink hover:bg-panel2 disabled:opacity-50">{vBusy === "deploying" ? "Deploying…" : "Redeploy"}</button>
        </div>
        {vOut.note && <p className="text-[11px] text-amber-300">{vOut.note}</p>}
        {vMsg && <p className="text-[11px] text-muted">{vMsg}</p>}
        <iframe key={vOut.url} src={vOut.url} sandbox="allow-scripts allow-forms allow-popups allow-same-origin" title="Vercel preview" style={{ width: devW ?? "100%", maxWidth: "100%" }} className={frameCls} />
      </div>
    ) : (
      <div className="mx-auto mt-8 max-w-sm space-y-3 text-center text-xs text-muted">
        <p className="text-sm text-ink">{kind.label} project</p>
        <p>The instant preview is only for HTML. A {kind.label} app has to run on a server, so its preview is a real deployment on Vercel.</p>
        {!vToken ? (
          <>
            <p className="text-ink">First connect Vercel: paste your token (<a href="https://vercel.com/account/tokens" target="_blank" rel="noreferrer" className="text-gold underline">create one here</a>).</p>
            <input type="password" value={vInput} onChange={(e) => setVInput(e.target.value)} placeholder="Vercel token" className="w-full rounded-md border border-line bg-bg px-2 py-1.5 text-ink outline-none" />
            <button onClick={saveVercel} disabled={vBusy !== null || !vInput.trim()} className="rounded-md bg-white px-3 py-1.5 font-medium text-bg disabled:opacity-50">{vBusy === "saving" ? "Saving…" : "Connect Vercel"}</button>
          </>
        ) : (
          <button onClick={deployPreview} disabled={vBusy !== null} className="rounded-md bg-white px-3 py-1.5 font-medium text-bg disabled:opacity-50">{vBusy === "deploying" ? "Deploying…" : "Deploy the preview to Vercel"}</button>
        )}
        {vMsg && <p>{vMsg}</p>}
        <p className="text-[11px] text-faint">{kind.note}</p>
      </div>
    )
  ) : null;

  const inp = "w-full rounded-md border border-line bg-bg px-2.5 py-1.5 text-xs text-ink placeholder:text-faint focus:border-gold focus:outline-none";

  return (
    <div className="flex h-[74dvh] min-h-[420px] flex-col bg-bg md:h-[calc(100dvh-8.5rem)] md:flex-row">
      {/* phone: top bar */}
      <header className="flex shrink-0 items-center gap-2 pb-2 md:hidden">
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium text-ink">{proj?.name ?? chat?.agentName ?? "Your app"}</p>
          <p className="truncate text-[11px] text-faint">{proj?.running ? "Building… watch it live" : "Ready"}</p>
        </div>
        {proj?.running && <button onClick={() => user && wsId && setStop(user.uid, wsId, true)} className="flex items-center gap-1.5 rounded bg-red-500 px-2.5 py-1 text-xs text-white"><Square size={11} /> Stop</button>}
      </header>

      <main className="flex min-h-0 min-w-0 flex-1">
        {!chat ? (
          <div className="flex flex-1 items-center justify-center text-sm text-muted">Loading the app…</div>
        ) : (
          <>
            <section className={`${mview === "work" ? "flex" : "hidden"} min-w-0 flex-1 flex-col overflow-hidden rounded-xl border border-line bg-[#12141a] font-mono text-[13px] shadow-2xl md:m-3 md:mr-0 md:flex`}>
              <div className="flex items-center gap-2 border-b border-line px-3 py-2">
                <span className="h-3 w-3 rounded-full bg-[#ff5f57]" /><span className="h-3 w-3 rounded-full bg-[#febc2e]" /><span className="h-3 w-3 rounded-full bg-[#28c840]" />
                <span className="ml-2 text-xs text-muted">✳ Building — {proj?.name ?? chat.agentName}</span>
                {proj?.runnerJob && <span className="ml-2 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] text-emerald-300">background runner · keeps going if you close this tab</span>}
                {proj?.running && <button onClick={() => user && wsId && setStop(user.uid, wsId, true)} className="ml-auto flex items-center gap-1.5 rounded bg-red-500 px-2.5 py-1 text-xs text-white"><Square size={11} /> Stop</button>}
              </div>
              <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto px-4 py-3">
                <div className="rounded-lg border border-gold/60 p-3">
                  <p className="-mt-5 mb-2 w-fit bg-[#12141a] px-2 text-xs text-gold">Venus Apps</p>
                  <div className="grid gap-4 md:grid-cols-2">
                    <div className="flex flex-col items-center gap-1.5 text-center">
                      <p className="font-semibold text-ink">Your app studio</p>
                      <BotAvatar color={chat.agentColor} size={56} />
                      <p className="text-xs text-muted">{chat.agentName}</p>
                      <p className="text-xs text-faint">{chat.model} · your API key</p>
                      <p className="text-xs text-faint">~/work/{wsId ?? chat.id}</p>
                    </div>
                    <div className="space-y-2 text-xs md:border-l md:border-line md:pl-4">
                      <p className="font-semibold text-gold">How to use</p>
                      <p className="text-muted">Just ask in the chat — for example <b className="text-ink">build me a landing page</b>. The app is built here, and when it is finished it opens in the Preview tab. Use <b className="text-ink">/clone owner/name</b> to bring a GitHub repo here and <b className="text-ink">push all changes</b> when you are done.</p>
                      <p className="border-t border-line pt-2 font-semibold text-gold">Recent activity</p>
                      <p className="whitespace-pre-wrap text-muted">{proj?.ctx ? proj.ctx.trim().split("\n").slice(-3).join("\n") : "No recent activity"}</p>
                    </div>
                  </div>
                </div>
                {proj?.todo && <pre className="whitespace-pre-wrap rounded-md border border-line bg-black/20 px-3 py-2 text-[12px] leading-5 text-muted">{proj.todo}</pre>}
                {shown.map((e, i) => (
                  <div key={i} style={{ marginLeft: (e.depth ?? 0) * 18 }}>
                    {e.kind === "user" && <div className="bg-white/5 px-2 py-1 text-ink"><span className="text-faint">❯ </span>{e.text}</div>}
                    {e.kind === "thought" && <div className="flex gap-2"><span className="text-ink">●</span><span className="whitespace-pre-wrap text-ink">{e.text}</span></div>}
                    {e.kind === "tool" && (() => { const [n, a] = fmtTool(e.text); return <div className="flex gap-2"><span className="text-avatar-teal">●</span><span className="min-w-0 break-words text-ink"><b>{n}</b>(<span className="text-muted">{a}</span>)</span></div>; })()}
                    {e.kind === "result" && <div className="flex gap-2 pl-1 text-muted"><span>⎿</span><span className="line-clamp-3 whitespace-pre-wrap">{e.text}</span></div>}
                    {e.kind === "diff" && e.lines && <div className="rounded-md border border-line"><p className="px-3 py-1.5 text-[12px] text-indigo-200">{e.text === "write" ? "Create file" : "Update"} {e.path}</p><DiffBox lines={e.lines} /></div>}
                    {e.kind === "checkpoint" && <p className="pl-1 text-[11px] text-avatar-teal">✓ checkpoint {e.text}</p>}
                    {e.kind === "info" && <p className="text-xs text-muted">{e.text}</p>}
                    {e.kind === "error" && <p className="text-red-300">⚠ {e.text}</p>}
                    {e.kind === "done" && <div className="rounded-lg border border-line bg-panel2 px-4 py-3 font-sans text-sm text-ink"><Markdown text={e.text} /></div>}
                  </div>
                ))}
                {proj?.running && <p className="text-xs text-gold">✻ working…</p>}
                <div ref={endRef} />
              </div>
              <div className="border-t border-line px-4 py-2 text-[11px] text-faint">Operated from the chat — tell the agent what to change.</div>
            </section>

            <aside className={`${mview === "side" ? "flex" : "hidden"} min-h-0 w-full min-w-0 flex-1 flex-col p-0 md:flex md:w-[50%] md:min-w-[340px] md:flex-none md:p-3`}>
              <div className="flex gap-1 overflow-x-auto pb-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                {(["preview", "files", "terminal", "checkpoints", "repo"] as const).map((t) => <button key={t} onClick={() => setTab(t)} className={`rounded-md px-3 py-1 text-xs capitalize ${tab === t ? "bg-panel2 text-ink" : "text-muted hover:text-ink"}`}>{t === "checkpoints" ? "versions" : t}</button>)}
                <button onClick={() => { refreshSide(); if (mode === "static") refreshPreview(); }} className="ml-auto text-muted hover:text-ink"><RefreshCw size={13} /></button>
              </div>
              <div className="min-h-0 flex-1 overflow-hidden rounded-xl border border-line bg-panel">
                {tab !== "repo" && !e2bKey && <p className="p-4 text-xs text-muted">Add your E2B key under API keys in the dashboard to see the computer.</p>}
                {tab !== "repo" && e2bKey && !sandboxId && !(tab === "preview" && shownHtml) && <p className="p-4 text-xs text-muted">This app has no computer yet. It starts automatically the first time you ask for an app or a website in the chat.</p>}
                {(sandboxId || shownHtml) && tab === "preview" && (
                  <div className="flex h-full flex-col">
                    <div className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-2 text-xs">
                      <span className={`flex overflow-hidden rounded border border-line${vercelPanel ? " hidden" : ""}`}>
                        {(["static", "live"] as const).map((m) => <button key={m} onClick={() => setMode(m)} className={`px-2 py-0.5 ${mode === m ? "bg-panel2 text-ink" : "text-muted"}`}>{m === "static" ? "Instant" : "Live server"}</button>)}
                      </span>
                      {mode === "static" && page && page.files.length > 1 && <select value={entry || page.entry} onChange={(e) => { setEntry(e.target.value); refreshPreview(e.target.value); }} className="rounded border border-line bg-bg px-1.5 py-0.5 text-ink">{page.files.map((f) => <option key={f}>{f}</option>)}</select>}
                      {mode === "live" && (
                        <>
                          <button onClick={startLive} disabled={live.state === "starting"} className="rounded border border-line px-2 py-0.5 text-ink hover:bg-panel2 disabled:opacity-50">{live.state === "ready" ? "Restart" : live.state === "starting" ? "Starting…" : "Start server"}</button>
                          {live.state !== "idle" && <button onClick={stopLive} className="text-muted underline">Stop</button>}
                          {live.url && <a href={live.url} target="_blank" rel="noreferrer" className="text-gold underline">Open in new tab</a>}
                          {live.plan && <span className="max-w-[16rem] truncate text-faint" title={live.plan.note}>{live.plan.label}{live.plan.dir ? ` · ${live.plan.dir}/` : ""}</span>}
                        </>
                      )}
                      {proj?.running && instant && <span className="text-[10px] text-gold">Live as it is written</span>}
                      {!page && !instant && snap && <span className="text-[10px] text-faint">Saved copy</span>}
                      {shownHtml && !vercelPanel && mode === "static" && !proj?.running && (
                        <button onClick={() => void publish()} disabled={pubBusy} title={pubSite ? `Put the latest version on ${pubSite.url}` : "Put this app online with one click"} className="flex items-center gap-1 rounded-md bg-white px-2 py-0.5 font-medium text-bg disabled:opacity-60"><Globe size={11} />{pubBusy ? "Publishing…" : pubSite ? "Update site" : "Publish"}</button>
                      )}
                      <span className="ml-auto flex gap-1">{(["desktop", "tablet", "mobile"] as const).map((d) => <button key={d} onClick={() => setDevice(d)} className={`rounded px-1.5 py-0.5 ${device === d ? "bg-panel2 text-ink" : "text-muted"}`}>{d === "desktop" ? "🖥" : d === "tablet" ? "▭" : "📱"}</button>)}</span>
                    </div>
                    {pubMsg && (
                      <div className={`flex flex-wrap items-center gap-2 border-b border-line px-3 py-1.5 text-[11px] ${pubMsg.ok ? "bg-green-500/10 text-green-300" : "bg-red-500/10 text-red-300"}`}>
                        {pubMsg.ok ? <Check size={13} className="shrink-0" /> : <AlertTriangle size={13} className="shrink-0" />}
                        <span className="min-w-0 flex-1">{pubMsg.text}{pubMsg.url && <> · <a href={pubMsg.url} target="_blank" rel="noreferrer" className="underline">{pubMsg.url.replace(/^https?:\/\//, "")}</a></>}</span>
                        {pubMsg.url && <button onClick={async () => { try { await navigator.clipboard.writeText(pubMsg.url as string); setPubCopied(true); setTimeout(() => setPubCopied(false), 1500); } catch { /* clipboard blocked */ } }} className="rounded-md border border-green-300/30 px-2 py-0.5">{pubCopied ? "Copied" : "Copy link"}</button>}
                        {!pubMsg.ok && !pubSite && <><input value={pubName} onChange={(e) => setPubName(e.target.value)} placeholder="another-name" aria-label="Site name" className="w-32 rounded border border-line bg-bg px-1.5 py-0.5 text-ink" /><button onClick={() => void publish(pubName)} disabled={pubBusy || !pubName.trim()} className="rounded-md bg-white px-2 py-0.5 font-medium text-bg disabled:opacity-60">Try this name</button></>}
                        <button onClick={() => setPubMsg(null)} aria-label="Dismiss" className="shrink-0 opacity-70 hover:opacity-100"><X size={12} /></button>
                      </div>
                    )}
                    {pageErr && (
                      <div className="flex items-center gap-2 border-b border-line bg-red-500/10 px-3 py-1.5 text-[11px] text-red-300">
                        <AlertTriangle size={13} className="shrink-0" /><span className="min-w-0 flex-1 truncate" title={pageErr}>{pageErr}</span>
                        {chatId === getActiveChat() && !proj?.running && <button onClick={() => { window.dispatchEvent(new CustomEvent("venus:send-chat", { detail: { chatId, text: `The app shows an error in the preview. Please find the cause and fix it: ${pageErr}` } })); setPageErr(""); }} className="shrink-0 rounded-md bg-red-500 px-2 py-0.5 font-medium text-white">Fix it</button>}
                        <button onClick={() => setPageErr("")} aria-label="Dismiss" className="shrink-0 text-red-300/70 hover:text-red-200"><X size={12} /></button>
                      </div>
                    )}
                    <div className={full ? "fixed inset-0 z-50 overflow-auto bg-[#0b0c10] p-3" : "relative min-h-0 flex-1 overflow-auto bg-[#0b0c10] p-2"}>
                      <button onClick={() => setFull((v) => !v)} title={full ? "Exit fullscreen" : "Fullscreen preview"} className="absolute right-3 top-3 z-10 rounded-md bg-black/60 p-1.5 text-white hover:bg-black/80">{full ? <X size={15} /> : <Maximize2 size={15} />}</button>
                      {vercelPanel ? vercelPanel : mode === "static" ? (
                        shownHtml ? (
                          <iframe ref={frameRef} key={(page?.entry ?? "") + ":" + hash(shownHtml)} sandbox="allow-scripts allow-forms allow-popups" srcDoc={withErrCatcher(shownHtml)} title="Preview" style={{ width: devW ?? "100%", maxWidth: "100%" }} className={frameCls} />
                        ) : (
                          <div className="mx-auto mt-10 max-w-xs space-y-3 text-center text-xs text-muted">
                            <p>{err || "Nothing to show yet. Ask the agent in the chat to build your app — it appears here as soon as it is finished."}</p>
                            {page?.hasPackage && <button onClick={() => { setMode("live"); startLive(); }} className="rounded-md border border-line px-3 py-1.5 text-ink hover:bg-panel2">This looks like an app — start the live server</button>}
                          </div>
                        )
                      ) : live.state === "ready" && live.url ? (
                        <iframe key={live.url} src={live.url} sandbox="allow-scripts allow-forms allow-popups allow-same-origin" title="Live preview" style={{ width: devW ?? "100%", maxWidth: "100%" }} className={frameCls} />
                      ) : (
                        <div className="mx-auto mt-10 max-w-sm space-y-2 text-center text-xs text-muted">
                          <p>{live.state === "starting" ? "Starting the dev server… the first start can take a minute (it installs packages)." : live.state === "failed" ? "The server did not start. Last output:" : "Runs your project on port 3000 inside the computer: Next.js, Vite, React, Vue, Flask, FastAPI, Django, Laravel, Rails, PHP, Go, Spring and more (it can sit in a subfolder)."}</p>
                          {live.log && <pre className="max-h-48 overflow-auto whitespace-pre-wrap rounded bg-black/30 p-2 text-left font-mono text-[10px] text-faint">{live.log}</pre>}
                          {live.state === "idle" && <button onClick={startLive} className="rounded-md bg-white px-3 py-1.5 font-medium text-bg">Start live server</button>}
                        </div>
                      )}
                    </div>
                  </div>
                )}
                {sandboxId && tab === "files" && (
                  <div className="flex h-full flex-col">
                    <div className="max-h-[40%] overflow-y-auto border-b border-line p-2">
                      {tree.length === 0 && <p className="p-2 text-xs text-faint">No files yet.</p>}
                      {tree.map((f) => <button key={f} onClick={() => openFile(f)} style={{ paddingLeft: 6 + (f.split("/").length - 1) * 10 }} className={`flex w-full items-center gap-1.5 rounded py-1 pr-2 text-left font-mono text-[11px] hover:bg-panel2 ${file?.path === f ? "bg-panel2 text-gold" : "text-muted"}`}><FileIcon size={11} />{f}</button>)}
                    </div>
                    {file && (
                      <div className="relative min-h-0 flex-1">
                        <button onClick={async () => { try { await navigator.clipboard.writeText(file.content); setCopiedCode(true); setTimeout(() => setCopiedCode(false), 1500); } catch { /* clipboard blocked */ } }} className="absolute right-2 top-2 z-10 flex items-center gap-1 rounded-md bg-black/60 px-2 py-1 text-[10px] text-white hover:bg-black/80"><Copy size={11} />{copiedCode ? "Copied" : "Copy"}</button>
                        <pre className="h-full overflow-auto p-3 font-mono text-[11px] leading-relaxed text-ink">{file.content}</pre>
                      </div>
                    )}
                  </div>
                )}
                {sandboxId && tab === "terminal" && (
                  <div className="h-full space-y-3 overflow-y-auto p-3 font-mono text-[11px] text-muted">
                    {term.length === 0 && <p className="text-faint">Command output appears here.</p>}
                    {term.slice(-30).map((e, i) => <pre key={i} className="whitespace-pre-wrap break-words">{e.text}</pre>)}
                  </div>
                )}
                {sandboxId && tab === "checkpoints" && (
                  <div className="h-full overflow-y-auto p-3">
                    <div className="mb-3 flex items-center gap-3">
                      <button onClick={zip} className="flex items-center gap-1.5 rounded-md border border-line px-3 py-1.5 text-xs text-ink hover:bg-panel2"><Download size={12} /> Create zip</button>
                      {zipUrl && <a href={zipUrl} className="text-xs text-gold underline">Download project.zip</a>}
                    </div>
                    {checks.length === 0 && <p className="text-xs text-faint">Every change the agent makes is saved as a version. Restore any of them with one tap.</p>}
                    {checks.map((c, i) => (
                      <div key={c.sha} className="flex items-center gap-2 border-b border-line py-2 text-xs">
                        <span className="w-8 shrink-0 font-semibold text-gold">v{checks.length - i}</span><span className="min-w-0 flex-1 truncate text-ink">{c.msg}</span><span className="text-faint">{c.when}</span>
                        <span className="font-mono text-[10px] text-faint">{c.sha}</span>
                        {i === 0 ? <span className="rounded bg-panel2 px-1.5 py-0.5 text-[10px] text-muted">current</span> : <button onClick={() => restore(c.sha)} title="Restore this version" className="text-muted hover:text-ink"><RotateCcw size={13} /></button>}
                      </div>
                    ))}
                  </div>
                )}
                {tab === "repo" && wsId !== chatId && (
                  <div className="h-full space-y-2 overflow-y-auto p-3 text-xs text-muted">
                    <p>GitHub clone and push work on this chat&apos;s main app (~/work/{chatId}). Open that app from the Apps list.</p>
                  </div>
                )}
                {tab === "repo" && wsId === chatId && (
                  <div className="h-full space-y-3 overflow-y-auto p-3 text-xs">
                    <p className={repo ? "text-avatar-teal" : "text-muted"}>{repo ? `Cloned here: ${repo.owner}/${repo.name} · branch ${repo.branch}` : "No repository is cloned in this workspace yet."}</p>

                    <div className="space-y-2 rounded-lg border border-line p-3">
                      <p className="font-medium text-ink">Clone a GitHub repository</p>
                      <input className={inp} placeholder="owner/name or https://github.com/owner/name" value={repoIn} onChange={(e) => setRepoIn(e.target.value)} />
                      <input className={inp} placeholder="Branch (optional)" value={repoBranch} onChange={(e) => setRepoBranch(e.target.value)} />
                      <button onClick={doClone} disabled={!repoIn.trim() || repoBusy !== null} className="rounded-md bg-white px-3 py-1.5 font-medium text-bg disabled:opacity-40">{repoBusy === "clone" ? "Cloning…" : "Clone into this workspace"}</button>
                      <p className="text-[11px] leading-relaxed text-faint">Private repos use the GitHub token from Connectors. An older workspace is kept as a backup folder. The files show up under Files, and the agent can work on them.</p>
                    </div>

                    <div className="space-y-2 rounded-lg border border-line p-3">
                      <p className="font-medium text-ink">Push all changes</p>
                      <input className={inp} placeholder="Commit message (optional)" value={pushMsg} onChange={(e) => setPushMsg(e.target.value)} />
                      <label className="flex items-center gap-2 text-muted"><input type="checkbox" checked={pushDirect} onChange={(e) => setPushDirect(e.target.checked)} /> Push straight to the current branch (even main). Default: a new branch venus/changes-…</label>
                      <div className="flex gap-2">
                        <button onClick={doPush} disabled={!repo || repoBusy !== null} className="rounded-md bg-white px-3 py-1.5 font-medium text-bg disabled:opacity-40">{repoBusy === "push" ? "Pushing…" : "Push all changes"}</button>
                        <button onClick={doStatus} disabled={!repo || repoBusy !== null} className="rounded-md border border-line px-3 py-1.5 text-ink hover:bg-panel2 disabled:opacity-40">{repoBusy === "status" ? "Checking…" : "Status"}</button>
                      </div>
                    </div>

                    {repoOut && (
                      <div className={`rounded-lg border p-3 ${repoOut.ok ? "border-avatar-teal/40 text-ink" : "border-red-900/60 bg-red-950/30 text-red-200"}`}>
                        <p className="whitespace-pre-wrap break-words">{repoOut.text}</p>
                        {repoOut.links?.map((l) => <a key={l.href} href={l.href} target="_blank" rel="noreferrer" className="mt-1 block text-gold underline">{l.label}</a>)}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </aside>
          </>
        )}
      </main>

      {/* phone: switch between projects, the work and the preview */}
      <nav aria-label="App panels" className="flex shrink-0 border-t border-line bg-panel pb-[max(0.25rem,var(--sab))] md:hidden">
        {([
          ["work", "Work", <Terminal key="w" size={19} />],
          ["side", "Preview", <Eye key="s" size={19} />],
        ] as const).map(([k, label, ic]) => (
          <button key={k} type="button" onClick={() => setMview(k)} aria-pressed={mview === k} className={`flex flex-1 flex-col items-center gap-0.5 py-2 text-[11px] ${mview === k ? "text-gold" : "text-muted"}`}>
            {ic}{label}
          </button>
        ))}
      </nav>
    </div>
  );
}
