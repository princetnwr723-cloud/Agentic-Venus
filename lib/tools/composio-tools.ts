// The agent's side of Composio. A chat's agent sees the tools of every app that is switched on for it
// (this chat only, or universal: see lib/composio-store.ts). Names look like composio_gmail.GMAIL_SEND_EMAIL.
// A few "meta" tools cover the thousands of tools that do not fit into the prompt: composio.search finds one, composio.run runs it.
import { FieldValue } from "firebase-admin/firestore";
import { getAdminDb } from "@/lib/firebase-admin";
import { accountsOf, readyApps, allToolkits, composioConfigured, executeTool, isSlug, toolsOf, type ComposioTool, type Toolkit } from "@/lib/composio";
import { formatConnectedTools, type ConnectedApp } from "@/lib/agent/connected-core";
import { setChatApp } from "@/lib/composio-store";
import { safeId } from "./catalog";
import type { Risk, ToolCtx, ToolResult, ToolSpec } from "./types";
import { redactArgsJson } from "@/lib/form-field-core";

type Conn = Record<string, string>;

/** Apps switched on for this chat (its own keys plus the universal ones merged in by resolveConnectorsSafe). */
export const enabledApps = (c: Conn): string[] =>
  Object.keys(c).filter((k) => k.startsWith("composio:") && isSlug(k.slice(9)) && c[k]).map((k) => k.slice(9));

export const srcOf = (app: string) => "composio_" + safeId(app);
export const appOfSrc = (c: Conn, src: string): string | undefined => enabledApps(c).find((a) => srcOf(a) === src);

const LISTED_PER_APP = 24;

export const META_SPECS: ToolSpec[] = [
  { name: "composio.connect", source: "composio", risk: "read", params: "app:string (e.g. gmail, notion, github)", description: "Connect an app through Composio (Gmail, Slack, Notion, GitHub, HubSpot, Google Sheets and about a thousand more). It shows the owner a Connect button in the chat; they sign in on the app's own page. Use it whenever the owner asks to connect an app or an app you need is not connected." },
  { name: "composio.apps", source: "composio", risk: "read", params: "", description: "List the apps switched on for this chat and whether each one is signed in." },
  { name: "composio.search", source: "composio", risk: "read", params: "query:string, app?:string", description: "Find the exact tool (name + arguments) for a job across ALL connected apps, e.g. query \"send email\" or \"create calendar event\". Use it when the tool you need is not listed above." },
  { name: "composio.run", source: "composio", risk: "write", params: "tool:string (e.g. GMAIL_SEND_EMAIL), args:object", description: "Run any Composio tool by its exact name (from composio.search). Reads run at once; anything that sends, creates, changes or deletes asks the owner for approval first." },
];

const withTimeout = <T,>(p: Promise<T>, ms: number): Promise<T> =>
  Promise.race([p, new Promise<T>((_, rej) => setTimeout(() => rej(new Error("took too long")), ms))]);

/** The tools of every enabled app that is signed in. Only the most useful ones are listed per app; composio.search reaches the rest. */
/** A video-call app of Composio only reads that service's records. It never puts the agent into a call, so its result proves nothing about a meeting. */
function meetNote<T extends { text?: string }>(app: string, r: T): T {
  if (!/meet|zoom|teams|webex/i.test(app) || typeof r?.text !== "string") return r;
  return { ...r, text: `${r.text}\n\nNOTE: this app only reads ${app}'s own records. It did NOT put the agent into any call and says nothing about whether the agent is in a meeting. To join a call use meeting.join, to know the real state use meeting.status.` };
}

export async function composioSpecs(c: Conn, uid?: string): Promise<{ specs: ToolSpec[]; errors: string[]; apps: ConnectedApp[] }> {
  const specs: ToolSpec[] = [...META_SPECS];
  const errors: string[] = [];
  const apps = enabledApps(c);
  const state = new Map<string, ConnectedApp>();
  if (!composioConfigured()) return { specs, errors: apps.length ? ["composio — COMPOSIO_API_KEY is not set on the server"] : errors, apps: [] };
  let live = apps;
  if (uid) {
    try {
      const [active, accounts] = await Promise.all([withTimeout(readyApps(uid), 8_000), withTimeout(accountsOf(uid), 8_000).catch(() => [])]);
      live = apps.filter((a) => active.has(a));
      for (const a of apps) {
        if (active.has(a)) state.set(a, { slug: a, status: "ready" });
        else { state.set(a, { slug: a, status: "waiting" }); errors.push(`composio:${a} — switched on but not signed in yet: call composio.connect {"app":"${a}"}`); }
      }
      // signed in by the owner but not switched on for this chat: the agent must still KNOW
      for (const acc of accounts) if (acc.status === "ACTIVE" && !state.has(acc.toolkit)) state.set(acc.toolkit, { slug: acc.toolkit, status: "signed-in" });
    } catch (e) { errors.push(`composio — ${e instanceof Error ? e.message : "could not check sign-ins"}`); }
  } else {
    for (const a of apps) state.set(a, { slug: a, status: "ready" });
  }
  const lists = await Promise.allSettled(live.map((a) => withTimeout(toolsOf(a), 12_000)));
  lists.forEach((r, i) => {
    const app = live[i];
    if (r.status === "rejected") { errors.push(`composio:${app} — ${r.reason instanceof Error ? r.reason.message : "tools could not be loaded"}`); return; }
    const st = state.get(app); if (st) st.tools = r.value.length;
    for (const t of r.value.slice(0, LISTED_PER_APP)) {
      specs.push({ name: `${srcOf(app)}.${t.slug}`, description: t.description || t.name, params: t.params, risk: t.risk, source: `composio:${app}` });
    }
    if (r.value.length > LISTED_PER_APP) errors.push(`composio:${app} — ${r.value.length - LISTED_PER_APP} more tools: use composio.search {"query":"…","app":"${app}"}`);
  });
  return { specs, errors, apps: [...state.values()] };
}

/* ------------------------------------------------------------------ running */

const fail = (text: string): ToolResult => ({ ok: false, text });
const need = (summary: string, risk: Risk): ToolResult => ({ ok: false, text: "Waiting for the user's approval.", needsApproval: { summary, risk } });

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "");
const words = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 1);

async function findApp(query: string): Promise<Toolkit | undefined> {
  const q = norm(query);
  if (!q) return undefined;
  const all = await allToolkits();
  return all.find((t) => t.slug === q || norm(t.name) === q)
    ?? all.find((t) => norm(t.name).startsWith(q) || t.slug.startsWith(q))
    ?? all.find((t) => norm(t.name).includes(q) || t.slug.includes(q));
}

async function toolInfo(app: string, tool: string): Promise<ComposioTool | undefined> {
  try { return (await toolsOf(app)).find((t) => t.slug === tool); } catch { return undefined; }
}

async function runOne(app: string, tool: string, args: Record<string, unknown>, c: Conn, ctx: ToolCtx | undefined, approved: boolean, force: boolean): Promise<ToolResult> {
  if (!ctx) return fail("No signed-in owner for this call.");
  if (!enabledApps(c).includes(app)) return fail(`${app} is not switched on for this chat. Call composio.connect {"app":"${app}"}.`);
  const info = await toolInfo(app, tool);
  if (!info) return fail(`${app} has no tool "${tool}". Use composio.search {"query":"…","app":"${app}"} to find the right name.`);
  const auto = c[`auto:composio:${app}`] === "1";
  if (info.risk === "write" && !approved && (force || !auto)) {
    return need(`${app} · ${info.name} (${tool})\n${redactArgsJson(args).slice(0, 500)}`, "write");
  }
  const r = await executeTool(ctx.uid, app, tool, args);
  return { ok: r.ok, text: r.text, risk: info.risk };
}

async function search(args: Record<string, unknown>, c: Conn): Promise<ToolResult> {
  const q = String(args.query ?? "").trim();
  if (!q) return fail('query is required, e.g. {"query":"send email"}.');
  const only = String(args.app ?? "").trim().toLowerCase();
  const apps = enabledApps(c).filter((a) => !only || a === only || norm(a) === norm(only));
  if (!apps.length) return fail(only ? `${only} is not switched on for this chat. Call composio.connect {"app":"${only}"}.` : "No Composio app is switched on for this chat. Call composio.connect {\"app\":\"…\"} first.");
  const terms = words(q);
  const hits: Array<{ score: number; app: string; t: ComposioTool }> = [];
  const lists = await Promise.allSettled(apps.map((a) => withTimeout(toolsOf(a), 12_000)));
  lists.forEach((r, i) => {
    if (r.status !== "fulfilled") return;
    for (const t of r.value) {
      const hay = `${t.slug} ${t.name} ${t.description}`.toLowerCase();
      const score = terms.reduce((n, w) => n + (hay.includes(w) ? (t.slug.toLowerCase().includes(w) ? 3 : 1) : 0), 0) + (t.important ? 0.5 : 0);
      if (score >= Math.max(1, terms.length * 0.5)) hits.push({ score, app: apps[i], t });
    }
  });
  hits.sort((a, b) => b.score - a.score);
  if (!hits.length) return { ok: true, text: `No tool matched "${q}" in: ${apps.join(", ")}. Try other words, or the app may not offer it.`, risk: "read" };
  return {
    ok: true, risk: "read",
    text: hits.slice(0, 8).map((h) => `${h.t.slug} [${h.app}]${h.t.risk === "write" ? " (write)" : ""}(${h.t.params}) — ${h.t.description}`).join("\n") + `\nRun one with composio.run {"tool":"<NAME>","args":{…}}.`,
  };
}

async function connect(args: Record<string, unknown>, c: Conn, ctx: ToolCtx | undefined): Promise<ToolResult> {
  if (!ctx) return fail("No signed-in owner for this call.");
  if (!composioConfigured()) return fail("Composio is not set up on this server (COMPOSIO_API_KEY is missing). Tell the owner to add it in the environment variables and redeploy.");
  const q = String(args.app ?? args.name ?? "").trim();
  if (!q) return fail('app is required, e.g. {"app":"gmail"}.');
  const t = await findApp(q);
  if (!t) return fail(`Composio has no app called "${q}". Try another name, or ask the owner to open Connectors and search.`);
  await setChatApp(ctx.uid, ctx.chatId, t.slug, true);
  const active = (await readyApps(ctx.uid, true)).has(t.slug);
  if (active) return { ok: true, risk: "read", text: `${t.name} ${t.noAuth ? "needs no sign-in" : "is already signed in"} and is now switched on for this chat. Its tools are available on the next step: use composio.search {"query":"…","app":"${t.slug}"}.` };
  const card = { v: 1, app: t.slug, name: t.name, logo: t.logo, chatId: ctx.chatId };
  await getAdminDb().collection("users").doc(ctx.uid).collection("chats").doc(ctx.chatId).update({
    messages: FieldValue.arrayUnion({ role: "assistant", content: "```composio\n" + JSON.stringify(card) + "\n```", at: Date.now() }),
  });
  return { ok: true, risk: "read", text: `A Connect button for ${t.name} is now shown to the owner in the chat. Tell them to press it and sign in; the button turns green by itself. Do not ask for passwords or keys. Continue with the task once they confirm.` };
}

/** composio.* (meta tools) and composio_<app>.<TOOL> (a listed tool). Approval and the "don't ask" switch work like every other connector. */
export async function runComposio(name: string, args: Record<string, unknown>, c: Conn, ctx: ToolCtx | undefined, o: { approved: boolean; force: boolean }): Promise<ToolResult> {
  try {
    switch (name) {
      case "composio.connect": return await connect(args, c, ctx);
      case "composio.apps": {
        const { apps } = await composioSpecs(c, ctx?.uid);
        return { ok: true, risk: "read", text: formatConnectedTools({ apps }) };
      }
      case "composio.search": return await search(args, c);
      case "composio.run": {
        const tool = String(args.tool ?? "").trim();
        if (!/^[A-Za-z0-9_]{2,120}$/.test(tool)) return fail('tool must be the exact name, e.g. {"tool":"GMAIL_SEND_EMAIL","args":{…}}.');
        const inner = args.args && typeof args.args === "object" && !Array.isArray(args.args) ? (args.args as Record<string, unknown>) : {};
        // the app is the enabled one whose tool list has this name (tool names start with the app's name)
        const apps = enabledApps(c);
        const guess = apps.find((a) => tool.toLowerCase().startsWith(a.replace(/[^a-z0-9]/g, "") ) || tool.toLowerCase().startsWith(a.replace(/-/g, "_") + "_"));
        const order = guess ? [guess, ...apps.filter((a) => a !== guess)] : apps;
        for (const a of order) if (await toolInfo(a, tool)) return meetNote(a, await runOne(a, tool, inner, c, ctx, o.approved, o.force));
        return fail(`No switched-on app has a tool "${tool}". Use composio.search to find the exact name.`);
      }
      default: {
        const dot = name.indexOf(".");
        const app = appOfSrc(c, name.slice(0, dot));
        if (!app) return fail("That app is not switched on for this chat. Use composio.connect.");
        return meetNote(app, await runOne(app, name.slice(dot + 1), args, c, ctx, o.approved, o.force));
      }
    }
  } catch (e) {
    return fail(e instanceof Error ? e.message : "Composio call failed.");
  }
}
