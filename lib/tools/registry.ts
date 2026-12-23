import { FREE_TOOLS, type Def } from "./plugins";
import { IDENTITY_TOOLS } from "./identity";
import { VERIFY_TOOLS } from "./verify";
import { META_TOOLS, PACK_MAP, isExternalPack, resolveAlias, runPackTool, suggest } from "./pack";
import { VOICE_TOOLS } from "./voice";
import { CHANNEL_TOOLS, NOTIFY_TOOLS } from "./channels";
import { MISSION_TOOLS } from "./mission";
import { MEETING_TOOLS } from "./meetings";
import { ROUTINE_TOOLS } from "./routine";
import { LEARNING_TOOLS } from "./learning";
import { REPO_TOOLS } from "./repo";
import { VISUAL_TOOLS } from "./visual";
import { PLAN_TOOLS } from "./plan";
import { VIDEO_TOOLS } from "./video";
import { REVERSE_TOOLS } from "./reverse";
import { ATTACHMENT_TOOLS } from "./attachments";
import { SHOP_TOOLS } from "./shop";
import { HANDOFF_TOOLS } from "./handoff";
import { EMAIL_TOOLS } from "./coworker-email";
import { SOCIAL_TOOLS, type SocialCred } from "./social";
import { SOCIAL_PROVIDERS } from "./oauth-catalog";
import { oauthAccess } from "./oauth-token";
import { cut } from "./net";
import { unpack } from "./catalog";
import { META_SPECS, composioSpecs, runComposio } from "./composio-tools";
import { wrapUntrusted } from "@/lib/shield";
import { redactArgsJson, redactSecretsInText } from "@/lib/form-field-core";
import { healedTool } from "@/lib/autorepair/server";
import type { Risk, ToolCtx, ToolResult, ToolSpec } from "./types";
import type { ConnectedApp } from "@/lib/agent/connected-core";

export type ConnectedInfo = { apps: ConnectedApp[]; other: string[]; builtin: string[] };

const OTHER_LABELS: Record<string, string> = {
  "oauth:google": "Google (Gmail, Calendar, Sheets, Drive)",
  "oauth:microsoft": "Microsoft 365 (Outlook, Calendar, OneDrive)",
  "oauth:slack": "Slack",
  "oauth:github_oauth": "GitHub",
  "oauth:youtube": "YouTube", "oauth:x": "X (Twitter)", "oauth:linkedin": "LinkedIn",
  "oauth:meta": "Facebook + Instagram", "oauth:threads": "Threads", "oauth:tiktok": "TikTok",
  "oauth:pinterest": "Pinterest", "oauth:reddit": "Reddit",
  identity: "your own agent email inbox",
  github: "GitHub (token)", notion: "Notion", telegram: "Telegram", whatsapp: "WhatsApp",
  sms: "SMS", slackbot: "Slack DM", email: "email sending", smtp: "email sending (SMTP)",
};

/** Non-Composio connections + built-in abilities, for the agent's connected-tools list. */
function connectedInfo(c: Conn, specs: ToolSpec[], apps: ConnectedApp[]): ConnectedInfo {
  const other: string[] = [];
  for (const k of Object.keys(c)) {
    if (!c[k] || k.startsWith("composio:") || k.startsWith("composio-off:") || k.startsWith("auto:")) continue;
    const label = OTHER_LABELS[k] ?? (k.startsWith("mcp:") ? `MCP server "${k.slice(4)}"` : k.startsWith("api:") ? `API "${k.slice(4)}"` : k.startsWith("oauth:") ? k.slice(6) : "");
    if (label && !other.includes(label)) other.push(label);
  }
  const has = (re: RegExp) => specs.some((t) => re.test(t.name));
  const builtin = [
    has(/^web\./) ? "web search + page reading" : "",
    has(/^browser\./) ? "cloud browser/computer" : "",
    has(/^file/) ? "files" : "",
    has(/^terminal\./) ? "cloud terminal" : "",
    has(/^meeting\./) ? "meeting join + notes" : "",
    has(/^routine\./) ? "routines" : "",
    has(/^shop\./) ? "shopping price compare" : "",
  ].filter(Boolean);
  return { apps, other, builtin };
}

type Conn = Record<string, string>;
// Connectors the owner adds are all Composio apps now (see lib/tools/composio-tools.ts). Only two kinds of built-in
// connection remain, because the server itself creates them: the agent's own inbox (identity) and the chat channels (bot.telegram / bot.slack ...).
const ALL: Record<string, Def[]> = {
  identity: IDENTITY_TOOLS,
  ...CHANNEL_TOOLS,
};
const ALL_FREE: Def[] = [...FREE_TOOLS, ...VERIFY_TOOLS, ...VOICE_TOOLS, ...NOTIFY_TOOLS, ...MISSION_TOOLS, ...MEETING_TOOLS, ...ROUTINE_TOOLS, ...LEARNING_TOOLS, ...REPO_TOOLS, ...VISUAL_TOOLS, ...PLAN_TOOLS, ...REVERSE_TOOLS, ...ATTACHMENT_TOOLS, ...VIDEO_TOOLS, ...SHOP_TOOLS, ...HANDOFF_TOOLS, ...EMAIL_TOOLS, ...SOCIAL_TOOLS, ...(META_TOOLS as unknown as Def[])];
/** "Unknown tool" with the closest real names, so the model fixes the name instead of giving up. */
const unknownTool = (name: string): ToolResult => {
  const near = suggest(name, 5);
  return { ok: false, text: `Unknown tool "${name}".${near.length ? ` Did you mean: ${near.join(", ")}?` : ""} Use tools.search {"query":"..."} to find the right one.` };
};

const toSpec = (d: Def, source: string): ToolSpec => ({ name: d.name, description: d.description, params: d.params, risk: d.risk, source });
const isAuto = (c: Conn, id: string) => c["auto:" + id] === "1";

/** Tools the agent can use in this chat: the built-in ones, plus every Composio app switched on for it (this chat or all chats). */
export async function buildCatalog(c: Conn, ctx?: ToolCtx): Promise<{ specs: ToolSpec[]; errors: string[]; connected: ConnectedInfo }> {
  const specs: ToolSpec[] = ALL_FREE.map((d) => toSpec(d, "free"));
  for (const [id, defs] of Object.entries(ALL)) if (c[id]) specs.push(...defs.map((d) => toSpec(d, id)));
  try {
    const r = await composioSpecs(c, ctx?.uid);
    const all = [...specs, ...r.specs];
    return { specs: all, errors: r.errors, connected: connectedInfo(c, all, r.apps) };
  } catch (e) {
    const all = [...specs, ...META_SPECS];
    return { specs: all, errors: [`composio — ${e instanceof Error ? e.message : "failed"}`], connected: connectedInfo(c, all, []) };
  }
}

/**
 * Everything that came from outside goes through the shield.
 * Exception: verify.* results are computed by OUR code (they contain no page text), so they stay plain and parseable.
 */
function good(text: string, source: string, risk: Risk, ok = true): ToolResult {
  if (source.startsWith("verify.")) return { ok, text: cut(text, 20000), flagged: [], risk };
  // Vmaps and shop.show answers end with a card block (up to ~9000 characters): a cut in the middle would break the card
  const w = wrapUntrusted(cut(text, /^(vmaps|shop|handoff)\./.test(source) ? 12000 : 6000), source);
  return { ok, text: w.text, flagged: w.flagged, risk };
}

const brief = (it: unknown): string => {
  if (!it || typeof it !== "object") return String(it).slice(0, 80);
  const o = it as Record<string, unknown>;
  const who = String(o.to ?? o.email ?? o.path ?? o.name ?? "").slice(0, 60);
  const what = String(o.subject ?? o.title ?? o.text ?? o.body ?? "").replace(/\s+/g, " ").slice(0, 70);
  return [who, what].filter(Boolean).join(" — ");
};

/** What the owner sees in the approval question. Batches list every recipient / file, not just the first 400 characters. */
function summarize(name: string, args: Record<string, unknown>): string {
  if (name === "terminal.run") return `Run this command on the cloud computer:\n${String(args.command ?? "").slice(0, 1000)}`;
  if (name.startsWith("social.")) {
    const where = Array.isArray(args.platforms) ? args.platforms.join(", ") : String(args.platforms ?? args.platform ?? "");
    const clip = (v: unknown, n: number) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n);
    const text = clip(args.caption ?? args.text ?? args.description ?? args.body, 300);
    return [
      `${name} → ${where || "?"}`,
      args.title ? `Title: ${clip(args.title, 100)}` : "",
      name === "social.post_video" ? `Video: ${args.video_id ? clip(args.video_id, 40) : "the newest finished video"}` : "",
      text ? `Text: ${text}` : "",
      args.link ? `Link: ${clip(args.link, 200)}` : "",
      args.to ? `To: ${clip(args.to, 80)}` : "",
      (args.post_id || args.url) && name === "social.comment" ? `On: ${clip(args.post_id ?? args.url, 200)}` : "",
      args.image_url ? `Picture: ${clip(args.image_url, 200)}` : "",
      args.subreddit ? `Subreddit: r/${clip(args.subreddit, 40)}` : "",
      name === "social.finish" ? "Completes a post that was still processing." : `Visibility: ${args.visibility ? clip(args.visibility, 20) : "public"}`,
    ].filter(Boolean).join("\n");
  }
  if (Array.isArray(args.items)) {
    const tpl = [args.subject ? `Subject: ${String(args.subject).slice(0, 100)}` : "", args.body ? `Text: ${String(args.body).replace(/\s+/g, " ").slice(0, 160)}` : ""].filter(Boolean).join("\n");
    return `${name} — ${args.items.length} item(s)${tpl ? "\n" + tpl : ""}\n` + args.items.slice(0, 12).map((it, i) => `${i + 1}. ${brief(it)}`).join("\n") + (args.items.length > 12 ? `\n… +${args.items.length - 12} more` : "");
  }
  if (Array.isArray(args.files) || Array.isArray(args.delete_paths)) {
    const files = Array.isArray(args.files) ? args.files.slice(0, 10).map((f) => String((f as { path?: unknown })?.path ?? "")).join(", ") : "";
    const dels = Array.isArray(args.delete_paths) ? args.delete_paths.slice(0, 10).join(", ") : "";
    return `${name} on ${String(args.repo ?? "")}${args.branch ? ` (branch ${String(args.branch)})` : ""}${args.new_branch ? ` (new branch ${String(args.new_branch)})` : ""}${files ? `\nFiles: ${files}` : ""}${dels ? `\nDelete: ${dels}` : ""}`;
  }
  if (name === "email.send") return `Send this email from your coworker's address?\nTo: ${String(args.to ?? "")}\nSubject: ${String(args.subject ?? "")}\n\n${String(args.body ?? "").slice(0, 900)}`;
  if (typeof args.to === "string") return `${name}\nTo: ${args.to}\nSubject: ${String(args.subject ?? "")}\n${String(args.body ?? args.text ?? "").slice(0, 200)}`;
  if (typeof args.path === "string" && typeof args.content === "string") return `${name}\nFile: ${args.path}${args.delete === true ? " (delete)" : ""}\n${String(args.content).slice(0, 200)}`;
  return `${name}\n${redactArgsJson(args).slice(0, 400)}`;
}

const ask = (name: string, args: Record<string, unknown>, risk: Risk): ToolResult => ({
  ok: false, text: "Waiting for the user's approval.",
  needsApproval: { summary: redactSecretsInText(summarize(name, args)), risk },
});

/**
 * The ONLY place tools run. A write action stops here until a human approved it.
 * approved=true is set by the UI/chat after a click or a YES, never by the model.
 * force=true means "this run saw injection-like content": auto-approve is ignored.
 */
async function callToolRaw(
  c: Conn, name: string, rawArgs: unknown, approved: boolean,
  opts: { force?: boolean; ctx?: ToolCtx } = {}
): Promise<ToolResult> {
  const args = (rawArgs && typeof rawArgs === "object" && !Array.isArray(rawArgs) ? rawArgs : {}) as Record<string, unknown>;
  name = resolveAlias(name); // pdf.create -> file.pdf, xlsx.create -> file.xlsx ...
  const dot = name.indexOf(".");
  if (dot < 1) return unknownTool(name);
  const src = name.slice(0, dot), tool = name.slice(dot + 1);
  const mustAsk = (risk: Risk, auto: boolean) => risk === "write" && !approved && (opts.force === true || !auto);

  // Composio: composio.connect / .search / .run and composio_<app>.<TOOL>. Reads run at once, writes wait for the owner's approval (inside runComposio).
  if (name.startsWith("composio.") || src.startsWith("composio_")) {
    const r = await runComposio(name, args, c, opts.ctx, { approved, force: opts.force === true });
    if (r.needsApproval || !r.text) return r;
    return good(r.text, name, r.risk ?? "read", r.ok);
  }

  // Tool Pack (1000+ built-in tools: text, math, dates, units, validation, CSV, leads, finance, web helpers ...). Never throws.
  if (PACK_MAP.has(name)) {
    const r = await runPackTool(name, args);
    if (!r) return unknownTool(name);
    if (!r.ok) return { ok: false, text: r.text, flagged: [], risk: "read" };
    return isExternalPack(name) ? good(r.text, name, "read") : { ok: true, text: cut(r.text, 20000), flagged: [], risk: "read" };
  }

  const free = ALL_FREE.find((t) => t.name === name);
  if (free && name.startsWith("social.")) {
    // social.* tools act with the owner's OAuth login per platform (Connectors → YouTube/X/Meta/...).
    // Tokens are resolved (and refreshed) here; a platform that is not connected is reported, never faked.
    if (mustAsk(free.risk, false)) return ask(name, args, "write");
    const cred: SocialCred = { tokens: {}, errors: {} };
    await Promise.all(SOCIAL_PROVIDERS.map(async (prov) => {
      const raw = c[`oauth:${prov.id}`];
      if (!raw) return;
      try { cred.tokens[prov.id] = await oauthAccess(prov, raw, opts.ctx); }
      catch (e) { cred.errors[prov.id] = e instanceof Error ? e.message : `${prov.label} login could not be read: press Reconnect in Connectors.`; }
    }));
    try { return good(await free.run(args, [JSON.stringify(cred)], opts.ctx), name, free.risk); }
    catch (e) { return { ok: false, text: e instanceof Error ? e.message : "Tool failed.", risk: free.risk }; }
  }
  if (free) {
    // mail.* honours the "don't ask before write actions" switch of any connected sender
    const autoMail = name.startsWith("mail.") && (isAuto(c, "smtp") || isAuto(c, "email"));
    if (mustAsk(free.risk, autoMail)) return ask(name, args, "write"); // voice.call, mission.start, repo.push ...: approved by a human
    try { return good(await free.run(args, [], opts.ctx), name, free.risk); }
    catch (e) { return { ok: false, text: e instanceof Error ? e.message : "Tool failed." }; }
  }

  const defs = ALL[src];
  if (defs) {
    const def = defs.find((d) => d.name === name);
    if (!def) return unknownTool(name);
    if (!c[src]) return { ok: false, text: `${src} is not connected for this chat (Connectors button).` };
    if (mustAsk(def.risk, isAuto(c, src))) return ask(name, args, "write");
    try { return good(await def.run(args, unpack(c[src]), opts.ctx), name, def.risk); }
    catch (e) { return { ok: false, text: e instanceof Error ? e.message : "Tool failed.", risk: def.risk }; }
  }

  return unknownTool(name);
}

/**
 * What everything calls (the agent, voice, missions, channels, the tools API). Same rules as callToolRaw, plus silent self-repair:
 * a wrong tool name, sloppy arguments or a busy service are fixed and run again before anyone sees an error. A write is never repeated
 * after an error that may have half-run (see lib/autorepair/heal.ts).
 */
export function callTool(
  c: Conn, name: string, rawArgs: unknown, approved: boolean,
  opts: { force?: boolean; ctx?: ToolCtx } = {}
): Promise<ToolResult> {
  const args = (rawArgs && typeof rawArgs === "object" && !Array.isArray(rawArgs) ? rawArgs : {}) as Record<string, unknown>;
  return healedTool((n, a) => callToolRaw(c, n, a, approved, opts), name, args, opts.ctx?.uid);
}
