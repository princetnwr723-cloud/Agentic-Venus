// Browser side of the auto-repair. No React here (see components/autorepair/AutoRepair.tsx).
//   1. a fetch wrapper: temporary API failures are retried silently (reads and "too many requests"), and every failure that is
//      still there afterwards becomes an item in the failure list, so the Fix it button can show up anywhere in the app
//   2. a global catcher for crashes (window errors) with a silent reload for "app updated" errors
//   3. requestFix(): asks /api/fix, then carries out what the server could not do from there (refresh login, retry, reload)
import { backoff, diagnose, scrub, signature } from "./core.ts";
import { friendlyErrorText } from "../friendly-error.ts";

export type FailureKind = "tool" | "http" | "run" | "chat" | "render";
export type FixState = "open" | "fixing" | "fixed" | "needs_you" | "approval" | "gave_up";
export type ClientAction =
  | { kind: "refresh_session" } | { kind: "retry_request"; afterMs: number } | { kind: "reload" } | { kind: "clear_cache" }
  | { kind: "reconnect"; label: string } | { kind: "add_key" } | { kind: "add_credit"; label: string } | { kind: "wait"; label: string };

export type Failure = {
  id: string; sig: string; kind: FailureKind; title: string; detail: string; at: number; chatId?: string;
  tool?: { name: string; args: Record<string, unknown>; text: string };
  run?: { runId: string };
  http?: { url: string; method: string; status: number; text: string };
  render?: { message: string; stack: string };
  /** replays the original request (only set when that is safe) */
  replay?: () => Promise<Response>;
  state: FixState; message?: string; steps?: string[];
  approval?: { repairId: string; summary: string };
  action?: ClientAction;
  followUp?: string;
};

export type FixResponse = {
  ok: boolean; status: "fixed" | "needs_you" | "approval" | "client" | "resend" | "gave_up"; message: string; steps: string[];
  result?: string; approval?: { repairId: string; summary: string }; action?: ClientAction; followUp?: string;
};
export type ModelCtx = { provider?: string; model?: string; apiKey?: string };

// ---------- the failure list (a tiny store: React reads it with useSyncExternalStore) ----------
let list: Failure[] = [];
const subs = new Set<() => void>();
const emit = () => { list = [...list]; subs.forEach((f) => f()); };
export const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
export const getFailures = () => list;
export const metrics = { silentRetries: 0, silentHealed: 0 };

const MAX_LIST = 8;
export function report(f: Omit<Failure, "id" | "sig" | "at" | "state" | "title" | "detail"> & { title?: string; detail?: string }): Failure | null {
  const text = f.tool?.text ?? f.http?.text ?? f.render?.message ?? f.message ?? "";
  const where = f.tool?.name ?? f.http?.url.replace(/\?.*$/, "") ?? f.kind;
  const sig = signature(f.kind, where, text);
  const now = Date.now();
  const dup = list.find((x) => x.sig === sig && (x.state === "open" || x.state === "fixing" || now - x.at < 20_000));
  if (dup) return null;
  const d = diagnose(text);
  if (d.category === "pc_off") return null; // asleep computer is a calm status with a Wake button, never an error card
  if (d.category === "hydration" || d.category === "chunk") { void recoverApp(); return null; } // self-heal silently, no scary card
  const item: Failure = { ...f, id: "x" + now.toString(36) + Math.random().toString(36).slice(2, 5), sig, at: now, state: "open", title: friendlyErrorText(f.title ?? d.summary), detail: f.detail ?? scrub(text, 240) };
  list = [item, ...list].slice(0, MAX_LIST);
  emit();
  return item;
}
export function patch(id: string, p: Partial<Failure>) { list = list.map((x) => (x.id === id ? { ...x, ...p } : x)); emit(); }
export function dismiss(id: string) { list = list.filter((x) => x.id !== id); emit(); }

// ---------- 1) the fetch wrapper ----------
const SKIP = /^\/api\/(fix|vault|native-auth|billing|voice\/(rt|web|tts|realtime)|chat\/stream)/;
const TOOLISH = /^\/api\/(tools|venus|code|team|missions|browser|deploy|decks|routines|watchers|business|channels|meetings|runner|marketplace|skills)/;
const RETRY_STATUS = new Set([408, 425, 429, 502, 503, 504]);
const REPORT_STATUS = (s: number) => s >= 500 || s === 408 || s === 429;
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function waitOnline(ms: number): Promise<boolean> {
  if (typeof navigator === "undefined" || navigator.onLine) return Promise.resolve(true);
  return new Promise((resolve) => {
    const done = (v: boolean) => { window.removeEventListener("online", on); clearTimeout(t); resolve(v); };
    const on = () => done(true);
    const t = setTimeout(() => done(false), ms);
    window.addEventListener("online", on);
  });
}

const urlOf = (i: RequestInfo | URL) => (typeof i === "string" ? i : i instanceof URL ? i.href : i.url);
const retryAfterMs = (res: Response) => { const h = Number(res.headers.get("retry-after")); return Number.isFinite(h) && h > 0 ? h * 1000 : undefined; };

let installed = false;
export function installAutoRepair(): () => void {
  if (installed || typeof window === "undefined") return () => {};
  installed = true;
  const base = window.fetch.bind(window);

  window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    let path = "";
    try { const u = new URL(urlOf(input), window.location.origin); if (u.origin === window.location.origin) path = u.pathname; } catch { /* not a normal url */ }
    if (!path.startsWith("/api/") || SKIP.test(path)) return base(input, init);

    const method = String(init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
    const safe = method === "GET" || method === "HEAD";
    const replayable = !(input instanceof Request) && (init?.body === undefined || init?.body === null || typeof init.body === "string");
    const send = () => base(input, init);
    const url = urlOf(input);
    let sentBody: Record<string, any> | null = null;
    try { if (typeof init?.body === "string") sentBody = JSON.parse(init.body); } catch { sentBody = null; }

    for (let attempt = 0; ; attempt++) {
      if (init?.signal?.aborted) return send();
      let res: Response;
      try {
        res = await send();
      } catch (e) {
        if ((e as { name?: string })?.name === "AbortError") throw e;
        const offline = typeof navigator !== "undefined" && !navigator.onLine;
        const may = (safe || offline) && replayable && attempt < (safe ? 3 : 2);
        if (may) {
          metrics.silentRetries++;
          if (offline) { if (!(await waitOnline(15_000))) continue; } else await sleep(backoff(attempt));
          continue;
        }
        report({ kind: "http", http: { url, method, status: 0, text: "fetch failed: the connection dropped" }, ...(safe ? { replay: send } : {}) });
        throw e;
      }

      if (res.ok) {
        if (attempt > 0) metrics.silentHealed++;
        void inspectOk(res, path, method, url, sentBody, send, safe);
        return res;
      }
      const may = replayable && attempt < 3 && RETRY_STATUS.has(res.status) && (safe || res.status === 429);
      if (may) { metrics.silentRetries++; await sleep(backoff(attempt, retryAfterMs(res))); continue; }
      if (REPORT_STATUS(res.status)) {
        let text = "";
        try { const j = await res.clone().json(); text = String(j?.error ?? j?.text ?? j?.message ?? ""); } catch { /* not json */ }
        report({ kind: "http", http: { url, method, status: res.status, text: text || `HTTP ${res.status}` }, ...(replayable && (safe || RETRY_STATUS.has(res.status)) ? { replay: send } : {}) });
      }
      return res;
    }
  };

  // ---------- 2) crashes ----------
  const IGNORE = /ResizeObserver loop|AbortError|The operation was aborted|NetworkError when attempting to fetch resource|Script error|Non-Error promise rejection|cancel/i;
  const onError = (e: ErrorEvent) => {
    const msg = String(e.error?.message ?? e.message ?? "");
    if (!msg || IGNORE.test(msg)) return;
    const cat = diagnose(msg).category;
    if (cat === "chunk" || cat === "hydration") { void recoverApp(); return; }
    if (cat === "pc_off") return;
    report({ kind: "render", render: { message: msg, stack: String(e.error?.stack ?? "") } });
  };
  const onRejection = (e: PromiseRejectionEvent) => {
    const r = e.reason;
    const msg = String(r?.message ?? r ?? "");
    if (!msg || IGNORE.test(msg) || /failed to fetch|load failed|fetch failed/i.test(msg)) return; // the fetch wrapper already reported those
    const cat = diagnose(msg).category;
    if (cat === "chunk" || cat === "hydration") { void recoverApp(); return; }
    if (cat === "pc_off") return;
    if (r instanceof Error) report({ kind: "render", render: { message: msg, stack: String(r.stack ?? "") } });
  };
  window.addEventListener("error", onError);
  window.addEventListener("unhandledrejection", onRejection);
  return () => { window.removeEventListener("error", onError); window.removeEventListener("unhandledrejection", onRejection); };
}

/** An "app was updated" error fixes itself with one reload (never in a loop). */
export function silentReload(): void {
  try {
    const k = "av:repair:reloaded", last = Number(sessionStorage.getItem(k) || 0);
    if (Date.now() - last < 60_000) return;
    sessionStorage.setItem(k, String(Date.now()));
  } catch { /* storage blocked: reload once anyway */ }
  window.location.reload();
}

/**
 * The Fix-it recovery that actually recovers: clear the temporary data that can
 * poison a render (service-worker caches, session state, cached chat lists),
 * keep the sign-in and the owner's settings/keys, then reload once.
 * Loop guard: if we already recovered in the last minute, do nothing more —
 * the calm card stays and the owner chooses.
 */
export async function recoverApp(): Promise<boolean> {
  try {
    const k = "av:repair:recovered", last = Number(sessionStorage.getItem(k) || 0);
    if (Date.now() - last < 60_000) return false;
    sessionStorage.setItem(k, String(Date.now()));
  } catch { /* storage blocked: still try once */ }
  try {
    for (const key of Object.keys(localStorage)) {
      if (/^av:(chats-cache|chat-cache|draft-cache|repair)/.test(key)) localStorage.removeItem(key);
    }
  } catch { /* blocked */ }
  try { if ("caches" in window) for (const k of await caches.keys()) await caches.delete(k); } catch { /* blocked */ }
  try {
    const keep = sessionStorage.getItem("av:repair:recovered");
    sessionStorage.clear();
    if (keep) sessionStorage.setItem("av:repair:recovered", keep);
  } catch { /* blocked */ }
  window.location.reload();
  return true;
}

/** A tool call that answered 200 {ok:false}: the most common way a tool failure reaches the screen. */
async function inspectOk(res: Response, path: string, method: string, url: string, sent: Record<string, any> | null, replay: () => Promise<Response>, safe: boolean) {
  try {
    if (!TOOLISH.test(path) || !(res.headers.get("content-type") ?? "").includes("application/json")) return;
    const len = Number(res.headers.get("content-length") ?? 0);
    if (len > 300_000) return;
    const j = await res.clone().json();
    if (!j || j.ok !== false || j.needsApproval || j.latched) return;
    const text = String(j.text ?? j.error ?? j.message ?? "");
    if (!text || diagnose(text).category === "approval") return;
    if (path === "/api/tools" && sent?.action === "call" && typeof sent.name === "string") {
      report({ kind: "tool", chatId: String(sent.chatId ?? ""), tool: { name: sent.name, args: (sent.args && typeof sent.args === "object" ? sent.args : {}) as Record<string, unknown>, text } });
    } else {
      report({ kind: "http", http: { url, method, status: res.status, text }, ...(safe ? { replay } : {}) });
    }
  } catch { /* an unreadable body is not a failure we can describe */ }
}

// ---------- 3) the repair request ----------
export async function requestFix(f: Failure, m: ModelCtx): Promise<FixResponse> {
  const body: Record<string, unknown> = {
    action: "fix", kind: f.kind, chatId: f.chatId ?? "",
    ...(f.tool ? { tool: f.tool } : {}), ...(f.run ? { run: f.run } : {}),
    ...(f.http ? { http: { ...f.http, text: scrub(f.http.text, 600) } } : {}), ...(f.render ? { render: { message: scrub(f.render.message, 300), stack: scrub(f.render.stack, 300) } } : {}),
    ...(m.provider && m.model && m.apiKey ? { provider: m.provider, model: m.model, apiKey: m.apiKey } : {}),
  };
  try {
    const res = await window.fetch("/api/fix", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const j = (await res.json().catch(() => null)) as FixResponse | null;
    if (j && j.status) return j;
    return { ok: false, status: "gave_up", message: "The repair service did not answer. Try again in a moment.", steps: [] };
  } catch {
    return { ok: false, status: "gave_up", message: "No connection to the repair service. Check your internet and press Fix it again.", steps: [] };
  }
}

export async function approveRepair(repairId: string): Promise<FixResponse> {
  try {
    const res = await window.fetch("/api/fix", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "approve", repairId }) });
    const j = (await res.json().catch(() => null)) as FixResponse | null;
    return j && j.status ? j : { ok: false, status: "gave_up", message: "The repair expired. Press Fix it again.", steps: [] };
  } catch { return { ok: false, status: "gave_up", message: "No connection. Try again.", steps: [] }; }
}

/** Does what only the browser can do. Returns a short line for the card, or null when nothing was done. */
export async function runClientAction(f: Failure, a: ClientAction, refreshToken: () => Promise<void>): Promise<{ ok: boolean; message: string } | null> {
  switch (a.kind) {
    case "refresh_session": {
      try { await refreshToken(); } catch { return { ok: false, message: "Please sign in again." }; }
      if (f.replay) { const r = await f.replay().catch(() => null); if (r?.ok) return { ok: true, message: "Signed in again and the request worked." }; }
      return { ok: true, message: "Your session was refreshed." };
    }
    case "retry_request": {
      if (!f.replay) return null;
      await sleep(Math.min(a.afterMs, 10_000));
      for (let i = 0; i < 3; i++) {
        const r = await f.replay().catch(() => null);
        if (r?.ok) { window.dispatchEvent(new CustomEvent("av:repaired", { detail: { url: f.http?.url } })); return { ok: true, message: "It works again." }; }
        await sleep(backoff(i + 1));
      }
      return { ok: false, message: "The service is still not answering. Try again in a minute." };
    }
    case "clear_cache": {
      try { sessionStorage.clear(); } catch { /* blocked */ }
      try { if ("caches" in window) for (const k of await caches.keys()) await caches.delete(k); } catch { /* blocked */ }
      return { ok: true, message: "Temporary data cleared." };
    }
    case "reload": window.location.reload(); return { ok: true, message: "Reloading…" };
    default: return null;
  }
}
