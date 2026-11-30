// Server-only. Venus Apps: the agent builds, fills and runs a small app for the owner's business or work, in this chat.
// One app per chat. The app is a JSON spec (collections + pages of blocks) drawn as a live card in the chat (a ```vapp block),
// so it is made, changed and used by talking, with no separate screen or button. Prices, totals and statuses come from stored data.
import type { Def } from "./plugins";
import type { ToolCtx } from "./types";
import {
  applyOps, audit, cleanSpec, compute, csvToInputs, fence, money, pick, aggregate, cellText, cleanBlock,
  type Agg, type Period, type Rec, type VApp, type Where,
} from "@/lib/vapp-core";
import { templateSpec } from "@/lib/vapp-templates";
import * as S from "@/lib/vapp-server";

const SHOW = "To show the app in the chat, put the block below in your reply exactly as it is (do not edit it):";
const need = (c: ToolCtx | undefined): ToolCtx => { if (!c) throw new Error("Apps only work from a chat."); return c; };
const s = (v: unknown, n = 200) => String(v ?? "").trim().slice(0, n);
const json = (v: unknown): any => { if (typeof v !== "string") return v; try { return JSON.parse(v); } catch { return v; } };
const list = (v: unknown): any[] => { const j = json(v); return Array.isArray(j) ? j : j && typeof j === "object" ? [j] : []; };
const baseOf = (c: ToolCtx) => String(c.origin || c.baseUrl || "").replace(/\/+$/, "");
const qr = (link: string) => `https://api.qrserver.com/v1/create-qr-code/?size=320x320&margin=12&data=${encodeURIComponent(link)}`;

async function load(c: ToolCtx) {
  const appId = S.appIdFor(c.chatId);
  const app = await S.getApp(c.uid, appId);
  if (!app) throw new Error("This chat has no app yet. Call vapp.create first (it takes a kind, or a full spec).");
  return { appId, app };
}

/** A short map of the app so the agent can edit it without guessing: field keys, statuses, page and block numbers. */
function outline(spec: VApp): string {
  const cols = Object.entries(spec.collections).map(([k, c]) =>
    `- ${k} (${c.label}): ${c.fields.map((f) => `${f.key}:${f.type}${f.required ? "*" : ""}${f.options?.length ? `[${f.options.join("|")}]` : ""}`).join(", ")}${c.statuses ? ` | status: ${c.statuses.join(" > ")}` : ""}`).join("\n");
  const pages = spec.pages.map((p) => `- ${p.id} "${p.title}": ${p.blocks.map((b, i) => `#${i} ${b.type}${b.title ? `(${b.title})` : ""}`).join(", ") || "empty"}`).join("\n");
  const pub = spec.public ? `\nPublic page: ${spec.public.kind} into "${spec.public.collection}"${spec.public.upi ? ", UPI set" : ""}${spec.public.tables ? `, ${spec.public.tables} tables` : ""}.` : "\nNo public page yet.";
  return `"${spec.title}" (${spec.kind}), currency ${spec.currency}\nCollections:\n${cols}\nPages:\n${pages}${pub}`;
}
const rowText = (spec: VApp, r: Rec) => {
  const col = spec.collections[r.c];
  const vals = (col?.fields ?? []).map((f) => { const t = cellText(f, r.d[f.key], spec.currency); return t ? `${f.key}=${t}` : ""; }).filter(Boolean).join(", ");
  return `${r.id}${r.status ? ` [${r.status}]` : ""} ${vals}`;
};
const needColl = (spec: VApp, c: unknown) => {
  const k = s(c, 40).toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  if (!spec.collections[k]) throw new Error(`Unknown collection "${s(c, 40)}". This app has: ${Object.keys(spec.collections).join(", ")}.`);
  return k;
};

export const VAPP_TOOLS: Def[] = [
  {
    name: "vapp.create", risk: "read",
    params: "kind?:restaurant|salon|shop|freelancer|gym|personal|custom, title?:string, spec?:object (a full custom spec: title, icon, accent, currency, collections{name:{label,fields[{key,label,type,options?,required?}],statuses?}}, pages[{title,icon,blocks[]}])",
    description: "VENUS APPS. Make the owner's business or work app for THIS chat (one app per chat): dashboard, orders, menu, bookings, stock, customers, money, tasks, whatever they need. Use it whenever the user talks about running a business or wants a dashboard, tracker, order system, booking system or app, in any language. Start from a kind (a quick first draft) and reshape it with vapp.update, or pass a full custom spec for any other business. No separate button: the app appears right here in the chat.",
    run: async (a, _c, ctx) => {
      const c = need(ctx);
      const notes: string[] = [];
      const given = json(a.spec);
      const spec = given && typeof given === "object" && !Array.isArray(given) ? cleanSpec(given, notes) : templateSpec(s(a.kind, 20).toLowerCase(), s(a.title, 60));
      if (given && typeof given === "object" && s(a.title)) spec.title = s(a.title, 60);
      const { appId } = await S.createApp(c.uid, c.chatId, spec);
      return `App created: ${spec.title}.\n${outline(spec)}\n${notes.length ? "Notes: " + notes.join(" ") + "\n" : ""}` +
        `NEXT: ask the owner 2-3 short questions you really need (their items/prices, tables, UPI id) or take them from what they already said, then fill it with vapp.data_add / vapp.import_csv, reshape it with vapp.update so it fits THIS business, and vapp.publish if customers should order or book online. Never invent prices or data the owner did not give.\n\n${SHOW}\n${fence(appId)}`;
    },
  },
  {
    name: "vapp.show", risk: "read", params: "page?:string (page id or title)",
    description: "Venus Apps: show the app in the chat as a live card (optionally opened on one page), with a short summary of what is in it.",
    run: async (a, _c, ctx) => {
      const c = need(ctx); const { appId, app } = await load(c);
      const recs = await S.listRecords(c.uid, appId);
      const counts = Object.entries(app.spec.collections).map(([k, col]) => `${col.label}: ${recs.filter((r) => r.c === k).length}`).join(", ");
      const p = app.spec.pages.find((x) => x.id === s(a.page).toLowerCase() || x.title.toLowerCase() === s(a.page).toLowerCase());
      return `${app.spec.title}, version ${app.version}. ${counts}.\n\n${SHOW}\n${fence(appId, p?.id)}`;
    },
  },
  {
    name: "vapp.spec", risk: "read", params: "",
    description: "Venus Apps: the map of this chat's app: collections with field keys and statuses, pages with numbered blocks, the public page. Read it before editing so you use the real keys.",
    run: async (_a, _c, ctx) => { const c = need(ctx); const { app } = await load(c); return `Version ${app.version}, ${app.n} records.\n${outline(app.spec)}`; },
  },
  {
    name: "vapp.update", risk: "read",
    params: "ops:object[] (edits, in order: {op:set_meta,title?,icon?,accent?,currency?,tz?} {op:set_collection,name,label?,fields?,statuses?} {op:remove_collection,name} {op:add_page,title,icon?,blocks?,at?} {op:set_page,page,title?,icon?,blocks?} {op:remove_page,page} {op:add_block,page,block,at?} {op:set_block,page,index,block} {op:remove_block,page,index} {op:set_public,public:{kind,collection,title?,intro?,upi?,whatsapp?,tables?}|null}), note?:string",
    description: "Venus Apps: change the app: new fields, new pages, charts, boards, tables, forms, stats, colours, anything the owner asks for. Block types: stats{items[{label,collection,agg:count|sum|avg|min|max,field?,period?:today|7d|30d|month|all,where?,format?}]}, chart{collection,kind:bar|line,groupBy:day|month|<field>,agg,field?,period?}, table{collection,columns?,sortBy?,desc?,limit?,where?}, board{collection,titleField?,subField?} (a kanban by status), list, form{collection,fields?}, text{body}, links (public link + table QR codes). Field types: text longtext number money date time select phone bool lines. Every change is saved as a version and can be rolled back. Call vapp.spec first so you use real keys.",
    run: async (a, _c, ctx) => {
      const c = need(ctx); const { appId, app } = await load(c);
      const ops = list(a.ops);
      if (!ops.length) throw new Error("`ops` must be a non-empty list of edits.");
      const r = applyOps(app.spec, ops);
      if (!r.changed) return `Nothing changed.\n${r.notes.join("\n") || "No valid edit was found."}\nUse vapp.spec to see the real keys, page ids and block numbers.`;
      const v = await S.saveSpec(c.uid, appId, r.spec, s(a.note, 120) || ops.map((o: any) => s(o?.op, 20)).filter(Boolean).join(", "));
      return `App updated to version ${v} (${r.changed} edit${r.changed > 1 ? "s" : ""}).${r.notes.length ? "\nSkipped or fixed:\n- " + r.notes.join("\n- ") : ""}\n\n${SHOW}\n${fence(appId)}`;
    },
  },
  {
    name: "vapp.data_add", risk: "read",
    params: "collection:string, records:object[] (up to 100; use the field keys from vapp.spec; status? sets the status), or record:object for one",
    description: "Venus Apps: add records to the app (menu items, orders, customers, expenses, bookings, members, products, tasks ...). Money and numbers may be written naturally (\"₹1,200\"), dates as 2026-12-01 or \"today\". Orders can list `lines:[{name,qty,price}]` and the total is worked out. Add only what the owner gave you.",
    run: async (a, _c, ctx) => {
      const c = need(ctx); const { appId, app } = await load(c);
      const coll = needColl(app.spec, a.collection);
      const rows = [...list(a.records), ...(a.record ? list(a.record) : [])].slice(0, 100);
      if (!rows.length) throw new Error("Give `records` (a list of objects) or `record`.");
      const r = await S.addMany(c.uid, appId, app, coll, rows);
      return `Added ${r.added} to ${app.spec.collections[coll].label}${r.skipped ? `; skipped ${r.skipped}${r.firstError ? ` (e.g. ${r.firstError})` : ""}` : ""}. The card in the chat updates by itself.`;
    },
  },
  {
    name: "vapp.import_csv", risk: "read", params: "collection:string, csv:string (header row first; headers are matched to field keys or labels)",
    description: "Venus Apps: import many records from CSV text (a menu, a customer list, stock, members, past sales). Up to 1000 rows. Tell the owner which columns were not matched.",
    run: async (a, _c, ctx) => {
      const c = need(ctx); const { appId, app } = await load(c);
      const coll = needColl(app.spec, a.collection);
      const { inputs, unmatched } = csvToInputs(app.spec, coll, String(a.csv ?? ""));
      if (!inputs.length) throw new Error("No rows found. The CSV needs a header row and at least one data row.");
      const r = await S.addMany(c.uid, appId, app, coll, inputs);
      return `Imported ${r.added} of ${inputs.length} rows into ${app.spec.collections[coll].label}.${r.skipped ? ` Skipped ${r.skipped}${r.firstError ? ` (e.g. ${r.firstError})` : ""}.` : ""}${unmatched.length ? ` Columns not matched: ${unmatched.join(", ")}.` : ""}`;
    },
  },
  {
    name: "vapp.data_list", risk: "read",
    params: "collection:string, where?:object[] ({field,op:eq|ne|gt|gte|lt|lte|in|contains,value}; field may be status), period?:today|7d|30d|month|all, limit?:number (max 40)",
    description: "Venus Apps: read records (newest first) with their ids, so you can answer questions or update them.",
    run: async (a, _c, ctx) => {
      const c = need(ctx); const { appId, app } = await load(c);
      const coll = needColl(app.spec, a.collection);
      const block = cleanBlock({ type: "table", collection: coll, where: list(a.where), period: a.period }, app.spec);
      const recs = await S.listRecords(c.uid, appId);
      const rs = pick(recs, coll, { where: block?.where, period: block?.period }, Date.now(), app.spec.tz).slice(0, Math.min(40, Number(a.limit) || 20));
      return rs.length ? `${rs.length} shown:\n${rs.map((r) => rowText(app.spec, r)).join("\n")}` : "No matching records.";
    },
  },
  {
    name: "vapp.query", risk: "read",
    params: "collection:string, agg:count|sum|avg|min|max, field?:string (for sum/avg/min/max), period?:today|7d|30d|month|all, where?:object[], groupBy?:day|month|<field>, dateField?:string",
    description: "Venus Apps: work out a number from the app's data: today's sales, unpaid total, best-selling item, expenses this month, members expiring. Always use this instead of adding numbers yourself.",
    run: async (a, _c, ctx) => {
      const c = need(ctx); const { appId, app } = await load(c);
      const coll = needColl(app.spec, a.collection);
      const agg = (["count", "sum", "avg", "min", "max"].includes(s(a.agg, 5)) ? s(a.agg, 5) : "count") as Agg;
      const period = (["today", "7d", "30d", "month", "all"].includes(s(a.period, 6)) ? s(a.period, 6) : "all") as Period;
      const b = cleanBlock({ type: "chart", collection: coll, groupBy: a.groupBy || "day", agg, field: a.field, period, where: list(a.where), dateField: a.dateField }, app.spec);
      if (!b) throw new Error(agg === "count" ? "Could not read that." : "sum/avg/min/max need a numeric `field` from this collection.");
      const recs = await S.listRecords(c.uid, appId);
      const fmt = (v: number) => (b.format === "money" ? money(v, app.spec.currency) : String(v));
      if (!a.groupBy) {
        const total = aggregate(pick(recs, coll, { where: b.where as Where[] | undefined, period, dateField: b.dateField }, Date.now(), app.spec.tz), agg, b.field);
        return `${agg}${b.field ? ` of ${b.field}` : ""} in ${app.spec.collections[coll].label} (${period}): ${fmt(total)}`;
      }
      const m = compute(b, app.spec, recs);
      if (m.type !== "chart") return "No result.";
      return `${agg}${b.field ? ` of ${b.field}` : ""} by ${b.groupBy} (${period}):\n` + m.labels.map((l, i) => `${l}: ${fmt(m.values[i])}`).join("\n");
    },
  },
  {
    name: "vapp.data_update", risk: "read",
    params: "id:string (or ids:string[]), data?:object (fields to change), status?:string",
    description: "Venus Apps: change a record or move it along (an order to Ready, a booking to Done, an invoice to Paid, a member to Expired). Ids come from vapp.data_list.",
    run: async (a, _c, ctx) => {
      const c = need(ctx); const { appId, app } = await load(c);
      const ids = [...new Set([...list(a.ids), a.id].map((x) => s(x, 40)).filter(Boolean))].slice(0, 50);
      if (!ids.length) throw new Error("Give `id` or `ids`.");
      let ok = 0; const bad: string[] = [];
      for (const id of ids) { try { await S.updateRecord(c.uid, appId, app, id, { data: json(a.data), status: a.status }); ok++; } catch (e) { bad.push(`${id}: ${e instanceof Error ? e.message : "failed"}`); } }
      return `Updated ${ok} of ${ids.length}.${bad.length ? "\n" + bad.slice(0, 5).join("\n") : ""}`;
    },
  },
  {
    name: "vapp.data_delete", risk: "write", params: "id:string (or ids:string[])",
    description: "Venus Apps: permanently delete records. The owner approves first.",
    run: async (a, _c, ctx) => {
      const c = need(ctx); const { appId } = await load(c);
      const ids = [...new Set([...list(a.ids), a.id].map((x) => s(x, 40)).filter(Boolean))].slice(0, 50);
      let n = 0; for (const id of ids) if (await S.deleteRecord(c.uid, appId, id)) n++;
      return `Deleted ${n} of ${ids.length}.`;
    },
  },
  {
    name: "vapp.publish", risk: "write",
    params: "kind?:order|booking|lead (default: order for a restaurant, booking for a salon, lead otherwise), collection?:string (where the requests are saved), upi?:string (the owner's UPI id, for pay-at-table), whatsapp?:string (number with country code), tables?:number, title?:string, intro?:string",
    description: "Venus Apps: put a public page online for the owner's customers: QR ordering with payment at the table (order), an online booking form (booking) or an enquiry form (lead). It gives a link, one link per table and QR codes to print. Customers need no login. Prices always come from the stored menu, never from the customer's phone. The owner approves first.",
    run: async (a, _c, ctx) => {
      const c = need(ctx); const { appId, app } = await load(c);
      const spec = app.spec;
      const kind = (["order", "booking", "lead"].includes(s(a.kind, 8)) ? s(a.kind, 8) : spec.kind === "restaurant" ? "order" : spec.kind === "salon" ? "booking" : "lead") as "order" | "booking" | "lead";
      const collection = s(a.collection, 40) ? needColl(spec, a.collection) : kind === "order" && spec.collections.orders ? "orders" : kind === "booking" && spec.collections.bookings ? "bookings" : spec.collections.clients ? "clients" : spec.collections.members ? "members" : Object.keys(spec.collections)[0];
      if (kind === "order" && !spec.collections.menu) throw new Error('QR ordering needs a "menu" collection with name, category and price. Add it with vapp.update (set_collection), then add the items.');
      if (kind === "order" && !spec.collections[collection].fields.some((f) => f.type === "lines")) throw new Error(`The "${collection}" collection needs a "lines" field to hold the ordered items.`);
      const r = applyOps(spec, [{ op: "set_public", public: { kind, collection, upi: a.upi, whatsapp: a.whatsapp, tables: a.tables, title: a.title, intro: a.intro } }]);
      if (!r.spec.public) throw new Error(r.notes.join(" ") || "Could not set up the public page.");
      const v = await S.saveSpec(c.uid, appId, r.spec, `publish ${kind}`);
      const fresh = (await S.getApp(c.uid, appId))!;
      const slug = await S.publish(c.uid, appId, fresh);
      const link = `${baseOf(c)}/a/${slug}`, p = r.spec.public;
      const tables = p.tables ? Array.from({ length: Math.min(p.tables, 5) }, (_, i) => `Table ${i + 1}: ${link}?t=${i + 1}`).join("\n") + (p.tables > 5 ? `\n... one per table up to ${p.tables}` : "") : "";
      const menuN = kind === "order" ? (await S.listRecords(c.uid, appId)).filter((x) => x.c === "menu").length : 0;
      return `Public ${kind} page is live (app version ${v}).\nLink: ${link}\n${tables}${p.upi ? `\nPayment: UPI ${p.upi} (the customer pays from their own UPI app, the owner confirms in the app).` : kind === "order" ? "\nNo UPI id yet: customers can order but pay at the counter. Ask the owner for their UPI id and publish again." : ""}` +
        `${kind === "order" && menuN === 0 ? "\nWARNING: the menu is empty. The page is live but shows nothing to order. Add the menu first." : ""}\nThe Share page of the app card shows printable QR codes for every table. New ${kind === "order" ? "orders" : kind === "booking" ? "bookings" : "enquiries"} appear in the app live.\n\n${SHOW}\n${fence(appId, "share")}`;
    },
  },
  {
    name: "vapp.unpublish", risk: "write", params: "",
    description: "Venus Apps: take the public page offline (the link stops working at once; all data stays).",
    run: async (_a, _c, ctx) => {
      const c = need(ctx); const { appId, app } = await load(c);
      const r = applyOps(app.spec, [{ op: "set_public", public: null }]);
      await S.saveSpec(c.uid, appId, r.spec, "unpublish");
      return "The public page is offline.";
    },
  },
  {
    name: "vapp.audit", risk: "read", params: "",
    description: "Venus Apps: business-partner check. Lists what this business is still missing (online ordering or booking, a priced menu, UPI, expenses, customers ...) with why it matters and how to fix it. Use it for 'what should I improve', in a weekly review, or right after the app is made. Then offer to do the top items yourself.",
    run: async (_a, _c, ctx) => {
      const c = need(ctx); const { appId, app } = await load(c);
      const gaps = audit(app.spec, await S.listRecords(c.uid, appId));
      const open = gaps.filter((g) => !g.done);
      return `${gaps.length - open.length} of ${gaps.length} checks are fine.\n` + (open.length ? "Missing:\n" + open.map((g, i) => `${i + 1}. ${g.title}. Why: ${g.why} Fix: ${g.fix}`).join("\n") : "Nothing missing. Look at the numbers for the next improvement.");
    },
  },
  {
    name: "vapp.history", risk: "read", params: "",
    description: "Venus Apps: the saved versions of this app (what changed, when), for rollback.",
    run: async (_a, _c, ctx) => {
      const c = need(ctx); const { appId, app } = await load(c);
      const v = await S.listVersions(c.uid, appId);
      return `Current: version ${app.version}.\n` + v.map((x) => `v${x.v} ${new Date(x.at).toISOString().slice(0, 16).replace("T", " ")} ${x.note}`).join("\n");
    },
  },
  {
    name: "vapp.rollback", risk: "write", params: "version:number",
    description: "Venus Apps: go back to an earlier version of the app's design (records are not touched). The owner approves first.",
    run: async (a, _c, ctx) => {
      const c = need(ctx); const { appId } = await load(c);
      const target = await S.versionSpec(c.uid, appId, Math.round(Number(a.version)));
      if (!target) throw new Error("That version does not exist. Call vapp.history.");
      const v = await S.saveSpec(c.uid, appId, target, `rollback to v${Math.round(Number(a.version))}`);
      return `Rolled back. The app is now version ${v} (same design as v${Math.round(Number(a.version))}).\n\n${SHOW}\n${fence(appId)}`;
    },
  },
];
