// Server-only. image.search: finds REAL images on the web (Wikimedia Commons, Openverse, or the main picture of a
// page you give), downloads them on the server, stores them privately in Supabase and returns markdown lines
// ("![alt](vimg:path)") that the chat shows from our own site. Nothing is AI-generated.
import type { Def } from "./plugins";
import { safeFetch } from "./net";
import { createSignedUpload, supabaseConfigured } from "@/lib/supabase-server";
import { getAdminDb } from "@/lib/firebase-admin";
import { resolveValue } from "@/lib/vault";
import { getExistingOpenAIKey } from "@/lib/voice-utils";
import { imageEndpoint, imageFromResponse, imageRequestBody, imageSetupCard, imageSize, pickImageProvider, type ImageProvider } from "@/lib/weak-spots-core";

const s = (v: unknown, n = 4000) => String(v ?? "").trim().slice(0, n);
const UA = "AgenticVenus/1.0 (https://agenticvenus.app; image fetch for chat)";
const MAX_BYTES = 6 * 1024 * 1024;
const TYPES: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif" };

type Found = { url: string; title: string; credit: string; license: string; page: string };

const strip = (x: string) => x.replace(/<[^>]*>/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/\s+/g, " ").trim();

async function getJson(url: string): Promise<any | null> {
  try {
    const r = await safeFetch(url, { headers: { "User-Agent": UA, Accept: "application/json" } }, 12_000);
    return r.ok ? await r.json() : null;
  } catch { return null; }
}

async function fromWikimedia(q: string, n: number): Promise<Found[]> {
  const u =
    "https://commons.wikimedia.org/w/api.php?action=query&format=json&generator=search&gsrnamespace=6" +
    `&gsrlimit=${n + 6}&gsrsearch=${encodeURIComponent(q)}&prop=imageinfo&iiprop=url|mime|size|extmetadata&iiurlwidth=1000`;
  const j = await getJson(u);
  const pages = Object.values((j?.query?.pages ?? {}) as Record<string, any>) as any[];
  pages.sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
  const out: Found[] = [];
  for (const p of pages) {
    const ii = p.imageinfo?.[0];
    if (!ii || !TYPES[String(ii.mime)] || (ii.width ?? 0) < 300) continue;
    const md = ii.extmetadata ?? {};
    out.push({
      url: String(ii.thumburl || ii.url),
      title: strip(String(md.ObjectName?.value ?? p.title ?? "").replace(/^File:/, "")).slice(0, 90),
      credit: strip(String(md.Artist?.value ?? "Wikimedia Commons")).slice(0, 60),
      license: strip(String(md.LicenseShortName?.value ?? "")).slice(0, 30),
      page: String(ii.descriptionurl ?? ""),
    });
  }
  return out;
}

async function fromOpenverse(q: string, n: number): Promise<Found[]> {
  const j = await getJson(`https://api.openverse.org/v1/images/?q=${encodeURIComponent(q)}&page_size=${n + 6}&mature=false`);
  return ((j?.results ?? []) as any[]).map((r) => ({
    url: String(r.url ?? ""),
    title: strip(String(r.title ?? "")).slice(0, 90),
    credit: strip(String(r.creator ?? r.source ?? "")).slice(0, 60),
    license: `${String(r.license ?? "").toUpperCase()} ${String(r.license_version ?? "")}`.trim().slice(0, 30),
    page: String(r.foreign_landing_url ?? ""),
  })).filter((f) => /^https:\/\//.test(f.url));
}

/** The main picture of a page: og:image / twitter:image. */
async function fromPage(pageUrl: string): Promise<Found[]> {
  const r = await safeFetch(pageUrl, { headers: { "User-Agent": UA, Accept: "text/html,*/*" } }, 15_000);
  if (!r.ok) throw new Error(`The page answered HTTP ${r.status}.`);
  const html = (await r.text()).slice(0, 400_000);
  const metas = html.match(/<meta\b[^>]*>/gi) ?? [];
  const find = (...names: string[]) => {
    for (const t of metas) {
      const key = /(?:property|name)=["']([^"']+)["']/i.exec(t)?.[1]?.toLowerCase();
      const val = /content=["']([^"']+)["']/i.exec(t)?.[1];
      if (key && val && names.includes(key)) return val.replace(/&amp;/g, "&");
    }
    return "";
  };
  const img = find("og:image", "og:image:url", "twitter:image", "twitter:image:src");
  if (!img) throw new Error("That page has no main image (no og:image).");
  const title = strip(find("og:title", "twitter:title") || /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] || "").slice(0, 90);
  let host = "";
  try { host = new URL(pageUrl).hostname; } catch { /* ignore */ }
  return [{ url: new URL(img, pageUrl).toString(), title, credit: host, license: "", page: pageUrl }];
}

async function download(url: string): Promise<{ bytes: Buffer; ext: string } | null> {
  try {
    const r = await safeFetch(url, { headers: { "User-Agent": UA, Accept: "image/*" } }, 15_000);
    if (!r.ok) return null;
    const type = (r.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
    const ext = TYPES[type];
    if (!ext) return null;
    const len = Number(r.headers.get("content-length") ?? 0);
    if (len > MAX_BYTES) return null;
    const bytes = Buffer.from(await r.arrayBuffer());
    if (bytes.length < 2000 || bytes.length > MAX_BYTES) return null;
    return { bytes, ext };
  } catch { return null; }
}

async function store(uid: string, chatId: string, bytes: Buffer, ext: string): Promise<string> {
  const path = `${uid}/images/${chatId}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}.${ext}`;
  const up = await createSignedUpload(path);
  const r = await fetch(up, {
    method: "PUT",
    headers: { "Content-Type": ext === "jpg" ? "image/jpeg" : `image/${ext}`, "x-upsert": "true" },
    body: new Blob([new Uint8Array(bytes)]),
    signal: AbortSignal.timeout(20_000),
  });
  if (!r.ok) throw new Error(`Could not save the image (storage HTTP ${r.status}).`);
  return path;
}

const safeAlt = (x: string) => x.replace(/[\[\]()\n]/g, " ").replace(/\s+/g, " ").trim().slice(0, 100);

/** Downloads and stores up to `count` of the candidates; returns one markdown block per saved picture. */
async function gather(candidates: Found[], count: number, query: string, ctx: { uid: string; chatId: string }) {
  const out: Array<{ md: string; path: string; alt: string; credit: string }> = [];
  const seen = new Set<string>();
  let lastErr: unknown = null;
  for (const c of candidates) {
    if (out.length >= count) break;
    if (seen.has(c.url)) continue;
    seen.add(c.url);
    const got = await download(c.url);
    if (!got) continue;
    try {
      const path = await store(ctx.uid, ctx.chatId, got.bytes, got.ext);
      const alt = safeAlt(c.title || query || "Image");
      const credit = [c.credit && `by ${c.credit}`, c.license, c.page && `[source](${c.page})`].filter(Boolean).join(" · ");
      out.push({ md: `![${alt}](vimg:${path})${credit ? `\n_Photo ${credit}_` : ""}`, path, alt, credit: [c.credit && `by ${c.credit}`, c.license].filter(Boolean).join(" · ") });
    } catch (e) { lastErr = e; }
  }
  if (!out.length && lastErr) throw lastErr;
  return out;
}

async function find(query: string, count: number): Promise<Found[]> {
  const [w, o] = await Promise.all([fromWikimedia(query, count).catch(() => []), fromOpenverse(query, count).catch(() => [])]);
  return [...w, ...o];
}


/** The owner's own image-provider keys: chat API keys first, then server env keys. Never logged, never shown. */
async function imageKeys(uid: string): Promise<Partial<Record<ImageProvider, string>>> {
  const out: Partial<Record<ImageProvider, string>> = {};
  try {
    const snap = await getAdminDb().collection("users").doc(uid).get();
    const keys = ((snap.data() as { apiKeys?: Record<string, string> } | undefined)?.apiKeys ?? {});
    for (const [prov, field] of [["openai", "openai"], ["gemini", "gemini"], ["xai", "grok"]] as Array<[ImageProvider, string]>) {
      if (keys[field]) { try { out[prov] = await resolveValue(uid, keys[field]); } catch { /* unreadable key: treated as missing */ } }
    }
  } catch { /* env keys below may still work */ }
  if (!out.openai) { const k = await getExistingOpenAIKey(uid).catch(() => null); if (k) out.openai = k; }
  if (!out.openai && process.env.OPENAI_API_KEY) out.openai = process.env.OPENAI_API_KEY;
  if (!out.gemini && (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY)) out.gemini = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
  if (!out.xai && process.env.XAI_API_KEY) out.xai = process.env.XAI_API_KEY;
  return out;
}

const IMAGE_GENERATE: Def = {
  name: "image.generate", risk: "write",
  params: "prompt:string (what to draw, detailed), size?:string (square|portrait|landscape), provider?:openai|gemini|xai, model?:string",
  description:
    "Generate a REAL AI image in the chat with the owner's own provider key (OpenAI gpt-image-1, Google Gemini image, or xAI Grok image, whichever key is saved in Settings → API keys). " +
    "Use it whenever the owner asks to generate/draw/create an image, logo, poster, banner or artwork. The owner approves first because each image costs their provider balance. " +
    "If no key is saved it returns an English setup card: show that card exactly and NEVER substitute a stock photo or claim an image was generated. " +
    "On success paste the returned markdown line unchanged in your reply.",
  run: async (a, _cred, ctx) => {
    if (!ctx) throw new Error("Images can only be generated from a chat.");
    const prompt = s(a.prompt ?? a.description ?? a.text, 2000);
    if (prompt.length < 3) throw new Error("Give a `prompt`: what should the image show?");
    const keys = await imageKeys(ctx.uid);
    const have = { openai: Boolean(keys.openai), gemini: Boolean(keys.gemini), xai: Boolean(keys.xai) };
    const prov = pickImageProvider(have, s(a.provider, 20));
    if (!prov) return imageSetupCard();
    if (!supabaseConfigured()) {
      return `🎨 **Image storage is not set up on this server**\nYour ${prov.label} key is ready, but generated images are stored privately before they can be shown in chat, and that storage (SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY) is missing. I did not generate anything, so you were not billed. Ask the site owner to add the storage keys and redeploy.`;
    }
    const size = imageSize(a.size ?? a.shape);
    const model = s(a.model, 80);
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (prov.id === "gemini") headers["x-goog-api-key"] = keys.gemini!;
    else headers.Authorization = `Bearer ${keys[prov.id]}`;
    let res: Response;
    try {
      res = await fetch(imageEndpoint(prov.id, model), {
        method: "POST", headers,
        body: JSON.stringify(imageRequestBody(prov.id, prompt, size, model)),
        signal: AbortSignal.timeout(90_000),
      });
    } catch (e) {
      throw new Error(`${prov.label} image generation could not be reached (${e instanceof Error ? e.message : "network error"}). No image was made. Try again in a minute.`);
    }
    const json: any = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = s(json?.error?.message ?? json?.error ?? json?.message, 240);
      if (res.status === 401 || res.status === 403) return `🎨 **${prov.label} refused the saved key** (${res.status}${msg ? `: ${msg}` : ""}).\nNo image was generated. Check the key in Settings → API keys (it must be an API key with image access and billing enabled), then ask again.`;
      throw new Error(`${prov.label} could not generate the image (${res.status}${msg ? `: ${msg}` : ""}). No image was made; you may not have been billed. Try a simpler prompt or another provider.`);
    }
    const img = imageFromResponse(prov.id, json);
    if (!img) throw new Error(`${prov.label} answered without an image. Nothing was generated; try again with a clearer prompt.`);
    const bytes = Buffer.from(img.b64, "base64");
    if (bytes.length < 2000 || bytes.length > 12 * 1024 * 1024) throw new Error(`${prov.label} returned an unusable image (${bytes.length} bytes). Nothing was saved.`);
    const ext = img.mime.includes("jpeg") || img.mime.includes("jpg") ? "jpg" : img.mime.includes("webp") ? "webp" : "png";
    const path = await store(ctx.uid, ctx.chatId, bytes, ext);
    const alt = safeAlt(prompt) || "Generated image";
    return `IMAGE GENERATED with ${prov.label} (${model || prov.model}). Paste this line unchanged in your reply, then one short sentence about it:\n\n![${alt}](vimg:${path})\n_AI-generated with ${prov.label}_`;
  },
};

export const VISUAL_TOOLS: Def[] = [
  IMAGE_GENERATE,
  {
    name: "image.search", risk: "read",
    params: "query:string (what the picture shows, 2-6 words), count?:number (1-3, default 2), page_url?:string (instead of query: take the main picture of this web page), queries?:string[] (2-6 different things: ONE picture for each, for cards / a menu / a list)",
    description:
      "Find REAL pictures on the web (Wikimedia Commons and Openverse, or the main image of a page you give) and show them in the chat from our own site. " +
      "Nothing is AI-generated. With query/page_url it returns markdown lines with source credit: paste them UNCHANGED in your reply, each image on its own line (2 or more in a row become a collage automatically). " +
      "With queries (one picture per item) it returns a vimg: path for each item: put it in the `image` field of that item inside a ```cards block. " +
      "Use it when a real photo helps (a place, product, dish, landmark, animal, object). Never invent image URLs.",
    run: async (a, _cred, ctx) => {
      if (!ctx) throw new Error("Images can only be shown from a chat.");
      if (!supabaseConfigured()) throw new Error("Image storage is not set up: add SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in the server environment.");

      const many = (Array.isArray(a.queries) ? a.queries : []).map((q) => s(q, 120)).filter((q) => q.length >= 2).slice(0, 6);
      if (many.length) {
        const rows = await Promise.all(many.map(async (q) => {
          try {
            const got = await gather(await find(q, 1), 1, q, ctx);
            return { q, hit: got[0] ?? null };
          } catch { return { q, hit: null }; }
        }));
        const ok = rows.filter((r) => r.hit);
        if (!ok.length) return `No real images found for these items (${many.join("; ")}). Try simpler English keywords, or show the cards without pictures (use an emoji instead).`;
        const lines = rows.map((r, i) => (r.hit
          ? `${i + 1}. "${r.q}" → image: vimg:${r.hit.path} · credit: ${r.hit.credit || "Wikimedia Commons / Openverse"}`
          : `${i + 1}. "${r.q}" → no picture found (give that card an emoji instead)`));
        return `PICTURES READY (${ok.length} of ${rows.length}). Use each vimg: value as the "image" of the matching card in your \`\`\`cards block (and the credit as its "credit"). Never change a path.\n\n${lines.join("\n")}`;
      }

      const count = Math.min(3, Math.max(1, Math.floor(Number(a.count)) || 2));
      const pageUrl = s(a.page_url, 500);
      const query = s(a.query, 120);
      if (!pageUrl && query.length < 2) throw new Error("Give a `query` (what the picture shows), a list of `queries`, or a `page_url`.");

      const candidates = pageUrl ? await fromPage(pageUrl) : await find(query, count);
      if (!candidates.length) return `No real images found for "${query || pageUrl}". Try other keywords (English works best), or answer without a picture.`;

      const got = await gather(candidates, count, query, ctx);
      if (!got.length) return `Images were found for "${query || pageUrl}" but none could be downloaded. Try other keywords or another page.`;
      return `IMAGES READY (${got.length}). Paste these lines unchanged in your reply, each image on its own line${got.length > 1 ? " (they show as one collage)" : ""}:\n\n${got.map((g) => g.md).join("\n\n")}`;
    },
  },
];
