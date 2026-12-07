// Browser-side bundler for multi-file code artifacts. Pure string work (no React, no server code), tested in scripts/tests/artifact-bundle.test.mjs.
// It turns a project (index.html + css + js, ES modules, JSX / TSX / TS, JSON, SVG, a Vite-style src/ folder, a public/ folder, several pages)
// into ONE html document that runs inside the artifact sandbox, with no server:
//   - local <link rel=stylesheet> / <script src> are inlined, url(...) and <img src> of local svg / text files become data: URLs;
//   - ES modules are compiled in the page (Babel for jsx / tsx / ts), every relative import is rewritten to a blob: module through an import map
//     (so circular imports work), bare imports (react, recharts, lucide-react ...) load from jsDelivr (+esm) at the version in package.json;
//   - Tailwind (CDN) is switched on when the project uses it, @tailwind / @apply included;
//   - a click on a link to another local .html page asks the viewer to open that page.
// Anything this cannot run (Next.js, servers, Vue / Svelte single-file components ...) is decided in lib/artifact-run.ts and runs in the cloud computer instead.

export type PFile = { path: string; content: string };

export const URL_BABEL_STANDALONE = "https://cdn.jsdelivr.net/npm/@babel/standalone@7.26.4/babel.min.js";
export const URL_TAILWIND_CDN = "https://cdn.tailwindcss.com/3.4.17";
const KEY_BASE = "https://app.venus.invalid/";
const CDN = "https://cdn.jsdelivr.net/npm/";

/* ---------------- paths ---------------- */

export function normPath(p: string): string {
  const out: string[] = [];
  for (const part of String(p ?? "").replace(/\\/g, "/").split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") { if (!out.length) return ""; out.pop(); continue; }
    out.push(part);
  }
  return out.join("/");
}
export const dirOf = (p: string) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");
const join = (dir: string, rel: string) => normPath(dir ? `${dir}/${rel}` : rel);
const ext = (p: string) => (/\.([A-Za-z0-9]+)$/.exec(p)?.[1] ?? "").toLowerCase();
const stripQuery = (s: string) => s.replace(/[?#].*$/, "");

const CODE_EXT = ["js", "mjs", "jsx", "ts", "tsx"];
const ASSET_MIME: Record<string, string> = { svg: "image/svg+xml", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", ico: "image/x-icon", avif: "image/avif", bmp: "image/bmp", woff: "font/woff", woff2: "font/woff2", ttf: "font/ttf", otf: "font/otf", mp3: "audio/mpeg", wav: "audio/wav", ogg: "audio/ogg", mp4: "video/mp4", webm: "video/webm" };
const TEXT_EXT = ["txt", "md", "csv", "tsv", "xml", "yaml", "yml", "html", "htm", "glsl", "frag", "vert", "svg"];
const RESOLVE_EXT = ["", ".tsx", ".ts", ".jsx", ".js", ".mjs", ".json", ".css"];
const b64 = (s: string) => { try { return btoa(unescape(encodeURIComponent(s))); } catch { return ""; } };

/** A file's content as a data: URL (svg and text are kept as text; a file that already holds a data: URL is used as it is). */
export function toDataUrl(path: string, content: string): string | null {
  const t = content.trim();
  if (/^data:[^,]+,/.test(t)) return t;
  const e = ext(path);
  const mime = ASSET_MIME[e];
  if (!mime) return TEXT_EXT.includes(e) ? `data:text/plain;charset=utf-8,${encodeURIComponent(content)}` : null;
  if (e === "svg") return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(content)}`;
  return /^[A-Za-z0-9+/=\s]+$/.test(t) && t.length > 20 ? `data:${mime};base64,${t.replace(/\s+/g, "")}` : null; // base64 text written by the agent
}

/* ---------------- package.json ---------------- */

export function readPackage(files: PFile[]): { dir: string; json: Record<string, any>; deps: Record<string, string> } | null {
  const pk = files.filter((f) => /(^|\/)package\.json$/.test(f.path)).sort((a, b) => a.path.length - b.path.length)[0];
  if (!pk) return null;
  try {
    const json = JSON.parse(pk.content) as Record<string, any>;
    const deps = { ...(json.devDependencies ?? {}), ...(json.dependencies ?? {}) } as Record<string, string>;
    return { dir: dirOf(pk.path), json, deps };
  } catch { return { dir: dirOf(pk.path), json: {}, deps: {} }; }
}

function cleanVersion(v: unknown): string {
  const s = String(v ?? "").trim().replace(/^[\^~>=<v\s]+/, "");
  return /^\d+(\.\d+){0,2}([-+][\w.]+)?$/.test(s) ? s : "";
}
const DEFAULT_VERSIONS: Record<string, string> = { react: "18", "react-dom": "18" };

/** A bare import ("react", "react-dom/client", "@scope/pkg/sub") -> the jsDelivr ES-module URL. */
export function cdnUrl(spec: string, deps: Record<string, string>): string {
  const m = /^((?:@[^/]+\/)?[^/]+)(\/.*)?$/.exec(spec);
  if (!m) return CDN + spec + "/+esm";
  const name = m[1], sub = (m[2] ?? "").replace(/\/+$/, "");
  const ver = cleanVersion(deps[name]) || DEFAULT_VERSIONS[name] || "";
  const at = `${name}${ver ? "@" + ver : ""}`;
  if (/\.css$/i.test(sub)) return `${CDN}${at}${sub}`;
  if (/\.(m?js)$/i.test(sub)) return `${CDN}${at}${sub}/+esm`;
  return `${CDN}${at}${sub}/+esm`;
}

/* ---------------- source scanning ---------------- */

const RE_STATIC = /(?:^|[\s;}])(?:import|export)\s+(?:[^'";]*?\s+from\s+)?(["'])([^"'\n]+)\1/g;
const RE_DYNAMIC = /\bimport\s*\(\s*(["'])([^"'\n]+)\1\s*\)/g;
export function scanSpecs(code: string): string[] {
  const out = new Set<string>();
  for (const re of [RE_STATIC, RE_DYNAMIC]) {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(code))) out.add(m[2]);
  }
  return [...out];
}
const looksLikeModule = (code: string) => /(^|\n)\s*(import\s+[\w{*"']|export\s+(default|const|let|var|function|class|async|\{|\*))/.test(code);
const looksLikeJsx = (code: string) => /<[A-Z][\w.]*[\s/>]|<\/[A-Za-z][\w.]*>|<>|\/>/.test(code);
const jsonForScript = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");

/* ---------------- the bundler ---------------- */

type Mod = { key: string; code: string; lang: "" | "jsx" | "ts" | "tsx"; deps: Record<string, string> };

const IS_REACT_FILE = /(^|\/)(index|main|App|app)\.(jsx|tsx)$/;

/** Which html file is the project's entry (the page shown first). */
export function pickEntry(files: PFile[]): string | null {
  const html = files.map((f) => normPath(f.path)).filter((p) => /\.html?$/i.test(p));
  if (!html.length) return null;
  const score = (p: string) => (/(^|\/)index\.html?$/i.test(p) ? 0 : 10) + p.split("/").length * 2 + (/(^|\/)(node_modules|dist|build|out)\//.test(p) ? 50 : 0);
  return html.sort((a, b) => score(a) - score(b))[0];
}
/** Pages a click may open: every local .html file. */
export const projectPages = (files: PFile[]) => files.map((f) => normPath(f.path)).filter((p) => /\.html?$/i.test(p));

/** When the agent gave only React sources (no index.html), the page and a small entry file are made up. */
function synthesize(files: PFile[]): PFile[] | null {
  const names = new Set(files.map((f) => normPath(f.path)));
  const find = (cands: string[]) => cands.find((c) => names.has(c));
  const main = find(["src/main.jsx", "src/main.tsx", "src/index.jsx", "src/index.tsx", "src/main.js", "src/index.js", "main.jsx", "main.tsx", "index.jsx", "index.tsx"]);
  const app = find(["src/App.jsx", "src/App.tsx", "src/App.js", "App.jsx", "App.tsx", "App.js"]);
  if (!main && !app) return null;
  const extra: PFile[] = [];
  let entry = main;
  if (!entry && app) {
    entry = "src/__venus_main.jsx";
    const rel = "./" + app.replace(/^src\//, "").replace(/\.(jsx|tsx|js)$/, "");
    extra.push({ path: entry, content: `import { createRoot } from "react-dom/client";\nimport App from "${app.startsWith("src/") ? rel : "../" + app.replace(/\.(jsx|tsx|js)$/, "")}";\ncreateRoot(document.getElementById("root")).render(<App />);\n` });
  }
  extra.push({ path: "index.html", content: `<!doctype html><html><head><meta charset="utf-8"><title>App</title></head><body><div id="root"></div><script type="module" src="/${entry}"></script></body></html>` });
  return [...files, ...extra];
}

export function bundleProject(input: PFile[], opts: { entry?: string } = {}): { html: string; entry: string; modules: number; tailwind: boolean; pages: string[] } | null {
  let list = input.map((f) => ({ path: normPath(f.path), content: f.content })).filter((f) => f.path);
  let entry = opts.entry && list.some((f) => f.path === normPath(opts.entry as string)) ? normPath(opts.entry) : pickEntry(list);
  if (!entry) {
    const s = synthesize(list);
    if (!s) return null;
    list = s.map((f) => ({ path: normPath(f.path), content: f.content }));
    entry = "index.html";
  }
  const files = new Map(list.map((f) => [f.path, f.content]));
  const root = dirOf(entry);
  const pkg = readPackage(list);
  const deps = pkg?.deps ?? {};
  const hasReact = Boolean(deps.react) || list.some((f) => IS_REACT_FILE.test(f.path));
  let tailwind = Boolean(deps.tailwindcss) || list.some((f) => /(^|\/)tailwind\.config\.(js|cjs|mjs|ts)$/.test(f.path));

  /* ---- find a file for a specifier ---- */
  const find = (base: string): string | null => {
    const b = normPath(base);
    if (!b) return null;
    for (const e of RESOLVE_EXT) if (files.has(b + e)) return b + e;
    for (const e of RESOLVE_EXT.slice(1)) if (files.has(`${b}/index${e}`)) return `${b}/index${e}`;
    return null;
  };
  // `rel`: html / css references ("style.css", "img/a.png") are relative to the page, unlike a bare import ("react")
  const locate = (spec: string, dir: string, rel = false): string | null => {
    const s = stripQuery(spec);
    if (/^(https?:)?\/\/|^data:|^blob:/.test(s)) return null;
    if (rel && !s.startsWith("/") && !s.startsWith("./") && !s.startsWith("../") && !s.startsWith("@/") && !s.startsWith("~/")) return find(join(dir, s)) ?? find(join(join(root, "public"), s));
    if (s.startsWith("./") || s.startsWith("../")) return find(join(dir, s));
    if (s.startsWith("/")) return find(join(root, s)) ?? find(join(join(root, "public"), s)) ?? find(s.replace(/^\/+/, ""));
    if (s.startsWith("@/") || s.startsWith("~/")) return find(join(join(root, "src"), s.slice(2))) ?? find(join(root, s.slice(2)));
    return null;
  };

  /* ---- modules ---- */
  const mods = new Map<string, Mod>();
  const keyOf = (path: string) => KEY_BASE + path.split("/").map(encodeURIComponent).join("/");
  const cssStyleModule = (path: string, css: string, mod: boolean): string => {
    const needsTw = /@apply|@tailwind|@layer|theme\(/.test(css);
    if (/@tailwind|@import\s+["']tailwindcss/.test(css) || needsTw) tailwind = true;
    const { css: c } = cleanCss(css, dirOf(path));
    return `(function(){var s=document.createElement("style");s.setAttribute("data-file",${JSON.stringify(path)});${needsTw ? 's.type="text/tailwindcss";' : ""}s.textContent=${JSON.stringify(c)};document.head.appendChild(s)})();export default ${mod ? 'new Proxy({},{get:function(_,k){return String(k)}})' : "{}"};`;
  };
  const addModule = (path: string, query = ""): string => {
    const key = keyOf(path) + (query ? "?q=" + encodeURIComponent(query) : "");
    if (mods.has(key)) return key;
    const src = files.get(path) ?? "";
    const e = ext(path);
    const raw: Mod = { key, code: "", lang: "", deps: {} };
    mods.set(key, raw); // set first: circular imports find it
    if (query === "raw") raw.code = `export default ${JSON.stringify(src)};`;
    else if (query === "url" || ASSET_MIME[e] || (TEXT_EXT.includes(e) && !CODE_EXT.includes(e))) {
      raw.code = `export default ${JSON.stringify(toDataUrl(path, src) ?? "")};`;
    } else if (e === "css") raw.code = cssStyleModule(path, src, /\.module\.css$/.test(path));
    else if (e === "json") raw.code = `export default ${/^\s*[\[{"\d-tfn]/.test(src) ? src : "null"};`;
    else {
      const lang = e === "tsx" ? "tsx" : e === "ts" ? "ts" : e === "jsx" ? "jsx" : hasReact && looksLikeJsx(src) ? "jsx" : "";
      raw.lang = lang;
      raw.code = src.replace(/import\.meta\.env/g, "window.__VENUS_ENV__");
      const dir = dirOf(path);
      const specs = scanSpecs(src);
      if (lang === "jsx" || lang === "tsx") specs.push("react/jsx-runtime");
      for (const spec of specs) {
        if (raw.deps[spec]) continue;
        const [bare, q] = [stripQuery(spec), spec.includes("?") ? spec.split("?")[1] : ""];
        const hit = locate(spec, dir);
        if (hit) { raw.deps[spec] = addModule(hit, q); continue; }
        if (/^(https?:)?\/\//.test(spec)) { raw.deps[spec] = spec.startsWith("//") ? "https:" + spec : spec; continue; }
        if (bare.startsWith(".") || bare.startsWith("/") || bare.startsWith("@/") || bare.startsWith("~/")) {
          const miss = `${KEY_BASE}__missing/${encodeURIComponent(bare)}`;
          if (!mods.has(miss)) mods.set(miss, { key: miss, code: `throw new Error(${JSON.stringify(`File not found: ${bare} (imported by ${path})`)});`, lang: "", deps: {} });
          raw.deps[spec] = miss; continue;
        }
        if (/^(node:|fs$|path$|os$|crypto$|child_process$)/.test(bare)) continue;
        if (/\.css$/i.test(bare)) {
          const k = `${KEY_BASE}__css/${encodeURIComponent(bare)}`;
          if (!mods.has(k)) mods.set(k, { key: k, code: `var l=document.createElement("link");l.rel="stylesheet";l.href=${JSON.stringify(cdnUrl(bare, deps))};document.head.appendChild(l);export default {};`, lang: "", deps: {} });
          raw.deps[spec] = k; continue;
        }
        raw.deps[spec] = cdnUrl(bare, deps);
      }
    }
    return key;
  };

  /* ---- css ---- */
  function cleanCss(css: string, dir: string, depth = 0): { css: string } {
    let out = css;
    out = out.replace(/@import\s+(?:url\(\s*)?["']?([^"')\s;]+)["']?\s*\)?\s*([^;]*);?/g, (m, href: string) => {
      if (/^tailwindcss/.test(href)) { tailwind = true; return ""; }
      if (/^(https?:)?\/\//.test(href)) return m;
      const hit = locate(href, dir, true);
      if (hit && depth < 5) return cleanCss(files.get(hit) ?? "", dirOf(hit), depth + 1).css;
      return "";
    });
    out = out.replace(/@tailwind\s+\w+\s*;?/g, () => { tailwind = true; return ""; });
    out = out.replace(/url\(\s*(["']?)([^"')]+)\1\s*\)/g, (m, _q: string, u: string) => {
      if (/^(data:|https?:|#|\/\/)/.test(u)) return m;
      const hit = locate(u, dir, true);
      const d = hit ? toDataUrl(hit, files.get(hit) ?? "") : null;
      return d ? `url("${d}")` : m;
    });
    return { css: out };
  }
  const styleTag = (css: string, dir = root) => {
    const c = cleanCss(css, dir).css;
    const tw = /@apply|@layer|theme\(|@config/.test(css);
    if (tw) tailwind = true;
    return `<style${tw ? ' type="text/tailwindcss"' : ""}>${c.replace(/<\/style/gi, "<\\/style")}</style>`;
  };

  /* ---- the page ---- */
  let html = files.get(entry) ?? "";
  const entries: string[] = [];
  let needBabel = false, inlineN = 0;
  const attr = (tag: string, name: string) => new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i").exec(tag);
  const val = (m: RegExpExecArray | null) => (m ? m[1] ?? m[2] ?? m[3] ?? "" : "");

  html = html.replace(/<link\b[^>]*>/gi, (tag) => {
    const href = val(attr(tag, "href")), rel = val(attr(tag, "rel")).toLowerCase();
    if (!href || /^(https?:)?\/\//.test(href) || href.startsWith("data:")) return tag;
    const hit = locate(href, root, true);
    if (!hit) return /modulepreload|preload/.test(rel) ? "" : tag;
    if (/stylesheet/.test(rel) || ext(hit) === "css") return styleTag(files.get(hit) ?? "", dirOf(hit)).replace(/<style/, () => `<style data-file="${hit}"`);
    if (/modulepreload|preload/.test(rel)) return "";
    const d = toDataUrl(hit, files.get(hit) ?? "");
    return d ? tag.replace(href, () => d) : tag;
  });

  html = html.replace(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi, (full, attrs: string, body: string) => {
    const src = val(attr(attrs, "src")), type = val(attr(attrs, "type")).toLowerCase();
    const isBabel = /text\/babel|text\/jsx/.test(type);
    if (src && /^(https?:)?\/\//.test(src)) return full;
    if (src) {
      const hit = locate(src, root, true);
      if (!hit) return full;
      const code = files.get(hit) ?? "";
      if (isBabel) { needBabel = true; return `<script type="text/babel"${/data-type=["']?module/.test(attrs) ? ' data-type="module"' : ""}>${code.replace(/<\/script/gi, "<\\/script")}</script>`; }
      const e = ext(hit);
      if (type === "module" || e === "jsx" || e === "tsx" || e === "ts" || looksLikeModule(code)) { entries.push(addModule(hit)); return ""; }
      return `<script>${code.replace(/<\/script/gi, "<\\/script")}</script>`;
    }
    if (isBabel) { needBabel = true; return full; }
    if (type === "module" && body.trim()) {
      const virt = `__inline_${inlineN++}.js`;
      files.set(join(root, virt), body);
      entries.push(addModule(join(root, virt)));
      return "";
    }
    return full;
  });

  html = html.replace(/<(img|source|video|audio|input|image|use)\b[^>]*>/gi, (tag) => tag.replace(/\b(src|poster|href|xlink:href)\s*=\s*("([^"]*)"|'([^']*)')/gi, (m, name: string, q: string, a: string, b: string) => {
    const u = a ?? b ?? "";
    if (!u || /^(data:|https?:|#|\/\/|blob:)/.test(u)) return m;
    const hit = locate(u, root, true);
    const d = hit ? toDataUrl(hit, files.get(hit) ?? "") : null;
    return d ? `${name}="${d}"` : m;
  }));
  html = html.replace(/style\s*=\s*"([^"]*url\([^)]*\)[^"]*)"/gi, (m, s: string) => `style="${cleanCss(s, root).css.replace(/"/g, "&quot;")}"`);

  /* ---- the head and the boot script ---- */
  const hasModules = mods.size > 0;
  const transform = [...mods.values()].some((m) => m.lang);
  let headAdd = "";
  if (tailwind) {
    headAdd += `<script src="${URL_TAILWIND_CDN}"></script>`;
    const cfg = [...files.keys()].find((p) => /(^|\/)tailwind\.config\.(js|cjs|mjs|ts)$/.test(p) && dirOf(p) === root) ?? [...files.keys()].find((p) => /(^|\/)tailwind\.config\.(js|cjs|mjs|ts)$/.test(p));
    if (cfg) {
      const code = (files.get(cfg) ?? "").replace(/^\s*import\s[^\n]*$/gm, "").replace(/\bsatisfies\s+\w+/g, "").replace(/:\s*Config\b/g, "").replace(/\/\*\*?[\s\S]*?\*\//g, "").replace(/module\.exports\s*=|export\s+default/, "__tw =");
      headAdd += `<script>try{var __tw;${code.replace(/<\/script/gi, "<\\/script")}\n;if(__tw&&typeof tailwind!=="undefined"){delete __tw.content;delete __tw.plugins;tailwind.config=__tw}}catch(e){}</script>`;
    }
  }
  if (needBabel || transform) headAdd += `<script src="${URL_BABEL_STANDALONE}"></script>`;
  const env = { MODE: "development", DEV: true, PROD: false, SSR: false, BASE_URL: "/" };
  const boot = hasModules || entries.length
    ? `<script>window.__VENUS_ENV__=${jsonForScript(env)};window.process=window.process||{env:{NODE_ENV:"development"}};window.global=window.global||window;window.__VPROJ=${jsonForScript({ mods: [...mods.values()], entries, base: KEY_BASE, entry })};${BOOT_JS}</script>`
    : "";
  const nav = `<script>${NAV_JS.replace("__ROOT__", () => JSON.stringify(dirOf(entry)))}</script>`;
  const pages = projectPages(list);

  if (/<\/head>/i.test(html)) html = html.replace(/<\/head>/i, () => headAdd + "</head>");
  else if (/<head[^>]*>/i.test(html)) html = html.replace(/<head([^>]*)>/i, (_m, a: string) => `<head${a}>${headAdd}`);
  else if (/<html[^>]*>/i.test(html)) html = html.replace(/<html([^>]*)>/i, (_m, a: string) => `<html${a}><head>${headAdd}</head>`);
  else html = `<!doctype html><html><head><meta charset="utf-8">${headAdd}</head><body>${html}</body></html>`;
  const tail = boot + nav;
  html = /<\/body>/i.test(html) ? html.replace(/<\/body>/i, () => tail + "</body>") : html + tail;
  return { html, entry, modules: mods.size, tailwind, pages };
}

/* ---------------- runtime pieces (run inside the sandbox page) ---------------- */

/** Compiles every module (Babel for jsx / ts), rewrites imports, builds the import map from blob: URLs, then loads the entries. */
const BOOT_JS = String.raw`(function(){
var P=window.__VPROJ,post=function(m){try{parent.postMessage(Object.assign({__art:1},m),"*")}catch(e){}};
function fail(m){post({t:"error",msg:m});try{console.error(m)}catch(e){}}
var RE=/(\bfrom\s*|\bimport\s*\(?\s*)(["'])([^"'\n]+)\2/g;
function url(code){try{return URL.createObjectURL(new Blob([code],{type:"text/javascript"}))}catch(e){return "data:text/javascript;base64,"+btoa(unescape(encodeURIComponent(code)))}}
function run(){
var imports={},bad=0;
P.mods.forEach(function(m){
 try{
  var code=m.code;
  if(m.lang){
   var pre=m.lang==="ts"?[["typescript",{allExtensions:true}]]:m.lang==="tsx"?[["react",{runtime:"automatic"}],["typescript",{isTSX:true,allExtensions:true}]]:[["react",{runtime:"automatic"}]];
   code=Babel.transform(code,{presets:pre,sourceType:"module",filename:m.key.split("/").pop()||"m.js",compact:false,retainLines:true}).code;
  }
  code=code.replace(RE,function(a,pre2,q,s){return m.deps[s]?pre2+q+m.deps[s]+q:a});
  imports[m.key]=url(code+"\n//# sourceURL="+m.key);
 }catch(e){bad++;fail("Could not compile "+decodeURIComponent(m.key.replace(P.base,""))+": "+(e&&e.message||e))}
});
var map=document.createElement("script");map.type="importmap";map.textContent=JSON.stringify({imports:imports});document.head.appendChild(map);
P.entries.forEach(function(k){
 var s=document.createElement("script");s.type="module";s.textContent="import "+JSON.stringify(k)+";";
 s.onerror=function(){fail("Could not start "+decodeURIComponent(k.replace(P.base,"")))};document.body.appendChild(s)
});
}
function go(){
 if(P.mods.some(function(m){return m.lang})&&typeof Babel==="undefined"){fail("Babel did not load (check the connection).");return}
 try{run()}catch(e){fail(String(e&&e.message||e))}
}
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",go);else go();
})();`;

/** A click on a link to another local page of the project asks the viewer to open it; # anchors and other links behave as usual. */
const NAV_JS = String.raw`(function(){var R=__ROOT__;
document.addEventListener("click",function(e){var a=e.target&&e.target.closest&&e.target.closest("a[href]");if(!a||e.defaultPrevented)return;
var h=a.getAttribute("href")||"";if(!h||h[0]==="#"||/^(https?:|mailto:|tel:|javascript:|data:|blob:|\/\/)/i.test(h))return;
var p=h.split("#")[0].split("?")[0];if(!/\.html?$/i.test(p))return;
e.preventDefault();parent.postMessage({__art:1,t:"nav",path:p,root:R},"*")},true)})();`;

/** Resolves a link clicked in a page (relative to the project's entry folder) to a project file path. */
export function resolvePagePath(files: PFile[], from: string, href: string): string | null {
  const names = new Set(files.map((f) => normPath(f.path)));
  const p = stripQuery(href);
  const candidates = p.startsWith("/") ? [normPath(join(dirOf(from), p)), normPath(p)] : [join(dirOf(from), p), normPath(p)];
  for (const c of candidates) if (c && names.has(c)) return c;
  return null;
}
