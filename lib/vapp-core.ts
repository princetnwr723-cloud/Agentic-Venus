// Venus Apps: pure logic (no network, no Firestore, no React). One small app per chat: the agent designs it from a JSON spec
// (collections of records + pages of blocks), the chat card draws it, and a public link can take orders, bookings or leads.
// Everything the model writes passes through cleanSpec / cleanRecord / cleanBlock first, so a bad spec can only ever lose a block,
// never break the page. Used by the tools, the API routes and the cards.

export type FieldType = "text" | "longtext" | "number" | "money" | "date" | "time" | "select" | "phone" | "bool" | "lines";
export type Field = { key: string; label: string; type: FieldType; options?: string[]; required?: boolean };
export type Collection = { label: string; fields: Field[]; statuses?: string[] };
export type Op = "eq" | "ne" | "gt" | "gte" | "lt" | "lte" | "in" | "contains";
export type Where = { field: string; op: Op; value: string | number | boolean | Array<string | number> };
export type Period = "today" | "7d" | "30d" | "month" | "all";
export type Agg = "count" | "sum" | "avg" | "min" | "max";
export type StatItem = { label: string; collection: string; agg: Agg; field?: string; period?: Period; where?: Where[]; dateField?: string; format?: "money" | "number" };
export type BlockType = "stats" | "chart" | "table" | "board" | "list" | "text" | "form" | "links";
export type Block = {
  type: BlockType; title?: string; collection?: string; items?: StatItem[];
  kind?: "bar" | "line"; groupBy?: string; agg?: Agg; field?: string; period?: Period; where?: Where[]; dateField?: string; format?: "money" | "number";
  columns?: string[]; sortBy?: string; desc?: boolean; limit?: number; titleField?: string; subField?: string; badgeField?: string;
  fields?: string[]; body?: string;
};
export type Page = { id: string; title: string; icon?: string; blocks: Block[] };
export type PublicKind = "order" | "booking" | "lead";
export type PublicCfg = { enabled: boolean; kind: PublicKind; collection: string; title?: string; intro?: string; upi?: string; whatsapp?: string; tables?: number };
export type AppKind = "restaurant" | "salon" | "shop" | "freelancer" | "gym" | "personal" | "custom";
export type VApp = {
  title: string; icon: string; kind: AppKind; accent: string; currency: string; tz: number;
  collections: Record<string, Collection>; pages: Page[]; public?: PublicCfg;
};
export type Rec = { id: string; c: string; d: Record<string, any>; status: string; ts: number; ut: number; src?: "owner" | "public" | "agent" };

export const LIMITS = { collections: 12, fields: 20, pages: 8, blocks: 14, statuses: 10, stats: 8, options: 30, records: 2000, text: 400, long: 2000, lines: 40 };
const FIELD_TYPES = new Set<string>(["text", "longtext", "number", "money", "date", "time", "select", "phone", "bool", "lines"]);
const BLOCK_TYPES = new Set<string>(["stats", "chart", "table", "board", "list", "text", "form", "links"]);
const OPS = new Set<string>(["eq", "ne", "gt", "gte", "lt", "lte", "in", "contains"]);
const AGGS = new Set<string>(["count", "sum", "avg", "min", "max"]);
const PERIODS = new Set<string>(["today", "7d", "30d", "month", "all"]);
const KINDS = new Set<string>(["restaurant", "salon", "shop", "freelancer", "gym", "personal", "custom"]);

const str = (v: unknown, n = LIMITS.text) => String(v ?? "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").replace(/[ \t]+/g, " ").trim().slice(0, n);
const line = (v: unknown, n = 80) => str(v, n).replace(/\s*\n+\s*/g, " ");
const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === "object" && !Array.isArray(v);

/** a-z0-9_ key: "Order Total" -> order_total */
export function safeKey(v: unknown, max = 40): string {
  return String(v ?? "").toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, max);
}
export function slugify(v: unknown): string {
  return String(v ?? "").toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 28);
}
export function newId(len = 8): string {
  const a = "abcdefghjkmnpqrstuvwxyz23456789"; let out = "";
  const buf = new Uint8Array(len);
  (globalThis.crypto as Crypto).getRandomValues(buf);
  for (let i = 0; i < len; i++) out += a[buf[i] % a.length];
  return out;
}
export const safeAppId = (chatId: unknown) => "c_" + String(chatId ?? "").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 60);
export const hexOk = (v: unknown) => /^#[0-9a-fA-F]{6}$/.test(String(v ?? ""));

// ---------------- time ----------------
export const dayKey = (ms: number, tz: number) => new Date(ms + tz * 60000).toISOString().slice(0, 10);
const keyToMs = (k: string, tz: number) => Date.parse(k + "T12:00:00Z") - tz * 60000;
export function parseDate(v: unknown, now: number, tz: number): string {
  const t = str(v, 40).toLowerCase();
  if (!t) return "";
  if (t === "today" || t === "aaj") return dayKey(now, tz);
  if (t === "tomorrow" || t === "kal") return dayKey(now + 86400000, tz);
  if (t === "yesterday") return dayKey(now - 86400000, tz);
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(t);
  let y = 0, mo = 0, d = 0;
  if (m) { y = +m[1]; mo = +m[2]; d = +m[3]; }
  else if ((m = /^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{2,4})$/.exec(t))) { d = +m[1]; mo = +m[2]; y = +m[3] < 100 ? 2000 + +m[3] : +m[3]; }
  else return "";
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || y < 1990 || y > 2200) return "";
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCMonth() !== mo - 1) return "";
  return dt.toISOString().slice(0, 10);
}
function parseTime(v: unknown): string {
  const t = str(v, 20).toLowerCase().replace(/\s+/g, "");
  const m = /^(\d{1,2})(?::(\d{2}))?(am|pm)?$/.exec(t);
  if (!m) return "";
  let h = +m[1]; const mi = m[2] ? +m[2] : 0;
  if (m[3] === "pm" && h < 12) h += 12;
  if (m[3] === "am" && h === 12) h = 0;
  if (h > 23 || mi > 59) return "";
  return `${String(h).padStart(2, "0")}:${String(mi).padStart(2, "0")}`;
}
export function parseNumber(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  const t = String(v ?? "").replace(/[₹$€£,\s]|rs\.?|inr/gi, "");
  if (!t || !/^-?\d*\.?\d+$/.test(t)) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}
export const round2 = (n: number) => Math.round(n * 100) / 100;
export function money(n: number, cur = "₹"): string {
  const x = round2(n);
  return `${x < 0 ? "-" : ""}${cur}${Math.abs(x).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
}

// ---------------- spec cleaning ----------------
export function cleanField(raw: unknown): Field | null {
  if (!isObj(raw)) return null;
  const label = line(raw.label ?? raw.key, 40), key = safeKey(raw.key ?? raw.label);
  if (!key || !label || key === "status" || key === "id") return null;
  const type = FIELD_TYPES.has(String(raw.type)) ? (raw.type as FieldType) : "text";
  const f: Field = { key, label, type };
  if (type === "select") {
    const o = (Array.isArray(raw.options) ? raw.options : []).map((x) => line(x, 40)).filter(Boolean);
    f.options = [...new Set(o)].slice(0, LIMITS.options);
  }
  if (raw.required === true) f.required = true;
  return f;
}
export function cleanCollection(raw: unknown): Collection | null {
  if (!isObj(raw)) return null;
  const seen = new Set<string>();
  const fields = (Array.isArray(raw.fields) ? raw.fields : []).map(cleanField).filter((f): f is Field => !!f && !seen.has(f.key) && !!seen.add(f.key)).slice(0, LIMITS.fields);
  if (!fields.length) return null;
  const st = [...new Set((Array.isArray(raw.statuses) ? raw.statuses : []).map((x) => line(x, 24)).filter(Boolean))].slice(0, LIMITS.statuses);
  const c: Collection = { label: line(raw.label, 40) || "Items", fields };
  if (st.length) c.statuses = st;
  return c;
}
function cleanWhere(raw: unknown): Where[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: Where[] = [];
  for (const w of raw.slice(0, 4)) {
    if (!isObj(w) || !OPS.has(String(w.op))) continue;
    const field = w.field === "status" ? "status" : safeKey(w.field);
    if (!field) continue;
    const val = w.value;
    const value = Array.isArray(val) ? val.slice(0, 20).map((x) => (typeof x === "number" ? x : str(x, 60))) : typeof val === "number" || typeof val === "boolean" ? val : str(val, 80);
    out.push({ field, op: w.op as Op, value });
  }
  return out.length ? out : undefined;
}
const colOk = (spec: { collections: Record<string, Collection> }, c: unknown): string | null => { const k = safeKey(c); return k && spec.collections[k] ? k : null; };
const fieldOk = (col: Collection, f: unknown): string | null => { const k = f === "status" ? "status" : safeKey(f); return k && (k === "status" ? !!col.statuses : col.fields.some((x) => x.key === k)) ? k : null; };

/** One block. Returns null (and a note) when it cannot work: unknown type or a collection that does not exist. */
export function cleanBlock(raw: unknown, spec: { collections: Record<string, Collection> }, notes: string[] = []): Block | null {
  if (!isObj(raw) || !BLOCK_TYPES.has(String(raw.type))) { notes.push("A block with an unknown type was dropped."); return null; }
  const type = raw.type as BlockType;
  const b: Block = { type };
  const title = line(raw.title, 60); if (title) b.title = title;
  if (type === "text") { b.body = str(raw.body, LIMITS.long); return b.body ? b : null; }
  if (type === "links") return b;
  if (type === "stats") {
    const items: StatItem[] = [];
    for (const it of (Array.isArray(raw.items) ? raw.items : []).slice(0, LIMITS.stats)) {
      if (!isObj(it)) continue;
      const c = colOk(spec, it.collection); if (!c) { notes.push(`Stat "${line(it.label)}" dropped: unknown collection.`); continue; }
      const col = spec.collections[c];
      const agg = AGGS.has(String(it.agg)) ? (it.agg as Agg) : "count";
      const field = agg === "count" ? undefined : fieldOk(col, it.field) ?? undefined;
      if (agg !== "count" && !field) { notes.push(`Stat "${line(it.label)}" dropped: ${agg} needs a numeric field.`); continue; }
      const s: StatItem = { label: line(it.label, 40) || col.label, collection: c, agg };
      if (field) s.field = field;
      if (PERIODS.has(String(it.period))) s.period = it.period as Period;
      const w = cleanWhere(it.where); if (w) s.where = w;
      const df = fieldOk(col, it.dateField); if (df && df !== "status") s.dateField = df;
      const f = field ? col.fields.find((x) => x.key === field) : undefined;
      s.format = it.format === "money" || f?.type === "money" ? "money" : "number";
      items.push(s);
    }
    if (!items.length) return null;
    b.items = items; return b;
  }
  const c = colOk(spec, raw.collection);
  if (!c) { notes.push(`Block "${title || type}" dropped: unknown collection "${line(raw.collection)}".`); return null; }
  const col = spec.collections[c]; b.collection = c;
  if (PERIODS.has(String(raw.period))) b.period = raw.period as Period;
  const w = cleanWhere(raw.where); if (w) b.where = w;
  const df = fieldOk(col, raw.dateField); if (df && df !== "status") b.dateField = df;
  if (type === "form") {
    const fs = (Array.isArray(raw.fields) ? raw.fields : []).map((f) => fieldOk(col, f)).filter((f): f is string => !!f && f !== "status");
    if (fs.length) b.fields = [...new Set(fs)].slice(0, LIMITS.fields);
    return b;
  }
  if (type === "chart") {
    b.kind = raw.kind === "line" ? "line" : "bar";
    b.agg = AGGS.has(String(raw.agg)) ? (raw.agg as Agg) : "count";
    const gb = String(raw.groupBy ?? "day");
    b.groupBy = gb === "day" || gb === "month" ? gb : fieldOk(col, gb) ?? "day";
    if (b.agg !== "count") { const f = fieldOk(col, raw.field); if (!f) { notes.push(`Chart "${title}" dropped: needs a numeric field.`); return null; } b.field = f; }
    const f = b.field ? col.fields.find((x) => x.key === b.field) : undefined;
    b.format = raw.format === "money" || f?.type === "money" ? "money" : "number";
    return b;
  }
  const cols = (Array.isArray(raw.columns) ? raw.columns : []).map((x) => fieldOk(col, x)).filter((x): x is string => !!x);
  if (cols.length) b.columns = [...new Set(cols)].slice(0, 8);
  const sb = fieldOk(col, raw.sortBy); if (sb) b.sortBy = sb;
  if (raw.desc === false) b.desc = false;
  if (Number.isFinite(Number(raw.limit))) b.limit = Math.max(1, Math.min(100, Math.round(Number(raw.limit))));
  for (const k of ["titleField", "subField", "badgeField"] as const) { const f = fieldOk(col, raw[k]); if (f) b[k] = f; }
  return b;
}
function cleanPage(raw: unknown, spec: { collections: Record<string, Collection> }, notes: string[]): Page | null {
  if (!isObj(raw)) return null;
  const title = line(raw.title, 30) || "Page";
  const blocks = (Array.isArray(raw.blocks) ? raw.blocks : []).slice(0, LIMITS.blocks).map((b) => cleanBlock(b, spec, notes)).filter((b): b is Block => !!b);
  const p: Page = { id: safeKey(raw.id ?? title, 24) || "page", title, blocks };
  const icon = line(raw.icon, 4); if (icon) p.icon = icon;
  return p;
}
export function cleanPublic(raw: unknown, spec: { collections: Record<string, Collection> }): PublicCfg | undefined {
  if (!isObj(raw) || raw.enabled === false) return undefined;
  const kind: PublicKind = raw.kind === "booking" || raw.kind === "lead" ? raw.kind : "order";
  const c = colOk(spec, raw.collection); if (!c) return undefined;
  const p: PublicCfg = { enabled: true, kind, collection: c };
  const t = line(raw.title, 60); if (t) p.title = t;
  const i = str(raw.intro, 300); if (i) p.intro = i;
  const upi = str(raw.upi, 80); if (validUpi(upi)) p.upi = upi;
  const wa = String(raw.whatsapp ?? "").replace(/[^0-9]/g, ""); if (wa.length >= 8 && wa.length <= 15) p.whatsapp = wa;
  const tb = Math.round(Number(raw.tables)); if (kind === "order" && tb >= 1 && tb <= 200) p.tables = tb;
  return p;
}
export function cleanSpec(raw: unknown, notes: string[] = []): VApp {
  const r = isObj(raw) ? raw : {};
  const collections: Record<string, Collection> = {};
  const src = isObj(r.collections) ? r.collections : {};
  for (const [name, c] of Object.entries(src).slice(0, LIMITS.collections)) {
    const k = safeKey(name), cc = cleanCollection(c);
    if (k && cc) collections[k] = cc; else notes.push(`Collection "${line(name)}" dropped (needs at least one valid field).`);
  }
  const base = { collections };
  const pages = (Array.isArray(r.pages) ? r.pages : []).slice(0, LIMITS.pages).map((p) => cleanPage(p, base, notes)).filter((p): p is Page => !!p);
  const seen = new Set<string>();
  for (const p of pages) { let id = p.id, i = 2; while (seen.has(id)) id = `${p.id}${i++}`; p.id = id; seen.add(id); }
  const spec: VApp = {
    title: line(r.title, 60) || "My app", icon: line(r.icon, 4) || "📊", kind: KINDS.has(String(r.kind)) ? (r.kind as AppKind) : "custom",
    accent: hexOk(r.accent) ? String(r.accent) : "#3FC9AE", currency: line(r.currency, 3) || "₹",
    tz: Number.isFinite(Number(r.tz)) && Math.abs(Number(r.tz)) <= 840 ? Math.round(Number(r.tz)) : 330,
    collections, pages: pages.length ? pages : [{ id: "home", title: "Home", icon: "🏠", blocks: [] }],
  };
  const pub = cleanPublic(r.public, base); if (pub) spec.public = pub;
  return spec;
}

// ---------------- edits ----------------
export type SpecOp = Record<string, any>;
const findPage = (spec: VApp, ref: unknown) => { const t = String(ref ?? "").toLowerCase(); return spec.pages.findIndex((p) => p.id === safeKey(ref) || p.title.toLowerCase() === t); };

/** Applies a list of small edits to a copy of the spec. Never throws: what cannot be done is reported in `notes`. */
export function applyOps(spec: VApp, ops: unknown): { spec: VApp; notes: string[]; changed: number } {
  const notes: string[] = []; let changed = 0;
  let s: VApp = JSON.parse(JSON.stringify(spec));
  for (const raw of (Array.isArray(ops) ? ops : []).slice(0, 40)) {
    if (!isObj(raw)) continue;
    const op = String(raw.op || "");
    if (op === "set_meta") {
      if (raw.title !== undefined) s.title = line(raw.title, 60) || s.title;
      if (raw.icon !== undefined) s.icon = line(raw.icon, 4) || s.icon;
      if (hexOk(raw.accent)) s.accent = String(raw.accent);
      if (raw.currency !== undefined) s.currency = line(raw.currency, 3) || s.currency;
      if (Number.isFinite(Number(raw.tz)) && Math.abs(Number(raw.tz)) <= 840) s.tz = Math.round(Number(raw.tz));
      changed++;
    } else if (op === "set_collection") {
      const k = safeKey(raw.name), prev = s.collections[k];
      const merged = { label: raw.label ?? prev?.label, fields: raw.fields ?? prev?.fields, statuses: raw.statuses ?? prev?.statuses };
      const c = k ? cleanCollection(merged) : null;
      if (!c) { notes.push(`set_collection "${line(raw.name)}": needs a name and at least one valid field.`); continue; }
      if (!prev && Object.keys(s.collections).length >= LIMITS.collections) { notes.push("Too many collections."); continue; }
      s.collections[k] = c; changed++;
    } else if (op === "remove_collection") {
      const k = safeKey(raw.name);
      if (!s.collections[k]) { notes.push(`remove_collection: "${line(raw.name)}" does not exist.`); continue; }
      delete s.collections[k];
      s.pages.forEach((p) => { p.blocks = p.blocks.filter((b) => (b.collection ? b.collection !== k : true)).map((b) => (b.items ? { ...b, items: b.items.filter((i) => i.collection !== k) } : b)).filter((b) => b.type !== "stats" || (b.items?.length ?? 0) > 0); });
      if (s.public?.collection === k) delete s.public;
      changed++;
    } else if (op === "add_page") {
      if (s.pages.length >= LIMITS.pages) { notes.push("Too many pages."); continue; }
      const p = cleanPage(raw, s, notes); if (!p) continue;
      let id = p.id, i = 2; while (s.pages.some((x) => x.id === id)) id = `${p.id}${i++}`; p.id = id;
      const at = Number(raw.at); if (Number.isInteger(at) && at >= 0 && at <= s.pages.length) s.pages.splice(at, 0, p); else s.pages.push(p);
      changed++;
    } else if (op === "remove_page") {
      const i = findPage(s, raw.page);
      if (i < 0) { notes.push(`remove_page: no page "${line(raw.page)}".`); continue; }
      if (s.pages.length === 1) { notes.push("The last page cannot be removed."); continue; }
      s.pages.splice(i, 1); changed++;
    } else if (op === "set_page") {
      const i = findPage(s, raw.page);
      if (i < 0) { notes.push(`set_page: no page "${line(raw.page)}".`); continue; }
      if (raw.title !== undefined) s.pages[i].title = line(raw.title, 30) || s.pages[i].title;
      if (raw.icon !== undefined) s.pages[i].icon = line(raw.icon, 4) || undefined;
      if (Array.isArray(raw.blocks)) s.pages[i].blocks = raw.blocks.slice(0, LIMITS.blocks).map((b) => cleanBlock(b, s, notes)).filter((b): b is Block => !!b);
      changed++;
    } else if (op === "add_block" || op === "set_block" || op === "remove_block") {
      const i = findPage(s, raw.page);
      if (i < 0) { notes.push(`${op}: no page "${line(raw.page)}".`); continue; }
      const blocks = s.pages[i].blocks;
      if (op === "remove_block") {
        const bi = Number(raw.index);
        if (!Number.isInteger(bi) || bi < 0 || bi >= blocks.length) { notes.push(`remove_block: index out of range (page has ${blocks.length} blocks, 0-based).`); continue; }
        blocks.splice(bi, 1); changed++; continue;
      }
      const b = cleanBlock(raw.block, s, notes); if (!b) continue;
      if (op === "add_block") {
        if (blocks.length >= LIMITS.blocks) { notes.push("Too many blocks on this page."); continue; }
        const at = Number(raw.at); if (Number.isInteger(at) && at >= 0 && at <= blocks.length) blocks.splice(at, 0, b); else blocks.push(b);
      } else {
        const bi = Number(raw.index);
        if (!Number.isInteger(bi) || bi < 0 || bi >= blocks.length) { notes.push(`set_block: index out of range (page has ${blocks.length} blocks, 0-based).`); continue; }
        blocks[bi] = b;
      }
      changed++;
    } else if (op === "set_public") {
      if (raw.public === null || raw.public === false) { delete s.public; changed++; continue; }
      const p = cleanPublic({ enabled: true, ...(isObj(raw.public) ? raw.public : {}) }, s);
      if (!p) { notes.push("set_public: needs kind (order|booking|lead) and an existing collection."); continue; }
      s.public = p; changed++;
    } else notes.push(`Unknown op "${line(op)}".`);
  }
  s = cleanSpec(s, notes); // one last pass keeps the whole spec valid whatever the ops did
  return { spec: s, notes, changed };
}

// ---------------- records ----------------
export function statusOf(spec: VApp, coll: string, v: unknown): string {
  const st = spec.collections[coll]?.statuses; if (!st?.length) return "";
  const t = String(v ?? "").trim().toLowerCase();
  return st.find((x) => x.toLowerCase() === t) ?? st.find((x) => safeKey(x) === safeKey(t)) ?? st[0];
}
export function cleanLines(v: unknown): Array<{ id?: string; name: string; qty: number; price: number }> {
  let arr: unknown = v;
  if (typeof v === "string") { try { arr = JSON.parse(v); } catch { arr = []; } }
  if (!Array.isArray(arr)) return [];
  const out: Array<{ id?: string; name: string; qty: number; price: number }> = [];
  for (const l of arr.slice(0, LIMITS.lines)) {
    if (!isObj(l)) continue;
    const name = line(l.name, 80), qty = Math.round(Number(l.qty)), price = round2(Number(l.price));
    if (!name || !(qty >= 1 && qty <= 99) || !(price >= 0 && price < 1e7)) continue;
    const o: { id?: string; name: string; qty: number; price: number } = { name, qty, price };
    const id = str(l.id, 40); if (id) o.id = id;
    out.push(o);
  }
  return out;
}
export function cleanValue(f: Field, v: unknown, now = Date.now(), tz = 330): any {
  if (v === undefined || v === null || v === "") return undefined;
  switch (f.type) {
    case "number": { const n = parseNumber(v); return n === null ? undefined : n; }
    case "money": { const n = parseNumber(v); return n === null ? undefined : round2(n); }
    case "bool": return typeof v === "boolean" ? v : /^(true|yes|y|1|haan|ha)$/i.test(String(v).trim());
    case "date": return parseDate(v, now, tz) || undefined;
    case "time": return parseTime(v) || undefined;
    case "phone": { const t = String(v).replace(/[^0-9+]/g, "").slice(0, 16); return t.replace(/\D/g, "").length >= 6 ? t : undefined; }
    case "select": { const t = line(v, 40).toLowerCase(); const o = (f.options ?? []).find((x) => x.toLowerCase() === t); return o ?? (f.options?.length ? undefined : line(v, 40)); }
    case "longtext": return str(v, LIMITS.long) || undefined;
    case "lines": { const l = cleanLines(v); return l.length ? l : undefined; }
    default: return line(v, 160) || undefined;
  }
}
/** Turns loose input into a stored record body. Throws one clear message when a required field is missing. */
export function cleanRecord(spec: VApp, coll: string, input: unknown, opts: { now?: number; partial?: boolean; prevStatus?: string } = {}): { d: Record<string, any>; status: string } {
  const col = spec.collections[coll]; if (!col) throw new Error(`Unknown collection "${coll}".`);
  const inp = isObj(input) ? input : {};
  const now = opts.now ?? Date.now(), d: Record<string, any> = {}, missing: string[] = [];
  for (const f of col.fields) {
    const raw = inp[f.key] ?? inp[f.label] ?? inp[f.label.toLowerCase()];
    const v = cleanValue(f, raw, now, spec.tz);
    if (v !== undefined) d[f.key] = v; else if (f.required && !opts.partial) missing.push(f.label);
  }
  if (missing.length) throw new Error(`Missing: ${missing.join(", ")}.`);
  // an order that lists its items gets its total from them when none was given
  const hasLines = col.fields.some((f) => f.type === "lines"), tf = col.fields.find((f) => f.key === "total" && f.type === "money");
  if (hasLines && tf && d.total === undefined) {
    const lk = col.fields.find((f) => f.type === "lines")!.key;
    if (Array.isArray(d[lk])) d.total = round2(cleanLines(d[lk]).reduce((a, l) => a + l.price * l.qty, 0));
  }
  const status = col.statuses ? (inp.status !== undefined ? statusOf(spec, coll, inp.status) : opts.prevStatus ?? statusOf(spec, coll, "")) : "";
  return { d, status };
}
export const nextStatus = (spec: VApp, coll: string, cur: string): string | null => {
  const st = spec.collections[coll]?.statuses ?? []; const i = st.indexOf(cur);
  const skip = /cancel|no.?show|reject|lost|void/i;
  for (let j = i + 1; j < st.length; j++) if (!skip.test(st[j])) return st[j];
  return null;
};

/** Prices always come from the stored menu, never from the customer's browser. */
export function buildOrderLines(menu: Rec[], wanted: unknown): { lines: Array<{ id: string; name: string; qty: number; price: number }>; total: number } | { error: string } {
  if (!Array.isArray(wanted) || !wanted.length) return { error: "Your cart is empty." };
  const by = new Map(menu.map((m) => [m.id, m]));
  const merged = new Map<string, number>();
  for (const w of wanted.slice(0, 60)) {
    if (!isObj(w)) continue;
    const id = str(w.id, 40), qty = Math.round(Number(w.qty));
    if (!id || !(qty >= 1)) continue;
    merged.set(id, Math.min(99, (merged.get(id) ?? 0) + qty));
  }
  const lines: Array<{ id: string; name: string; qty: number; price: number }> = [];
  for (const [id, qty] of merged) {
    const m = by.get(id);
    if (!m) return { error: "An item in your cart is no longer on the menu. Please refresh." };
    if (m.d.available === false) return { error: `${line(m.d.name, 60)} is not available right now.` };
    const price = Number(m.d.price);
    if (!Number.isFinite(price) || price < 0) return { error: `${line(m.d.name, 60)} has no price yet.` };
    lines.push({ id, name: line(m.d.name, 80), qty, price: round2(price) });
  }
  if (!lines.length) return { error: "Your cart is empty." };
  if (lines.length > LIMITS.lines) return { error: "Too many different items in one order." };
  return { lines, total: round2(lines.reduce((a, l) => a + l.price * l.qty, 0)) };
}
export const validUpi = (v: unknown) => /^[a-zA-Z0-9._-]{2,64}@[a-zA-Z][a-zA-Z0-9]{1,30}$/.test(String(v ?? "").trim());
export function upiLink(pa: string, name: string, amount: number, note: string): string {
  const q = (v: string) => encodeURIComponent(v);
  return `upi://pay?pa=${q(pa)}&pn=${q(line(name, 40) || "Shop")}&am=${amount.toFixed(2)}&cu=INR&tn=${q(line(note, 40))}`;
}
export const orderCode = (id: string) => id.slice(-5).toUpperCase();

// ---------------- numbers for the blocks ----------------
function recTime(r: Rec, dateField: string | undefined, tz: number): number {
  if (dateField && typeof r.d[dateField] === "string") { const ms = keyToMs(String(r.d[dateField]).slice(0, 10), tz); if (Number.isFinite(ms)) return ms; }
  return r.ts;
}
function inPeriod(ms: number, period: Period | undefined, now: number, tz: number): boolean {
  if (!period || period === "all") return true;
  const k = dayKey(ms, tz), today = dayKey(now, tz);
  if (period === "today") return k === today;
  if (period === "month") return k.slice(0, 7) === today.slice(0, 7);
  const days = period === "7d" ? 7 : 30;
  return k <= today && k > dayKey(now - days * 86400000, tz);
}
function matches(r: Rec, w: Where): boolean {
  const raw = w.field === "status" ? r.status : r.d[w.field];
  const a = raw === undefined || raw === null ? "" : raw;
  const num = (x: unknown) => (typeof x === "number" ? x : parseNumber(x));
  const lower = (x: unknown) => String(x).toLowerCase();
  if (w.op === "in") return Array.isArray(w.value) && w.value.some((x) => lower(x) === lower(a));
  if (w.op === "contains") return lower(a).includes(lower(w.value));
  if (w.op === "eq") return typeof a === "boolean" ? a === (w.value === true || lower(w.value) === "true") : lower(a) === lower(w.value);
  if (w.op === "ne") return typeof a === "boolean" ? a !== (w.value === true || lower(w.value) === "true") : lower(a) !== lower(w.value);
  const x = num(a), y = num(w.value);
  if (x === null || y === null) return false;
  return w.op === "gt" ? x > y : w.op === "gte" ? x >= y : w.op === "lt" ? x < y : x <= y;
}
export function pick(recs: Rec[], coll: string, o: { where?: Where[]; period?: Period; dateField?: string }, now: number, tz: number): Rec[] {
  return recs.filter((r) => r.c === coll && (o.where ?? []).every((w) => matches(r, w)) && inPeriod(recTime(r, o.dateField, tz), o.period, now, tz));
}
export function aggregate(rs: Rec[], agg: Agg, field?: string): number {
  if (agg === "count") return rs.length;
  const nums = rs.map((r) => (field === "status" ? NaN : Number(r.d[field ?? ""]))).filter((n) => Number.isFinite(n));
  if (!nums.length) return 0;
  const sum = nums.reduce((a, b) => a + b, 0);
  return round2(agg === "sum" ? sum : agg === "avg" ? sum / nums.length : agg === "min" ? Math.min(...nums) : Math.max(...nums));
}
export function cellText(f: Field | undefined, v: unknown, cur = "₹"): string {
  if (v === undefined || v === null || v === "") return "";
  if (!f) return String(v);
  if (f.type === "money") return money(Number(v), cur);
  if (f.type === "bool") return v ? "Yes" : "No";
  if (f.type === "lines") return cleanLines(v).map((l) => `${l.qty}× ${l.name}`).join(", ");
  return String(v);
}
export type Model =
  | { type: "stats"; title?: string; items: Array<{ label: string; value: number; text: string }> }
  | { type: "chart"; title?: string; kind: "bar" | "line"; labels: string[]; values: number[]; texts: string[] }
  | { type: "table" | "list"; title?: string; collection: string; columns: Array<{ key: string; label: string }>; rows: Array<{ id: string; status: string; cells: string[]; ts: number }>; count: number; statuses: string[] }
  | { type: "board"; title?: string; collection: string; columns: Array<{ status: string; count: number; items: Array<{ id: string; title: string; sub: string; extra: string; ts: number; next: string | null }> }> }
  | { type: "text"; title?: string; body: string }
  | { type: "form"; title?: string; collection: string; fields: Field[] }
  | { type: "links"; title?: string };

export function compute(b: Block, spec: VApp, recs: Rec[], now = Date.now()): Model {
  const tz = spec.tz, cur = spec.currency;
  if (b.type === "text") return { type: "text", title: b.title, body: b.body ?? "" };
  if (b.type === "links") return { type: "links", title: b.title };
  if (b.type === "stats") {
    return { type: "stats", title: b.title, items: (b.items ?? []).map((it) => {
      const v = aggregate(pick(recs, it.collection, it, now, tz), it.agg, it.field);
      return { label: it.label, value: v, text: it.format === "money" ? money(v, cur) : v.toLocaleString("en-IN", { maximumFractionDigits: 2 }) };
    }) };
  }
  const coll = b.collection ?? "", col = spec.collections[coll];
  if (!col) return { type: "text", title: b.title, body: "This block points to a collection that no longer exists." };
  if (b.type === "form") {
    const keys = b.fields?.length ? b.fields : col.fields.map((f) => f.key);
    return { type: "form", title: b.title, collection: coll, fields: keys.map((k) => col.fields.find((f) => f.key === k)).filter((f): f is Field => !!f && f.type !== "lines") };
  }
  const rs = pick(recs, coll, b, now, tz);
  if (b.type === "chart") {
    const gb = b.groupBy ?? "day", agg = b.agg ?? "count";
    const groups = new Map<string, Rec[]>();
    for (const r of rs) {
      let k: string;
      if (gb === "day") k = dayKey(recTime(r, b.dateField, tz), tz);
      else if (gb === "month") k = dayKey(recTime(r, b.dateField, tz), tz).slice(0, 7);
      else k = String(gb === "status" ? r.status : r.d[gb] ?? "—") || "—";
      (groups.get(k) ?? groups.set(k, []).get(k)!).push(r);
    }
    let keys: string[];
    if (gb === "day") {
      const n = b.period === "30d" ? 30 : b.period === "today" ? 1 : 7;
      keys = Array.from({ length: n }, (_, i) => dayKey(now - (n - 1 - i) * 86400000, tz));
    } else if (gb === "month") keys = [...groups.keys()].sort().slice(-12);
    else keys = [...groups.keys()].sort((a, c) => aggregate(groups.get(c)!, agg, b.field) - aggregate(groups.get(a)!, agg, b.field)).slice(0, 8);
    const values = keys.map((k) => aggregate(groups.get(k) ?? [], agg, b.field));
    return { type: "chart", title: b.title, kind: b.kind ?? "bar", labels: keys.map((k) => (gb === "day" ? k.slice(5) : k)), values, texts: values.map((v) => (b.format === "money" ? money(v, cur) : String(v))) };
  }
  if (b.type === "board") {
    const sts = col.statuses?.length ? col.statuses : ["All"];
    const tf = b.titleField ?? col.fields[0].key;
    const sf = b.subField ?? col.fields.find((f) => f.key !== tf && f.type !== "money")?.key;
    const mf = col.fields.find((f) => f.type === "money");
    return { type: "board", title: b.title, collection: coll, columns: sts.map((s) => {
      const items = rs.filter((r) => (col.statuses ? r.status === s : true)).sort((x, y) => y.ts - x.ts);
      return { status: s, count: items.length, items: items.slice(0, 30).map((r) => ({
        id: r.id, ts: r.ts, next: col.statuses ? nextStatus(spec, coll, r.status) : null,
        title: cellText(col.fields.find((f) => f.key === tf), r.d[tf], cur) || "—",
        sub: sf ? cellText(col.fields.find((f) => f.key === sf), r.d[sf], cur) : "", extra: mf ? cellText(mf, r.d[mf.key], cur) : "",
      })) };
    }) };
  }
  // table + list
  const keys = b.columns?.length ? b.columns : [...(col.statuses ? ["status"] : []), ...col.fields.filter((f) => f.type !== "lines" && f.type !== "longtext").slice(0, col.statuses ? 4 : 5).map((f) => f.key)];
  const sorted = [...rs];
  const sb = b.sortBy;
  if (sb) {
    const f = col.fields.find((x) => x.key === sb);
    sorted.sort((x, y) => {
      const a = sb === "status" ? x.status : x.d[sb], c = sb === "status" ? y.status : y.d[sb];
      const cmp = f && (f.type === "number" || f.type === "money") ? (Number(a) || 0) - (Number(c) || 0) : String(a ?? "").localeCompare(String(c ?? ""));
      return b.desc === false ? cmp : -cmp;
    });
  } else sorted.sort((x, y) => y.ts - x.ts);
  const limit = b.limit ?? 25;
  return {
    type: b.type, title: b.title, collection: coll, count: rs.length, statuses: col.statuses ?? [],
    columns: keys.map((k) => ({ key: k, label: k === "status" ? "Status" : col.fields.find((f) => f.key === k)?.label ?? k })),
    rows: sorted.slice(0, limit).map((r) => ({ id: r.id, status: r.status, ts: r.ts, cells: keys.map((k) => (k === "status" ? r.status : cellText(col.fields.find((f) => f.key === k), r.d[k], cur))) })),
  };
}

// ---------------- CSV import ----------------
export function parseCsv(text: string): string[][] {
  const rows: string[][] = []; let row: string[] = [], cell = "", q = false;
  const src = String(text ?? "").replace(/^\uFEFF/, "");
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (q) { if (ch === '"') { if (src[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; }
    else if (ch === '"') q = true;
    else if (ch === "," || ch === "\t" || ch === ";") { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") { if (ch === "\r" && src[i + 1] === "\n") i++; row.push(cell); cell = ""; if (row.some((c) => c.trim())) rows.push(row); row = []; }
    else cell += ch;
  }
  row.push(cell); if (row.some((c) => c.trim())) rows.push(row);
  return rows.slice(0, 1001);
}
/** CSV with a header row -> record inputs. Headers are matched to fields by key or label, ignoring case and symbols. */
export function csvToInputs(spec: VApp, coll: string, csv: string): { inputs: Array<Record<string, string>>; unmatched: string[] } {
  const col = spec.collections[coll]; if (!col) throw new Error(`Unknown collection "${coll}".`);
  const rows = parseCsv(csv); if (rows.length < 2) return { inputs: [], unmatched: [] };
  const norm = (s: string) => safeKey(s, 60);
  const map = rows[0].map((h) => { const n = norm(h); return n === "status" && col.statuses ? "status" : col.fields.find((f) => f.key === n || norm(f.label) === n)?.key ?? null; });
  const unmatched = rows[0].filter((_, i) => !map[i]).map((h) => line(h, 30)).filter(Boolean);
  const inputs = rows.slice(1).map((r) => { const o: Record<string, string> = {}; map.forEach((k, i) => { if (k && r[i] !== undefined && r[i].trim()) o[k] = r[i].trim(); }); return o; }).filter((o) => Object.keys(o).length);
  return { inputs, unmatched };
}

// ---------------- chat block + public view ----------------
export const fence = (appId: string, page?: string) => "```vapp\n" + JSON.stringify(page ? { app: appId, page } : { app: appId }) + "\n```";
export function parseFence(code: string): { app: string; page?: string } | null {
  try {
    const j = JSON.parse(code);
    const app = String(j?.app ?? ""); if (!/^[A-Za-z0-9_-]{1,80}$/.test(app)) return null;
    const page = j?.page ? safeKey(j.page, 24) : undefined;
    return page ? { app, page } : { app };
  } catch { return null; }
}
export function publicFields(spec: VApp): Field[] {
  const p = spec.public; if (!p) return [];
  const col = spec.collections[p.collection]; if (!col) return [];
  const hide = new Set(["status", "total", "paid", "pay", "source", "payment", "lines"]);
  return col.fields.filter((f) => !hide.has(f.key) && f.type !== "lines");
}

// ---------------- summary for the "Apps" list ----------------
export type AppSummaryInfo = { collections: Array<{ key: string; label: string; fields: number }>; pages: string[]; publicKind: PublicKind | null; upi: boolean; tables: number };
export function summarizeSpec(spec: VApp): AppSummaryInfo {
  return {
    collections: Object.entries(spec.collections).map(([key, c]) => ({ key, label: c.label, fields: c.fields.length })),
    pages: spec.pages.map((p) => p.title),
    publicKind: spec.public?.enabled ? spec.public.kind : null,
    upi: !!spec.public?.upi,
    tables: spec.public?.tables ?? 0,
  };
}

// ---------------- gap audit ----------------
export type Gap = { id: string; title: string; why: string; fix: string; done: boolean };
export function audit(spec: VApp, recs: Rec[]): Gap[] {
  const n = (c: string) => recs.filter((r) => r.c === c).length, has = (c: string) => !!spec.collections[c];
  const g: Gap[] = [];
  const add = (id: string, title: string, why: string, fix: string, done: boolean) => g.push({ id, title, why, fix, done });
  const pub = spec.public;
  if (spec.kind === "restaurant") {
    add("qr_order", "Customers can order from the table by QR", "Waiting for a waiter slows tables and loses orders.", "vapp.publish (order) and print the table QR sheet.", !!pub && pub.kind === "order");
    add("menu_ready", "Menu has at least 8 priced items", "A thin menu page looks unfinished.", "Add items with vapp.data_add or import a CSV.", n("menu") >= 8);
    add("upi", "UPI id set for payment at the table", "Paying at the counter is the slowest step.", "vapp.publish with upi=<id>.", !!pub?.upi);
    add("expenses", "Daily expenses are tracked", "Without costs the sales number says nothing about profit.", "Ask the owner for yesterday's expenses and log them.", n("expenses") > 0);
    add("customers", "Regular customers are saved", "Repeat customers are the cheapest sales.", "Save phone numbers from orders into customers.", n("customers") > 0);
  } else if (spec.kind === "salon") {
    add("booking", "Online booking page", "Phone calls miss bookings when the chair is busy.", "vapp.publish (booking).", !!pub && pub.kind === "booking");
    add("services", "Services with price list", "Clients ask the price first.", "Add services with vapp.data_add.", n("services") >= 5);
    add("customers", "Client list with phone numbers", "Needed for reminders and offers.", "Import or add clients.", n("customers") > 0);
  } else if (spec.kind === "shop") {
    add("products", "Products with stock", "You cannot reorder what you do not count.", "Add products or import a CSV.", n("products") >= 5);
    add("udhaar", "Udhaar (credit) tracked", "Unwritten credit is lost money.", "Log every credit sale.", n("udhaar") > 0);
    add("sales", "Daily sales logged", "Needed for the weekly scorecard.", "Log today's sales.", n("sales") > 0);
  } else if (spec.kind === "freelancer") {
    add("pipeline", "Clients and projects tracked", "Work that is not written down is forgotten.", "Add clients and projects.", n("clients") > 0 && n("projects") > 0);
    add("invoices", "Invoices tracked with due dates", "Late payments are the biggest cash problem.", "Add invoices.", n("invoices") > 0);
    add("lead_form", "Public enquiry form", "Let new clients reach you without DMs.", "vapp.publish (lead).", !!pub);
  } else if (spec.kind === "gym") {
    add("members", "Members with expiry dates", "Renewals are the whole business.", "Import the member list.", n("members") > 0);
    add("payments", "Payments logged", "Shows who paid and who did not.", "Log payments.", n("payments") > 0);
    add("lead_form", "Public join/enquiry form", "Walk-in interest is lost without it.", "vapp.publish (lead).", !!pub);
  }
  const total = recs.length;
  add("data", "Some real data is in the app", "An empty dashboard shows nothing.", "Ask the user for the first few records or a CSV.", total > 0);
  if (has("expenses") && has("orders") && n("orders") > 0) add("margin", "Sales vs expenses is checked weekly", "Revenue is not profit.", "Show a weekly money page.", n("expenses") > 0);
  return g;
}
