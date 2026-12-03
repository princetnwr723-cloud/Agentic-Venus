// Server-only. Hosted sites: the agent puts the website built in this chat's workspace online on our own address (<name>.<SITES_DOMAIN>),
// and reads how it is doing (visits, visitors, where they came from, form messages). It never sees or handles the owner's database keys:
// those are typed into the Sites panel, not into the chat.
import type { Def } from "./plugins";
import type { ToolCtx } from "./types";
import { slugFromName, slugProblem } from "@/lib/site-core";
import { insightsViewText, statsViewText } from "@/lib/site-plan";
import { appBase, backendText, collectWorkspace, getAppInsights, getOwnedSite, getSite, getStatsView, listRows, listSites, publishFiles, sitesDomain, tierFor, unpublish, urlFor, type SiteDoc } from "@/lib/site-server";
import { appIdFor, getApp } from "@/lib/vapp-server";

const need = (c: ToolCtx | undefined): ToolCtx => { if (!c) throw new Error("Sites only work from a chat."); return c; };
const s = (v: unknown, n = 80) => String(v ?? "").trim().slice(0, n);
const on = () => { if (!sitesDomain()) throw new Error("Site hosting is not switched on yet: set SITES_DOMAIN (for example agenticvnus.xyz) in the server settings and add the wildcard domain in Vercel."); };

/** The site the owner means: by name, else the one published from this chat, else their only one. */
async function pick(c: ToolCtx, name: unknown): Promise<SiteDoc> {
  const n = s(name, 60).toLowerCase().replace(/^https?:\/\//, "").split(".")[0];
  if (n) return getOwnedSite(c.uid, n);
  const all = await listSites(c.uid);
  if (!all.length) throw new Error("There is no published site yet. Publish one first with site.publish.");
  const here = all.filter((x) => x.chatId === c.chatId);
  if (here.length === 1) return here[0];
  if (all.length === 1) return all[0];
  throw new Error(`Which site? Say the name: ${all.map((x) => x.slug).join(", ")}.`);
}

export const SITE_TOOLS: Def[] = [
  {
    name: "site.publish", risk: "write",
    params: "name?:string (the address: name.<our domain>; letters, digits, hyphens; default from the title), title?:string, dir?:string (the folder with index.html; default: the top, else dist, build, out, public or docs)",
    description: "SITES. Put the website that was built in this chat's workspace (Venus Code) online on OUR address, name.<our domain>, with HTTPS. Static sites only (HTML, CSS, JS, images, a built Vite/React 'dist' folder). Run it again after every change to update the live site. Every published page gets a small 'Made by AgenticVenus' line at the bottom and window.AV (forms post to /_av/submit/<name>; the owner's own Supabase URL + anon key if they connected one). Visits are counted automatically. Refuses to publish a page that contains a secret key. The owner approves first.",
    run: async (a, _c, ctx) => {
      const c = need(ctx); on();
      const slug = s(a.name, 60) ? slugFromName(s(a.name, 60).split(".")[0]) : slugFromName(a.title);
      if (!slug) throw new Error("Give the site a name (letters, digits, hyphens), for example name:\"priya-cakes\".");
      const bad = slugProblem(slug);
      if (bad) throw new Error(`"${slug}": ${bad}`);
      const { dir, files } = await collectWorkspace(c.uid, c.chatId, s(a.dir, 120));
      const tier = await tierFor(c.uid);
      const r = await publishFiles(c.uid, c.chatId, slug, s(a.title, 80) || slug, files, tier.sites);
      const site = await getSite(slug, true);
      return `${r.created ? "Published" : "Updated"}: ${r.url}\n${r.files} files, ${(r.bytes / 1000).toFixed(0)} KB, version ${r.version} (from the ${dir === "." ? "top folder" : `"${dir}" folder`}).\n` +
        `Backend: ${site ? backendText(site) : "managed"}\n` +
        `The page shows "Made by AgenticVenus" at the bottom. Visits are counted: ask me for site.stats any time, or open the Sites button in the header.\n` +
        `Tell the owner: HTTPS is automatic; a custom domain of their own is not available yet.`;
    },
  },
  {
    name: "site.list", risk: "read", params: "",
    description: "Sites: the owner's published sites with their addresses, size and backend.",
    run: async (_a, _c, ctx) => {
      const c = need(ctx);
      const all = await listSites(c.uid);
      return all.length ? all.map((x) => `${x.slug} · ${urlFor(x.slug)} · v${x.version} · ${Object.keys(x.files).length} files · ${x.backend.mode === "supabase" ? "own Supabase" : `managed, ${x.rows} message(s)`}${x.suspended ? " · SUSPENDED" : ""}`).join("\n") : "No published sites yet.";
    },
  },
  {
    name: "site.stats", risk: "read", params: "name?:string (default: the site of this chat), days?:number (1-90, default 30)",
    description: "Sites: how a published site is doing. Page views and visitors (today, 7 days, 30 days), top pages, where visitors came from, countries, mobile vs desktop. Bots are left out. Use it when the owner asks about visits, traffic, 'how many people came', or to decide what to improve. Numbers come from here, never from your head.",
    run: async (a, _c, ctx) => {
      const c = need(ctx);
      const site = await pick(c, a.name);
      return statsViewText(site.title, urlFor(site.slug), await getStatsView("site", site.slug, await tierFor(c.uid), Number(a.days) || 30));
    },
  },
  {
    name: "site.data", risk: "read", params: "name?:string, collection?:string (the form's name, as in /_av/submit/<collection>)",
    description: "Sites: the messages visitors sent through the forms of a published site that uses our managed backend (contact forms, orders, sign-ups), newest first. For a site on the owner's own Supabase, the data is in their Supabase: the Sites panel shows a read-only preview.",
    run: async (a, _c, ctx) => {
      const c = need(ctx);
      const site = await pick(c, a.name);
      if (site.backend.mode === "supabase") return `${site.slug} uses the owner's own Supabase, so form data is not stored here. The Sites panel → Data tab shows a read-only preview of their tables.`;
      const r = await listRows(site.slug, s(a.collection, 40) || undefined, 30);
      const names = Object.entries(r.collections).map(([k, n]) => `${k} (${n})`).join(", ");
      if (!r.rows.length) return `No messages yet on ${site.slug}.${names ? ` Forms seen: ${names}.` : ""} A form posts to /_av/submit/<name> (a normal <form method="post" action="/_av/submit/contact"> works).`;
      return `${site.slug}: forms ${names}\n` + r.rows.map((x) => `${new Date(x.ts).toISOString().slice(0, 16).replace("T", " ")} [${x.c}] ${Object.entries(x.d).map(([k, v]) => `${k}=${String(v).slice(0, 120)}`).join(", ")}`).join("\n");
    },
  },
  {
    name: "site.backend", risk: "read", params: "name?:string",
    description: "Sites: which backend a published site uses: OUR managed backend (forms saved for the owner) or the owner's OWN Supabase. Never ask the owner to paste a database key into the chat: they connect their own Supabase in the Sites panel → Backend tab (the secret key is stored encrypted and never put into a page).",
    run: async (a, _c, ctx) => { const c = need(ctx); const site = await pick(c, a.name); return `${site.slug}: ${backendText(site)}`; },
  },
  {
    name: "vapp.insights", risk: "read", params: "days?:number (1-90, default 30)",
    description: "Venus Apps: how this chat's app is doing out in the world. Its public page (QR ordering, booking or enquiry form): visits, where visitors came from, how many orders / bookings / enquiries it brought, money earned, best-selling items, busiest hours (what the owner's plan includes). Use it when the owner asks about visits, sales, 'how is my shop doing', or what to improve. Numbers come from here, never from your head.",
    run: async (a, _c, ctx) => {
      const c = need(ctx);
      const appId = appIdFor(c.chatId), app = await getApp(c.uid, appId);
      if (!app) throw new Error("This chat has no app yet. Create one with vapp.create.");
      const r = await getAppInsights(c.uid, appId, await tierFor(c.uid), Number(a.days) || 30);
      if (!r.insights) return `"${app.spec.title}" has no public page yet, so there is nothing to measure from outside. Publish one with vapp.publish.`;
      const link = r.slug ? `${appBase() || ""}/a/${r.slug}` : "";
      return insightsViewText(app.spec.title, r.insights) + (r.visits ? `\n\n${statsViewText("Visits of the public page", link, r.visits)}` : "");
    },
  },
  {
    name: "site.unpublish", risk: "write", params: "name:string",
    description: "Sites: take a published site offline for good: its files, visit counters and form messages are deleted and the name is free again. The owner approves first.",
    run: async (a, _c, ctx) => {
      const c = need(ctx);
      const n = s(a.name, 60);
      if (!n) throw new Error("Say which site to unpublish (site.list shows the names).");
      await unpublish(c.uid, n.toLowerCase().split(".")[0]);
      return `${n} is offline and its data is deleted.`;
    },
  },
];
