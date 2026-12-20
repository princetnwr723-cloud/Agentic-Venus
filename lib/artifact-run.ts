// Decides HOW a code project is run for its Preview, and builds the shell scripts for the cloud computer. Pure (no server code, no React):
// tested in scripts/tests/artifact-run.test.mjs.
//   browser - runs in the sandboxed page in the browser (static sites, Vite / React apps without server code, small JS / Python scripts)
//   web     - needs a real server: Next.js, Nuxt, Astro, SvelteKit, Angular, Express, Flask, FastAPI, Streamlit, Django, Go, Rust, PHP ...
//             runs in the cloud computer (E2B) and the preview shows its public address
//   cli     - a program that prints (Go, Rust, C, C++, Java, Ruby, PHP, Bash, ...): runs in the cloud computer, the output is shown
import { readPackage, dirOf, normPath, type PFile } from "./artifact-bundle.ts";

export type RunPlan =
  | { mode: "browser"; why: string }
  | { mode: "web"; label: string; port: number; dir: string; install: string; start: string; env: Record<string, string>; ensure: string }
  | { mode: "cli"; label: string; dir: string; command: string; ensure: string }
  | { mode: "none"; why: string };

export const MAX_RUN_FILES = 80;
export const MAX_RUN_BYTES = 1_500_000;
const ext = (p: string) => (/\.([A-Za-z0-9]+)$/.exec(p)?.[1] ?? "").toLowerCase();
const q = (s: string) => "'" + s.replace(/'/g, "'\\''") + "'";

/** Keeps only safe relative paths and bounds the size. */
export function safeProjectFiles(files: PFile[]): PFile[] {
  const out: PFile[] = [];
  let bytes = 0;
  for (const f of files) {
    const path = normPath(f.path);
    if (!path || path.length > 160 || /(^|\/)(\.git|node_modules)(\/|$)/.test(path)) continue;
    const content = String(f.content ?? "");
    bytes += content.length;
    if (bytes > MAX_RUN_BYTES || out.length >= MAX_RUN_FILES) break;
    out.push({ path, content });
  }
  return out;
}

/* ---------------- what a project uses ---------------- */

const HEAVY_JS = ["next", "nuxt", "nuxt3", "@sveltejs/kit", "svelte", "astro", "@angular/core", "@remix-run/react", "@remix-run/node", "remix", "gatsby", "express", "fastify", "koa", "hono", "@nestjs/core", "@hono/node-server", "electron", "prisma", "@prisma/client", "mongoose", "sqlite3", "better-sqlite3", "pg", "mysql2", "socket.io", "ws", "react-scripts", "@vue/cli-service", "vue", "solid-start", "@builder.io/qwik", "expo", "react-native", "webpack-dev-server", "parcel", "snowpack", "ember-source", "@docusaurus/core", "vitepress", "eleventy", "@11ty/eleventy", "hexo", "hugo-bin", "preact-cli", "nodemon"];
const PY_WEB: Array<[RegExp, string]> = [
  [/^\s*(?:from|import)\s+streamlit\b/m, "streamlit"],
  [/^\s*(?:from|import)\s+gradio\b/m, "gradio"],
  [/^\s*(?:from|import)\s+fastapi\b/m, "fastapi"],
  [/^\s*(?:from|import)\s+flask\b/m, "flask"],
  [/^\s*(?:from|import)\s+django\b/m, "django"],
  [/^\s*(?:from|import)\s+(?:bottle|aiohttp|tornado|sanic|quart|starlette|uvicorn|dash|nicegui|reflex)\b/m, "python-web"],
];
const PIP_NAME: Record<string, string> = { cv2: "opencv-python-headless", PIL: "pillow", sklearn: "scikit-learn", yaml: "pyyaml", bs4: "beautifulsoup4", dotenv: "python-dotenv", jwt: "pyjwt", dateutil: "python-dateutil", docx: "python-docx", pptx: "python-pptx", fitz: "pymupdf", serial: "pyserial", Crypto: "pycryptodome", telegram: "python-telegram-bot", discord: "discord.py" };
const PY_STD = new Set("os sys re json math time datetime random collections itertools functools typing pathlib subprocess threading asyncio http urllib socket csv sqlite3 hashlib base64 uuid argparse logging unittest dataclasses enum abc io shutil tempfile glob string textwrap copy pickle struct heapq bisect decimal fractions statistics operator contextlib traceback warnings secrets queue signal platform getpass zipfile gzip tarfile html xml email smtplib ssl select selectors mimetypes webbrowser tkinter turtle curses cmd code ast dis inspect importlib types weakref gc __future__ numbers cmath array calendar locale gettext sched concurrent multiprocessing ctypes zlib bz2 lzma configparser fnmatch linecache pprint reprlib shlex tomllib wave binascii codecs unicodedata difflib".split(" "));

/** pip packages a Python project imports (from requirements.txt when it has one). */
export function inferPipPackages(files: PFile[]): string[] {
  const req = files.find((f) => /(^|\/)requirements\.txt$/i.test(f.path));
  if (req) return [];
  const local = new Set(files.filter((f) => ext(f.path) === "py").map((f) => f.path.split("/").pop()!.replace(/\.py$/, "")));
  const dirs = new Set(files.map((f) => f.path.split("/")[0]));
  const found = new Set<string>();
  for (const f of files) {
    if (ext(f.path) !== "py") continue;
    for (const m of f.content.matchAll(/^\s*(?:from|import)\s+([A-Za-z_][\w]*)/gm)) {
      const n = m[1];
      if (PY_STD.has(n) || local.has(n) || dirs.has(n)) continue;
      found.add(PIP_NAME[n] ?? n);
    }
  }
  return [...found].slice(0, 30);
}

/** npm packages a Node project (without package.json) requires / imports. */
export function inferNpmPackages(files: PFile[]): string[] {
  if (files.some((f) => /(^|\/)package\.json$/.test(f.path))) return [];
  const builtin = new Set("fs path os http https url crypto stream events util child_process net dns zlib readline buffer assert tls cluster querystring string_decoder timers worker_threads perf_hooks process module vm".split(" "));
  const found = new Set<string>();
  for (const f of files) {
    if (!["js", "mjs", "cjs", "ts"].includes(ext(f.path))) continue;
    for (const m of f.content.matchAll(/(?:require\(\s*|from\s+|import\s+|import\(\s*)["']([^"'./][^"']*)["']/g)) {
      let n = m[1].replace(/^node:/, "");
      const parts = n.split("/");
      n = n.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0];
      if (!builtin.has(n)) found.add(n);
    }
  }
  return [...found].slice(0, 30);
}

function detectPort(files: PFile[], fallback = 3000): number {
  for (const f of files) {
    if (!["js", "mjs", "ts", "py", "go", "rs", "rb", "php", "java"].includes(ext(f.path))) continue;
    const m = /(?:listen\(\s*|ListenAndServe\(\s*"[^"]*:|port\s*[=:]\s*|PORT\s*(?:\|\||or|:-)\s*|--port[= ]|bind\([^)]*:)(\d{4,5})\b/i.exec(f.content);
    if (m) { const n = Number(m[1]); if (n >= 1024 && n <= 65000) return n; }
  }
  return fallback;
}

const NODE_ENSURE = `command -v node >/dev/null 2>&1 && [ "$(node -p 'process.versions.node.split(".")[0]')" -ge 18 ] || { (curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash - ) >/dev/null 2>&1; sudo -E apt-get -o DPkg::Lock::Timeout=300 install -y nodejs >/dev/null 2>&1; }`;
const PY_ENSURE = `command -v python3 >/dev/null 2>&1 || sudo -E apt-get -o DPkg::Lock::Timeout=300 install -y python3 python3-pip >/dev/null 2>&1; command -v pip3 >/dev/null 2>&1 || sudo -E apt-get -o DPkg::Lock::Timeout=300 install -y python3-pip >/dev/null 2>&1`;
const apt = (pkgs: string) => `sudo -E apt-get -o DPkg::Lock::Timeout=300 install -y ${pkgs} >/dev/null 2>&1`;

/* ---------------- single-file programs (cli) ---------------- */

type Lang = { label: string; ensure: string; cmd: (f: string, dir: string) => string };
const LANGS: Record<string, Lang> = {
  py: { label: "Python", ensure: PY_ENSURE, cmd: (f) => `python3 -u ${q(f)}` },
  js: { label: "Node.js", ensure: NODE_ENSURE, cmd: (f) => `node ${q(f)}` },
  mjs: { label: "Node.js", ensure: NODE_ENSURE, cmd: (f) => `node ${q(f)}` },
  cjs: { label: "Node.js", ensure: NODE_ENSURE, cmd: (f) => `node ${q(f)}` },
  ts: { label: "TypeScript", ensure: NODE_ENSURE, cmd: (f) => `npx --yes tsx ${q(f)}` },
  go: { label: "Go", ensure: `command -v go >/dev/null 2>&1 || ${apt("golang-go")}`, cmd: (f) => `go run ${q(f)}` },
  rs: { label: "Rust", ensure: `command -v rustc >/dev/null 2>&1 || (curl -fsSL https://sh.rustup.rs | sh -s -- -y --profile minimal >/dev/null 2>&1; . "$HOME/.cargo/env")`, cmd: (f) => `rustc ${q(f)} -o /tmp/rs_out && /tmp/rs_out` },
  c: { label: "C", ensure: `command -v gcc >/dev/null 2>&1 || ${apt("build-essential")}`, cmd: (f) => `gcc ${q(f)} -o /tmp/c_out -lm && /tmp/c_out` },
  cpp: { label: "C++", ensure: `command -v g++ >/dev/null 2>&1 || ${apt("build-essential")}`, cmd: (f) => `g++ -std=c++17 ${q(f)} -o /tmp/cpp_out && /tmp/cpp_out` },
  cc: { label: "C++", ensure: `command -v g++ >/dev/null 2>&1 || ${apt("build-essential")}`, cmd: (f) => `g++ -std=c++17 ${q(f)} -o /tmp/cpp_out && /tmp/cpp_out` },
  java: { label: "Java", ensure: `command -v javac >/dev/null 2>&1 || ${apt("default-jdk-headless")}`, cmd: (f) => `java ${q(f)}` },
  rb: { label: "Ruby", ensure: `command -v ruby >/dev/null 2>&1 || ${apt("ruby")}`, cmd: (f) => `ruby ${q(f)}` },
  php: { label: "PHP", ensure: `command -v php >/dev/null 2>&1 || ${apt("php-cli")}`, cmd: (f) => `php ${q(f)}` },
  sh: { label: "Bash", ensure: "true", cmd: (f) => `bash ${q(f)}` },
  bash: { label: "Bash", ensure: "true", cmd: (f) => `bash ${q(f)}` },
  lua: { label: "Lua", ensure: `command -v lua5.4 >/dev/null 2>&1 || ${apt("lua5.4")}`, cmd: (f) => `lua5.4 ${q(f)}` },
  pl: { label: "Perl", ensure: "true", cmd: (f) => `perl ${q(f)}` },
  r: { label: "R", ensure: `command -v Rscript >/dev/null 2>&1 || ${apt("r-base-core")}`, cmd: (f) => `Rscript ${q(f)}` },
  kt: { label: "Kotlin", ensure: `command -v kotlinc >/dev/null 2>&1 || ${apt("kotlin")}`, cmd: (f) => `kotlinc ${q(f)} -include-runtime -d /tmp/k.jar && java -jar /tmp/k.jar` },
  swift: { label: "Swift", ensure: "command -v swift >/dev/null 2>&1", cmd: (f) => `swift ${q(f)}` },
  dart: { label: "Dart", ensure: `command -v dart >/dev/null 2>&1 || ${apt("dart")}`, cmd: (f) => `dart run ${q(f)}` },
  cs: { label: "C#", ensure: `command -v dotnet >/dev/null 2>&1 || ${apt("dotnet-sdk-8.0")}`, cmd: (f) => `dotnet script ${q(f)}` },
  zig: { label: "Zig", ensure: "command -v zig >/dev/null 2>&1", cmd: (f) => `zig run ${q(f)}` },
  jl: { label: "Julia", ensure: `command -v julia >/dev/null 2>&1 || ${apt("julia")}`, cmd: (f) => `julia ${q(f)}` },
  sql: { label: "SQLite", ensure: "command -v sqlite3 >/dev/null 2>&1 || true", cmd: (f) => `sqlite3 :memory: < ${q(f)}` },
};
export const RUNNABLE_LANGS = Object.keys(LANGS);

function pickMain(files: PFile[], e: string): PFile | undefined {
  const same = files.filter((f) => ext(f.path) === e);
  const names = ["main", "index", "app", "server", "run", "program", "script"];
  for (const n of names) { const hit = same.find((f) => new RegExp(`(^|/)${n}\\.${e}$`).test(f.path)); if (hit) return hit; }
  return same.find((f) => /if\s+__name__\s*==|func\s+main\s*\(|fn\s+main\s*\(|int\s+main\s*\(|public\s+static\s+void\s+main|^\s*#!/m.test(f.content)) ?? same[0];
}

/* ---------------- the plan ---------------- */

const VITE_ENV = { __VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS: ".e2b.app,.e2b.dev,.e2b.run" };

function npmInstall(files: PFile[], dir: string): string {
  const has = (n: string) => files.some((f) => normPath(f.path) === normPath(`${dir}/${n}`));
  if (has("pnpm-lock.yaml")) return `(corepack enable >/dev/null 2>&1; pnpm install --no-frozen-lockfile) || npm install --no-audit --no-fund --loglevel=error --legacy-peer-deps`;
  if (has("yarn.lock")) return `(corepack enable >/dev/null 2>&1; yarn install) || npm install --no-audit --no-fund --loglevel=error --legacy-peer-deps`;
  return `npm install --no-audit --no-fund --loglevel=error || npm install --no-audit --no-fund --loglevel=error --legacy-peer-deps`;
}

function jsWebPlan(files: PFile[], pkg: NonNullable<ReturnType<typeof readPackage>>): Extract<RunPlan, { mode: "web" }> {
  const { deps, json, dir } = pkg;
  const scripts = (json.scripts ?? {}) as Record<string, string>;
  const port = 3000;
  const env: Record<string, string> = { PORT: String(port), HOST: "0.0.0.0", HOSTNAME: "0.0.0.0", BROWSER: "none", NODE_ENV: "development", ...VITE_ENV };
  const base = { mode: "web" as const, port, dir, install: npmInstall(files, dir), env, ensure: NODE_ENSURE };
  const has = (n: string) => Boolean(deps[n]);
  if (has("next")) return { ...base, label: "Next.js", start: `npx next dev -H 0.0.0.0 -p ${port}` };
  if (has("nuxt") || has("nuxt3")) return { ...base, label: "Nuxt", start: `npx nuxt dev --host 0.0.0.0 --port ${port}` };
  if (has("astro")) return { ...base, label: "Astro", start: `npx astro dev --host 0.0.0.0 --port ${port}` };
  if (has("@sveltejs/kit")) return { ...base, label: "SvelteKit", start: `npx vite dev --host 0.0.0.0 --port ${port}` };
  if (has("@angular/core")) return { ...base, label: "Angular", start: `npx ng serve --host 0.0.0.0 --port ${port} --disable-host-check` };
  if (has("gatsby")) return { ...base, label: "Gatsby", start: `npx gatsby develop -H 0.0.0.0 -p ${port}` };
  if (has("react-scripts")) return { ...base, label: "Create React App", start: "npm start", env: { ...env, DANGEROUSLY_DISABLE_HOST_CHECK: "true", WDS_SOCKET_PORT: "0" } };
  if (has("@remix-run/react") || has("remix")) return { ...base, label: "Remix", start: scripts.dev ? "npm run dev" : "npx remix vite:dev --host 0.0.0.0 --port 3000" };
  if (has("vite") && (has("vue") || has("svelte") || has("solid-js") || has("@vitejs/plugin-vue"))) return { ...base, label: has("vue") ? "Vue (Vite)" : has("svelte") ? "Svelte (Vite)" : "Vite", start: `npx vite --host 0.0.0.0 --port ${port}` };
  if (has("vite")) return { ...base, label: "Vite", start: `npx vite --host 0.0.0.0 --port ${port}` };
  if (has("vue") || has("@vue/cli-service")) return { ...base, label: "Vue", start: scripts.serve ? `npm run serve -- --host 0.0.0.0 --port ${port}` : "npm start" };
  if (scripts.start) return { ...base, label: has("express") ? "Express" : "Node.js app", port: detectPort(files, port), start: "npm start" };
  if (scripts.dev) return { ...base, label: "Node.js app", port: detectPort(files, port), start: "npm run dev" };
  const main = typeof json.main === "string" ? json.main : ["server.js", "app.js", "index.js", "main.js", "server.mjs", "index.mjs"].find((n) => files.some((f) => normPath(f.path) === normPath(`${dir}/${n}`))) ?? "index.js";
  return { ...base, label: has("express") ? "Express" : "Node.js app", port: detectPort(files, port), start: `node ${q(main)}` };
}

function pyWebPlan(files: PFile[], kind: string): Extract<RunPlan, { mode: "web" }> | null {
  const py = files.filter((f) => ext(f.path) === "py");
  const port = detectPort(files, 3000);
  const entry = pickMain(files, "py") ?? py[0];
  if (!entry) return null;
    const dir = dirOf(entry.path);
  const rel = entry.path.split("/").pop()!;
  const env: Record<string, string> = { PORT: String(port), PYTHONUNBUFFERED: "1", GRADIO_SERVER_NAME: "0.0.0.0", GRADIO_SERVER_PORT: String(port), STREAMLIT_SERVER_HEADLESS: "true" };
  const req = files.find((f) => /(^|\/)requirements\.txt$/i.test(f.path));
  const pkgs = inferPipPackages(files);
  const add = kind === "fastapi" ? ["uvicorn[standard]"] : kind === "streamlit" ? ["streamlit"] : kind === "gradio" ? ["gradio"] : kind === "flask" ? ["flask"] : [];
  const pipList = [...new Set([...pkgs, ...add])];
  const reqPath = req ? `"$PROJECT_ROOT/${req.path}"` : "";
  const install = `${req ? `pip3 install --user -q -r ${reqPath} || pip3 install --user --break-system-packages -q -r ${reqPath}` : "true"}; ${pipList.length ? `pip3 install --user -q ${pipList.map(q).join(" ")} || pip3 install --user --break-system-packages -q ${pipList.map(q).join(" ")}` : "true"}`;
  const base = { mode: "web" as const, port, dir, install, env, ensure: PY_ENSURE };
  if (kind === "streamlit") return { ...base, label: "Streamlit", start: `python3 -m streamlit run ${q(rel)} --server.port ${port} --server.address 0.0.0.0 --server.headless true --server.enableCORS false --server.enableXsrfProtection false` };
  if (kind === "gradio") return { ...base, label: "Gradio", start: `python3 -u ${q(rel)}` };
  if (kind === "fastapi") {
    const appFile = py.find((f) => /\bFastAPI\s*\(/.test(f.content)) ?? entry;
    const af = appFile.path.split("/").pop()!.replace(/\.py$/, "");
    const varName = /^(\w+)\s*=\s*FastAPI\s*\(/m.exec(appFile.content)?.[1] ?? "app";
    return { ...base, dir: dirOf(appFile.path), label: "FastAPI", start: `python3 -m uvicorn ${af}:${varName} --host 0.0.0.0 --port ${port}` };
  }
  if (kind === "flask") {
    const appFile = py.find((f) => /\bFlask\s*\(/.test(f.content)) ?? entry;
    const af = appFile.path.split("/").pop()!.replace(/\.py$/, "");
    return { ...base, dir: dirOf(appFile.path), label: "Flask", start: `python3 -m flask --app ${q(af)} run --host 0.0.0.0 --port ${port}`, env: { ...env, FLASK_DEBUG: "0" } };
  }
  if (kind === "django") {
    const manage = files.find((f) => /(^|\/)manage\.py$/.test(f.path));
    if (manage) return { ...base, dir: dirOf(manage.path), label: "Django", start: `python3 manage.py runserver 0.0.0.0:${port}`, install: base.install + "; pip3 install --user -q django || pip3 install --user --break-system-packages -q django" };
  }
  return { ...base, label: "Python server", start: `python3 -u ${q(rel)}` };
}

/**
 * How is this project run? `sandbox: true` forces the cloud computer even for projects the browser could run (the "Run in sandbox" button).
 */
export function planRun(input: PFile[], opts: { sandbox?: boolean } = {}): RunPlan {
  const files = input.map((f) => ({ path: normPath(f.path), content: f.content })).filter((f) => f.path);
  if (!files.length) return { mode: "none", why: "No files." };
  const pkg = readPackage(files);
  const exts = new Set(files.map((f) => ext(f.path)));
  const hasHtml = files.some((f) => /\.html?$/i.test(f.path));
  const sfc = exts.has("vue") || exts.has("svelte") || exts.has("astro") || files.some((f) => /\.(razor|blade\.php|erb|ejs|hbs|pug)$/i.test(f.path));

  /* Node projects */
  if (pkg) {
    const heavy = Object.keys(pkg.deps).some((d) => HEAVY_JS.includes(d)) || sfc;
    const hasEntry = hasHtml || files.some((f) => /(^|\/)(main|index)\.(jsx|tsx)$/.test(f.path));
    const scripts = (pkg.json.scripts ?? {}) as Record<string, string>;
    const nodeScript = Boolean(scripts.start || scripts.dev) || files.some((f) => /(^|\/)(server|app|index|main)\.(js|mjs|ts)$/.test(f.path) && !hasEntry);
    if (heavy || (opts.sandbox && (pkg.deps.vite || nodeScript)) || (!hasEntry && nodeScript)) return jsWebPlan(files, pkg);
    if (hasEntry && !opts.sandbox) return { mode: "browser", why: "Runs in the browser (no server code)." };
  }

  /* Python servers */
  const pyText = files.filter((f) => ext(f.path) === "py").map((f) => f.content).join("\n");
  if (pyText) {
    for (const [re, name] of PY_WEB) if (re.test(pyText)) { const p = pyWebPlan(files, name); if (p) return p; }
  }
  /* Node servers without package.json (server.js with express / http.listen) */
  const jsFiles = files.filter((f) => ["js", "mjs", "cjs"].includes(ext(f.path)));
  const serverJs = jsFiles.find((f) => /require\(\s*["'](express|http|https|fastify|koa)["']\s*\)|from\s+["'](express|fastify|koa|node:http|http)["']|\.listen\(/.test(f.content) && !/document\.|window\./.test(f.content));
  if (serverJs && (!hasHtml || (/\.listen\(/.test(serverJs.content) && /\b(require|import)\b.*\b(express|http)\b/.test(serverJs.content)))) {
    const npm = inferNpmPackages(files);
    const port = detectPort(files, 3000);
    return { mode: "web", label: "Node.js server", port, dir: dirOf(serverJs.path), install: npm.length ? `npm install --no-audit --no-fund --loglevel=error ${npm.map(q).join(" ")}` : "true", start: `node ${q(serverJs.path.split("/").pop()!)}`, env: { PORT: String(port), HOST: "0.0.0.0" }, ensure: NODE_ENSURE };
  }
  /* Other server languages */
  const goMod = files.find((f) => /(^|\/)go\.mod$/.test(f.path)), cargo = files.find((f) => /(^|\/)Cargo\.toml$/.test(f.path)), composer = files.find((f) => /(^|\/)(composer\.json|index\.php)$/.test(f.path));
  if (goMod && /ListenAndServe|gin\.|echo\.|fiber\./.test(files.map((f) => f.content).join("\n"))) { const port = detectPort(files, 8080); return { mode: "web", label: "Go server", port, dir: dirOf(goMod.path), install: "go mod download || true", start: "go run .", env: { PORT: String(port) }, ensure: LANGS.go.ensure }; }
  if (cargo && /actix|axum|rocket|warp|hyper|tiny_http/.test(files.map((f) => f.content).join("\n"))) { const port = detectPort(files, 8080); return { mode: "web", label: "Rust server", port, dir: dirOf(cargo.path), install: "true", start: "cargo run --quiet", env: { PORT: String(port) }, ensure: LANGS.rs.ensure }; }
  if (composer && exts.has("php") && !hasHtml) return { mode: "web", label: "PHP", port: 3000, dir: dirOf(composer.path), install: "true", start: "php -S 0.0.0.0:3000 -t .", env: {}, ensure: LANGS.php.ensure };
  if (exts.has("php") && files.some((f) => /(^|\/)index\.php$/.test(f.path))) return { mode: "web", label: "PHP", port: 3000, dir: "", install: "true", start: "php -S 0.0.0.0:3000 -t .", env: {}, ensure: LANGS.php.ensure };

  /* a plain page or React sources: the browser runs it (unless forced) */
  if (hasHtml || files.some((f) => /(^|\/)(main|index)\.(jsx|tsx)$/.test(f.path))) {
    if (opts.sandbox) return { mode: "web", label: "Static site", port: 3000, dir: dirOf(files.find((f) => /\.html?$/i.test(f.path))?.path ?? ""), install: "true", start: "python3 -m http.server 3000 --bind 0.0.0.0", env: {}, ensure: PY_ENSURE };
    return { mode: "browser", why: "Runs in the browser." };
  }

  /* programs: browser for plain JS / TS / pure Python, the cloud computer for everything else */
  const nodeOnly = jsFiles.some((f) => /\brequire\(\s*["'](fs|path|os|child_process|readline|crypto|http|https|net)["']|from\s+["'](node:|fs|path|os|child_process|readline)|process\.(argv|stdin|exit)/.test(f.content));
  const e = pickMain(files, "py") ? "py" : pickMain(files, "js") ? "js" : pickMain(files, "mjs") ? "mjs" : pickMain(files, "ts") ? "ts" : [...exts].find((x) => LANGS[x]) ?? "";
  if (!e) return { mode: "none", why: "Nothing here can be run." };
  if (!opts.sandbox && (e === "py" || e === "js" || e === "mjs" || e === "ts") && !nodeOnly) return { mode: "browser", why: "Runs in the browser." };
  const lang = LANGS[e];
  if (!lang) return { mode: "none", why: "This language cannot be run here." };
  const main = pickMain(files, e)!;
  let command = lang.cmd(main.path.split("/").pop()!, dirOf(main.path));
  if (e === "go" && goMod) command = "go run .";
  if (e === "rs" && cargo) command = "cargo run --quiet";
  if (e === "java") command = `javac ${q(main.path.split("/").pop()!)} && java ${q(main.path.split("/").pop()!.replace(/\.java$/, ""))}`;
  const npm = e === "js" || e === "mjs" || e === "ts" ? inferNpmPackages(files) : [];
  const pip = e === "py" ? inferPipPackages(files) : [];
  const pre = npm.length ? `npm install --no-audit --no-fund --loglevel=error ${npm.map(q).join(" ")} >/dev/null 2>&1; ` : pip.length ? `(pip3 install --user -q ${pip.map(q).join(" ")} || pip3 install --user --break-system-packages -q ${pip.map(q).join(" ")}) >/dev/null 2>&1; ` : "";
  return { mode: "cli", label: lang.label, dir: dirOf(main.path), command: pre + command, ensure: lang.ensure };
}

/* ---------------- scripts for the cloud computer ---------------- */

export const PREVIEW_ROOT = "/home/user/preview";
export const RENDER_PORT = 8765;

const HEAD = (job: string) => `#!/usr/bin/env bash
export PATH="$HOME/.local/bin:$HOME/.npm-global/bin:$HOME/.cargo/bin:/usr/local/go/bin:/usr/local/bin:$PATH"
export DEBIAN_FRONTEND=noninteractive
mkdir -p /tmp/jobs
phase() { echo "$1" > /tmp/jobs/${job}.phase; echo "[$(date +%H:%M:%S)] $2"; }
`;

/** The script that installs, starts and waits for a project. The phases are read by the viewer's run bar. */
export function runScript(plan: Extract<RunPlan, { mode: "web" | "cli" }>, job: string, root: string): string {
  const cwd = plan.dir ? `${root}/${plan.dir}` : root;
  if (plan.mode === "cli") {
    return `${HEAD(job)}cd ${q(cwd)} || exit 1
phase tools "Getting ${plan.label} ready"
${plan.ensure}
phase run "Running: ${plan.command.replace(/["`$\\]/g, "").slice(0, 160)}"
${plan.command}
code=$?
phase done "Finished with exit code $code"
exit $code
`;
  }
  const envs = Object.entries(plan.env).map(([k, v]) => `export ${k}=${q(v)}`).join("\n");
  return `${HEAD(job)}export PROJECT_ROOT=${q(root)}
cd ${q(cwd)} || exit 1
phase tools "Getting ${plan.label} ready"
${plan.ensure}
phase install "Installing packages"
( ${plan.install} ) 2>&1 | tail -n 40
${envs}
phase start "Starting ${plan.label}: ${plan.start.replace(/["`$\\]/g, "").slice(0, 140)}"
[ -f /tmp/jobs/${job}.pid ] && kill -- -$(cat /tmp/jobs/${job}.pid) >/dev/null 2>&1
setsid nohup bash -lc ${q(plan.start)} > /tmp/jobs/${job}.app.log 2>&1 &
echo $! > /tmp/jobs/${job}.pid
phase wait "Waiting for the app on port ${plan.port}"
for i in $(seq 1 150); do
  code=$(curl -s -o /dev/null -m 3 -w '%{http_code}' http://127.0.0.1:${plan.port}/ 2>/dev/null)
  if [ -n "$code" ] && [ "$code" != "000" ]; then phase ready "Ready on port ${plan.port}"; exit 0; fi
  kill -0 $(cat /tmp/jobs/${job}.pid) 2>/dev/null || { phase failed "The app stopped before it was ready"; tail -n 30 /tmp/jobs/${job}.app.log; exit 1; }
  sleep 1
done
phase failed "The app did not answer on port ${plan.port} in time"
tail -n 30 /tmp/jobs/${job}.app.log
exit 1
`;
}

/** The script that renders a video storyboard to MP4 frame by frame (Python + Pillow + ffmpeg), then serves it. */
export function renderScript(job: string, root: string): string {
  return `${HEAD(job)}cd ${q(root)} || exit 1
phase tools "Getting ffmpeg, Python and the fonts ready"
command -v ffmpeg >/dev/null 2>&1 || ${apt("ffmpeg")}
${PY_ENSURE}
python3 -c "import PIL, numpy" 2>/dev/null || pip3 install --user -q pillow numpy || pip3 install --user --break-system-packages -q pillow numpy
command -v espeak-ng >/dev/null 2>&1 || ${apt("espeak-ng")}
fc-list 2>/dev/null | grep -qi "dejavu\\|liberation\\|noto" || ${apt("fonts-dejavu-core fonts-liberation fonts-noto-core")}
phase render "Drawing the frames one by one"
mkdir -p out
python3 -u render.py spec.json out/video.mp4 /tmp/jobs/${job}.progress
code=$?
[ $code -eq 0 ] || { phase failed "The renderer stopped (exit $code)"; exit $code; }
phase serve "Publishing the file"
pkill -f "[s]erve.py ${RENDER_PORT}" >/dev/null 2>&1
cat > serve.py <<'PYEOF'
import http.server, socketserver, sys
class H(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Cache-Control", "no-store")
        super().end_headers()
    def log_message(self, *a):
        pass
socketserver.ThreadingTCPServer.allow_reuse_address = True
with socketserver.ThreadingTCPServer(("0.0.0.0", int(sys.argv[1])), H) as s:
    s.serve_forever()
PYEOF
(cd out && setsid nohup python3 ../serve.py ${RENDER_PORT} >/dev/null 2>&1 &)
sleep 1
phase ready "Video ready"
exit 0
`;
}

/* ---------------- what the run bar shows ---------------- */

export type RunStep = { id: string; label: string };
export const WEB_STEPS: RunStep[] = [
  { id: "box", label: "Starting the cloud computer" },
  { id: "tools", label: "Getting the tools ready" },
  { id: "install", label: "Installing packages" },
  { id: "start", label: "Starting the server" },
  { id: "wait", label: "Waiting for the app" },
  { id: "ready", label: "Running" },
];
export const CLI_STEPS: RunStep[] = [
  { id: "box", label: "Starting the cloud computer" },
  { id: "tools", label: "Getting the tools ready" },
  { id: "run", label: "Running" },
  { id: "done", label: "Finished" },
];
export const VIDEO_STEPS: RunStep[] = [
  { id: "box", label: "Starting the cloud computer" },
  { id: "tools", label: "Getting ffmpeg and fonts ready" },
  { id: "render", label: "Drawing the frames one by one" },
  { id: "serve", label: "Publishing the file" },
  { id: "ready", label: "Video ready" },
];
/** Index of the step that is running now (0 while the computer starts). */
export function stepIndex(steps: RunStep[], phase: string): number {
  const i = steps.findIndex((x) => x.id === phase);
  return i < 0 ? 0 : i;
}
