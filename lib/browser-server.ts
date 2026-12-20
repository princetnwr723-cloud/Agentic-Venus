// Server-only. A real headless Chromium (Playwright) running inside a Vercel function.
// The agent sees a NUMBERED list of the page's buttons/links/inputs and acts by number.
// NEW: ops can also target an element by its visible LABEL (used by recorded recipes).
import chromium from "@sparticuz/chromium";
import { chromium as pw, type Page, type Route } from "playwright-core";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { isPrivateAddress, normalizePublicHttpUrl } from "@/lib/browser-url-safety.mjs";
import { checkFill, classifyField, loginSignature, nextLoginGuard, validationErrorIn, type FieldInfo, type LoginGuardState } from "@/lib/form-field-core";
import { loginScreenNote } from "@/lib/login-card-core";

export type BrowserStorageState = {
  cookies: any[];
  origins: Array<{ origin: string; localStorage: Array<{ name: string; value: string }> }>;
};

export type BrowserSession = {
  url: string;
  cookies: any[];
  /** Full Playwright storage state. Kept server-side when profile persistence is enabled. */
  storageState?: BrowserStorageState;
  savedAt?: number;
  /** Login loop guard: same screen + same error failing again and again stops and asks the user. */
  loginGuard?: LoginGuardState;
};
type Target = { label: string; tag?: string; nth?: number };
export type BrowserOp =
  | { op: "click"; id: number }
  | { op: "type"; id: number; text: string }
  | { op: "secret"; id: number; field: "email" | "username" | "phone" | "password" | "otp" }
  | ({ op: "click_label" } & Target)
  | ({ op: "type_label"; text: string } & Target)
  | ({ op: "secret_label"; field: "email" | "username" | "phone" | "password" | "otp" } & Target)
  | { op: "press"; key: string }
  | { op: "scroll"; dir?: "up" | "down" }
  | { op: "wait"; ms?: number };

type Item = { id: number; tag: string; type: string; label: string; href: string; value: string; field: FieldInfo };

const UA =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";

function normalizeUrl(input: string): string {
  return normalizePublicHttpUrl(input);
}

/** Block private-network requests after redirects as well as at the initial URL. */
async function isSafeNetworkUrl(raw: string, cache: Map<string, Promise<boolean>>): Promise<boolean> {
  let url: URL;
  try { url = new URL(raw); } catch { return false; }
  if (!["http:", "https:"].includes(url.protocol)) return false;
  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") ||
      host.endsWith(".internal") || host.endsWith(".test") || host.endsWith(".invalid") ||
      host.endsWith(".example")) return false;
  if (isIP(host)) return !isPrivateAddress(host);
  const cached = cache.get(host);
  if (cached) return cached;
  const pending: Promise<boolean> = lookup(host, { all: true, verbatim: true }).then((rows: Array<{ address: string }>) =>
    rows.length > 0 && rows.every((row) => !isPrivateAddress(row.address))
  ).catch(() => false);
  cache.set(host, pending);
  return pending;
}

async function tagAll(page: Page): Promise<{ text: string; items: Item[] }> {
  const items: Item[] = await page.evaluate(() => {
    document.querySelectorAll("[data-av]").forEach((e) => e.removeAttribute("data-av"));
    const sel = 'a[href],button,input:not([type=hidden]),textarea,select,[role=button],[role=link],[role=tab],[onclick]';
    const out: Array<{ id: number; tag: string; type: string; label: string; href: string; value: string; field: Record<string, string> }> = [];
    let n = 0;
    for (const el of Array.from(document.querySelectorAll<HTMLElement>(sel))) {
      if (n >= 70) break;
      const r = el.getBoundingClientRect();
      const st = getComputedStyle(el);
      if (r.width < 2 || r.height < 2 || st.visibility === "hidden" || st.display === "none") continue;
      el.setAttribute("data-av", String(n));
      const tagName = el.tagName.toLowerCase();
      const type = el.getAttribute("type") || "";
      const label = (
        el.getAttribute("aria-label") || (el as HTMLInputElement).placeholder || el.innerText ||
        el.getAttribute("title") || el.getAttribute("name") || ""
      ).replace(/\s+/g, " ").trim().slice(0, 70);
      const value = type === "password" || !("value" in el) ? "" : String((el as HTMLInputElement).value).slice(0, 40);
      // every signal the page gives about what this field wants (label text, placeholder,
      // autocomplete, name, id) — the fill guard reads these before anything is typed
      const labelledBy = (el.getAttribute("aria-labelledby") || "").split(/\s+/).map((i) => document.getElementById(i)?.innerText || "").join(" ");
      const labelEl = el.id ? document.querySelector(`label[for="${CSS.escape(el.id)}"]`) : el.closest("label");
      const field = {
        type, label: (labelEl?.textContent || labelledBy || "").replace(/\s+/g, " ").trim().slice(0, 70),
        placeholder: (el as HTMLInputElement).placeholder || "", autocomplete: el.getAttribute("autocomplete") || "",
        name: el.getAttribute("name") || "", id: el.id || "", ariaLabel: el.getAttribute("aria-label") || "",
      };
      out.push({ id: n, tag: tagName, type, label, href: tagName === "a" ? (el.getAttribute("href") || "").slice(0, 80) : "", value, field });
      n++;
    }
    return out;
  });
  const text = items
    .map((i) => {
      const kind = i.tag === "input" || i.tag === "textarea" ? classifyField(i.field) : "other";
      return `[${i.id}] ${i.tag}${i.type ? `(${i.type})` : ""}${kind !== "other" ? ` wants=${kind}` : ""} "${i.label}"${i.value ? ` value="${i.value}"` : ""}${i.href ? ` -> ${i.href}` : ""}`;
    })
    .join("\n");
  return { text, items };
}

async function snapshot(page: Page, log: string[], guardNote = ""): Promise<string> {
  const { text: elements, items } = await tagAll(page);
  const loginNote = loginScreenNote(items.filter((i) => i.tag === "input" || i.tag === "textarea")
    .map((i) => ({ kind: classifyField(i.field), label: [i.field.label, i.field.placeholder, i.field.ariaLabel].filter(Boolean).join(" ") })));
  const text = await page.evaluate(() => document.body?.innerText || "").catch(() => "");
  const title = await page.title().catch(() => "");
  const formError = validationErrorIn(text);
  return [
    guardNote,
    loginNote,
    formError ? `FORM ERROR (the site refused — read this, do NOT repeat the same value): ${formError}` : "",
    log.length ? `ACTIONS:\n${log.join("\n")}\n` : "",
    `URL: ${page.url()}`,
    `TITLE: ${title}`,
    `ELEMENTS (use these numbers in ops):\n${elements || "(none found)"}`,
    `PAGE TEXT:\n${text.replace(/\n\s*\n+/g, "\n").slice(0, 2500)}`,
  ].filter(Boolean).join("\n").slice(0, 7000);
}

const el = (page: Page, id: number) => page.locator(`[data-av="${Number(id)}"]`).first();

/** Finds an element id by visible label: exact match first, then a forgiving contains-match. */
function resolveLabel(items: Item[], t: Target): number {
  const want = t.label.trim().toLowerCase();
  const byTag = (i: Item) => !t.tag || i.tag === t.tag;
  let hits = items.filter((i) => i.label.toLowerCase() === want && byTag(i));
  if (!hits.length) hits = items.filter((i) => want.length >= 3 && i.label.toLowerCase().includes(want) && byTag(i));
  if (!hits.length) hits = items.filter((i) => i.label.toLowerCase() === want);
  const hit = hits[t.nth ?? 0] ?? hits[0];
  if (!hit) throw new Error(`no element labelled "${t.label}"`);
  return hit.id;
}

export async function runBrowser(input: {
  session?: BrowserSession | null;
  url?: string;
  ops?: BrowserOp[];
  creds?: Partial<Record<"email" | "username" | "phone" | "password" | "otp", string>>;
}): Promise<{ snapshot: string; session: BrowserSession }> {
  const target = input.url ? normalizeUrl(input.url) : input.session?.url;
  if (!target) throw new Error("No page is open yet — give a url.");

  const browser = await pw.launch({ args: chromium.args, executablePath: await chromium.executablePath(), headless: true });
  try {
    const saved = input.session?.storageState;
    const ctx = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      userAgent: UA,
      ...(saved ? { storageState: saved } : {}),
    });
    // Backward compatibility for sessions created before full storageState support.
    if (!saved && input.session?.cookies?.length) await ctx.addCookies(input.session.cookies).catch(() => {});
    const page = await ctx.newPage();
    page.setDefaultTimeout(8000);
    const dnsSafetyCache = new Map<string, Promise<boolean>>();
    await page.route("**/*", async (route: Route) => {
      const safe = await isSafeNetworkUrl(route.request().url(), dnsSafetyCache);
      if (!safe) {
        await route.abort("blockedbyclient").catch(() => {});
        return;
      }
      await route.continue().catch(() => {});
    });
    await page.goto(target, { waitUntil: "domcontentloaded", timeout: 20_000 });
    await page.waitForTimeout(800);
    let items = (await tagAll(page)).items;

    const log: string[] = [];
    for (const op of (input.ops ?? []).slice(0, 12)) {
      try {
        // Refresh labels and IDs because a prior action may have changed the DOM.
        items = (await tagAll(page)).items;
        const before = page.url();
        if (op.op === "click" || op.op === "click_label") {
          const id = op.op === "click" ? op.id : resolveLabel(items, op);
          await el(page, id).click({ timeout: 6000 });
          log.push(op.op === "click" ? `clicked [${id}]` : `clicked "${op.label}"`);
          await page.waitForTimeout(1200);
          if (page.url() !== before) { log.push("page changed — remaining actions skipped, look at the new page below"); break; }
        } else if (op.op === "type" || op.op === "type_label") {
          const id = op.op === "type" ? op.id : resolveLabel(items, op);
          const item = items.find((i) => i.id === id);
          const chk = item ? checkFill(item.field, String(op.text ?? ""), "text") : { ok: true as const };
          if (!chk.ok) { log.push(`BLOCKED type: ${chk.reason} ${chk.ask}`); break; }
          await el(page, id).fill(String(op.text ?? ""), { timeout: 6000 });
          log.push(op.op === "type" ? `typed into [${id}]` : `typed into "${op.label}"`);
        } else if (op.op === "secret" || op.op === "secret_label") {
          const v = input.creds?.[op.field];
          if (!v) throw new Error(`no saved ${op.field} — use need_login first`);
          const id = op.op === "secret" ? op.id : resolveLabel(items, op);
          const item = items.find((i) => i.id === id);
          const chk = item ? checkFill(item.field, v, op.field) : { ok: true as const };
          if (!chk.ok) { log.push(`BLOCKED secret ${op.field}: ${chk.reason} ${chk.ask} This screen is an earlier login step: ask for ONLY the field this screen shows; the ${op.field} already entered is saved and will be used on its own screen - do not ask for it again.`); break; }
          await el(page, id).fill(v, { timeout: 6000 });
          log.push(`filled ${op.field} (hidden)`);
        } else if (op.op === "press") {
          await page.keyboard.press(String(op.key || "Enter"));
          log.push(`pressed ${op.key}`);
          await page.waitForTimeout(1200);
          if (page.url() !== before) { log.push("page changed — remaining actions skipped"); break; }
        } else if (op.op === "scroll") {
          await page.mouse.wheel(0, op.dir === "up" ? -700 : 700);
          log.push(`scrolled ${op.dir === "up" ? "up" : "down"}`);
          await page.waitForTimeout(400);
        } else if (op.op === "wait") {
          await page.waitForTimeout(Math.min(Math.max(Number(op.ms) || 1000, 200), 4000));
          log.push("waited");
        }
      } catch (e) {
        log.push(`FAILED ${op.op}: ${(e instanceof Error ? e.message : "error").split("\n")[0].slice(0, 120)}`);
        break;
      }
    }

    const bodyText = await page.evaluate(() => document.body?.innerText || "").catch(() => "");
    const formError = validationErrorIn(bodyText);
    const guard = nextLoginGuard(input.session?.loginGuard, loginSignature(page.url(), formError), Boolean(formError));
    const guardNote = guard.stop
      ? "LOGIN LOOP GUARD: this same login screen has refused 3 times. STOP retrying. Ask the user with ask_user / need_login for the correct username or password (private card), or hand over with Take control. Do not type the same value again."
      : "";
    const snap = await snapshot(page, log, guardNote);
    const storageState = await ctx.storageState();
    const cookies = storageState.cookies ?? (await ctx.cookies());
    return {
      snapshot: snap,
      session: {
        url: page.url(),
        cookies,
        storageState: {
          cookies,
          origins: storageState.origins ?? [],
        },
        savedAt: Date.now(),
        loginGuard: guard.state,
      },
    };
  } finally {
    await browser.close().catch(() => {});
  }
}