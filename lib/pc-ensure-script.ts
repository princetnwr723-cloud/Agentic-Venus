// The universal tool installer that is deployed INSIDE every agent computer (as /home/user/runner/ensure.mjs).
// The agent never answers "I cannot, the tool is missing": it calls the "ensure" action, this module puts the tool on the
// computer (apt, pip, npm, cargo, go, a GitHub release, a download or a build from source, in that order of preference),
// and the agent then does the work. An install has NO time limit: it runs until the tool is ready. Only a real hang
// (no output, no CPU and no network for 30 minutes) or a failure moves on to the next method.
// NOTE: the source below must not contain backticks or dollar-brace sequences (it lives in a template string).
// The agent's runner (pc-runner-script.ts) imports it, and the shell command "venus-ensure <tool>" runs it too.
export const PC_ENSURE_VERSION = "1";

/** Written to /home/user/.local/bin/venus-ensure so any shell (the agent's, the terminal tab) can install a tool. */
export const PC_ENSURE_WRAPPER = `#!/bin/bash
exec node /home/user/runner/ensure.mjs "$@"
`;

export const PC_ENSURE_SOURCE = String.raw`// ensure.mjs - the universal tool installer of the agent computer (AgenticVenus).
// The agent never says "I cannot do that, the tool is missing": it asks this module to put the tool on the computer
// and then does the work. There is NO time limit on an install: it runs until the tool is ready. The only thing that
// stops a method early is a real hang (no output, no CPU and no network for a long time) or a failure; then the next
// method is tried (apt, pip, npm, cargo, go, a GitHub release, a download, a source build).
import fs from "node:fs";
import {spawn, spawnSync} from "node:child_process";

export const ENSURE_VERSION = "1";
const HOME = process.env.HOME || "/home/user";
const VDIR = process.env.VENUS_DIR || (HOME + "/.venus");
const MANIFEST = VDIR + "/tools.json";
const STALL_MS = Number(process.env.VENUS_STALL_MS) || 30 * 60000;
const PATHFIX = 'export PATH="$HOME/.local/bin:$HOME/.npm-global/bin:$HOME/.cargo/bin:/usr/local/go/bin:$HOME/go/bin:$PATH"; export DEBIAN_FRONTEND=noninteractive CI=1 PIP_DISABLE_PIP_VERSION_CHECK=1; ';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fmt = (ms) => { const s = Math.round(ms / 1000); return s < 60 ? s + "s" : Math.floor(s / 60) + "m" + String(s % 60).padStart(2, "0") + "s"; };
const clean = (s) => String(s || "").replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "").replace(/\r/g, "\n");

// ---------------- bash helpers shared by every install script ----------------
const PRE = [
  PATHFIX.trim(),
  'SUDO=""; if [ "$(id -u)" != "0" ] && command -v sudo >/dev/null 2>&1; then SUDO="sudo -E"; fi',
  'case "$(uname -m)" in aarch64|arm64) NARCH=arm64; GARCH=arm64;; *) NARCH=x64; GARCH=amd64;; esac',
  'APT="$SUDO apt-get -o Acquire::Retries=5 -o Dpkg::Lock::Timeout=3600 -o Acquire::http::Timeout=30 -o Acquire::https::Timeout=30"',
  'waitlock() { n=0; while pgrep -x apt-get >/dev/null 2>&1 || pgrep -x apt >/dev/null 2>&1 || pgrep -x dpkg >/dev/null 2>&1; do if [ $((n % 6)) -eq 0 ]; then echo "waiting for another package install on this computer to finish..."; fi; sleep 5; n=$((n+1)); [ $n -gt 720 ] && break; done; return 0; }',
  'apt_refresh() { $SUDO rm -rf /var/lib/apt/lists/* 2>/dev/null; $SUDO mkdir -p /var/lib/apt/lists/partial /var/cache/apt/archives/partial; i=1; while [ $i -le 5 ]; do waitlock; if $APT update -y; then return 0; fi; echo "apt update failed (try $i of 5), retrying..."; sleep $((i*4)); i=$((i+1)); done; return 1; }',
  'apt_fresh() { if ! find /var/lib/apt/lists -maxdepth 1 -type f -name "*Packages*" -mmin -1440 2>/dev/null | grep -q .; then apt_refresh || true; fi; }',
  'apt_install() { apt_fresh; t=1; while [ $t -le 4 ]; do waitlock; if $APT install -y --no-install-recommends "$@"; then return 0; fi; echo "apt install failed (try $t of 4): repairing and refreshing the package lists..."; $SUDO dpkg --configure -a >/dev/null 2>&1; $APT -f install -y >/dev/null 2>&1; apt_refresh || true; t=$((t+1)); done; return 1; }',
  'need_node() { command -v npm >/dev/null 2>&1 && return 0; apt_install nodejs npm || true; command -v npm >/dev/null 2>&1 || { F=$(curl -fsSL --retry 5 --retry-all-errors https://nodejs.org/dist/latest-v22.x/SHASUMS256.txt | grep -o "node-v22[0-9.]*-linux-$NARCH.tar.xz" | head -1); curl -fL --retry 8 --retry-all-errors -o /tmp/node.tar.xz "https://nodejs.org/dist/latest-v22.x/$F" && $SUDO tar -xJf /tmp/node.tar.xz -C /usr/local --strip-components=1; }; hash -r; mkdir -p "$HOME/.npm-global"; npm config set prefix "$HOME/.npm-global" >/dev/null 2>&1; command -v npm >/dev/null 2>&1; }',
  'need_rust() { command -v cargo >/dev/null 2>&1 && return 0; apt_install build-essential pkg-config libssl-dev curl ca-certificates || true; curl -fsSL --retry 5 --retry-all-errors https://sh.rustup.rs | sh -s -- -y --profile minimal; . "$HOME/.cargo/env" 2>/dev/null; command -v cargo >/dev/null 2>&1; }',
  'need_go() { command -v go >/dev/null 2>&1 && return 0; apt_install golang-go || true; command -v go >/dev/null 2>&1 || { V=$(curl -fsSL --retry 5 --retry-all-errors "https://go.dev/VERSION?m=text" | head -1); curl -fL --retry 8 --retry-all-errors -o /tmp/go.tgz "https://go.dev/dl/$V.linux-$GARCH.tar.gz" && $SUDO rm -rf /usr/local/go && $SUDO tar -C /usr/local -xzf /tmp/go.tgz; }; hash -r; command -v go >/dev/null 2>&1; }',
  'need_pip() { python3 -m pip --version >/dev/null 2>&1 || apt_install python3-pip python3-venv || true; python3 -m pip --version >/dev/null 2>&1; }',
  'mkdir -p "$HOME/.local/bin" "$HOME/.venus"',
  ""
].join("\n");

// ---------------- the registry: what the agent usually needs, and how to get it ----------------
const REG = {};
const ALIAS = {};
function def(name, o) {
  o = o || {};
  o.n = name;
  REG[name] = o;
  ALIAS[name.toLowerCase()] = name;
  (o.aka || []).forEach((a) => { ALIAS[String(a).toLowerCase()] = name; });
}
const PYMOD = {"pillow": "PIL", "opencv-python-headless": "cv2", "opencv-python": "cv2", "beautifulsoup4": "bs4", "scikit-learn": "sklearn", "pyyaml": "yaml", "python-docx": "docx", "python-pptx": "pptx", "pymupdf": "fitz", "python-dateutil": "dateutil", "pyserial": "serial", "pycryptodome": "Crypto", "pyjwt": "jwt", "python-dotenv": "dotenv", "pyopenssl": "OpenSSL", "python-magic": "magic", "python-telegram-bot": "telegram", "faster-whisper": "faster_whisper", "gtts": "gtts", "pytesseract": "pytesseract"};
const IMPORT_TO_PIP = {PIL: "pillow", cv2: "opencv-python-headless", bs4: "beautifulsoup4", sklearn: "scikit-learn", yaml: "pyyaml", docx: "python-docx", pptx: "python-pptx", fitz: "pymupdf", dateutil: "python-dateutil", serial: "pyserial", Crypto: "pycryptodome", jwt: "pyjwt", dotenv: "python-dotenv", OpenSSL: "pyopenssl", magic: "python-magic", telegram: "python-telegram-bot", faster_whisper: "faster-whisper"};
function py(pkg, aka) { def(pkg, {pip: [pkg], py: PYMOD[pkg] || pkg.replace(/-/g, "_"), aka: aka || [], lib: true}); }

def("ffmpeg", {apt: ["ffmpeg"], c: "command -v ffmpeg && command -v ffprobe", v: "ffmpeg -version", aka: ["ffprobe", "avconv"]});
def("imagemagick", {apt: ["imagemagick"], c: "command -v convert || command -v magick", v: "convert -version", aka: ["convert", "magick"]});
def("yt-dlp", {pip: ["yt-dlp"], gh: "yt-dlp/yt-dlp", c: "command -v yt-dlp", aka: ["youtube-dl", "ytdlp"]});
def("pandoc", {apt: ["pandoc"], gh: "jgm/pandoc"});
def("latex", {apt: ["texlive-latex-base", "texlive-latex-recommended", "texlive-latex-extra", "texlive-fonts-recommended", "texlive-xetex", "latexmk"], c: "command -v pdflatex && command -v latexmk", v: "pdflatex --version", aka: ["pdflatex", "texlive", "tex", "xelatex", "latexmk", "tectonic"]});
def("libreoffice", {apt: ["libreoffice-writer", "libreoffice-calc", "libreoffice-impress"], c: "command -v soffice", v: "soffice --version", aka: ["soffice", "openoffice"]});
def("tesseract", {apt: ["tesseract-ocr"], c: "command -v tesseract", aka: ["tesseract-ocr", "ocr"]});
def("ocrmypdf", {apt: ["ocrmypdf"], pip: ["ocrmypdf"]});
def("poppler", {apt: ["poppler-utils"], c: "command -v pdftotext", v: "pdftotext -v", aka: ["pdftotext", "pdftoppm", "pdfimages", "poppler-utils"]});
def("qpdf", {apt: ["qpdf"]});
def("ghostscript", {apt: ["ghostscript"], c: "command -v gs", v: "gs --version", aka: ["gs"]});
def("wkhtmltopdf", {apt: ["wkhtmltopdf"]});
def("weasyprint", {pip: ["weasyprint"], apt: ["weasyprint"], c: "command -v weasyprint || python3 -c 'import weasyprint'"});
def("sox", {apt: ["sox", "libsox-fmt-all"]});
def("espeak-ng", {apt: ["espeak-ng"], aka: ["espeak"]});
def("faster-whisper", {pip: ["faster-whisper"], py: "faster_whisper", lib: true, aka: ["whisper", "openai-whisper", "speech-to-text", "stt"]});
def("jq", {apt: ["jq"], gh: "jqlang/jq"});
def("yq", {gh: "mikefarah/yq", pip: ["yq"]});
def("ripgrep", {apt: ["ripgrep"], c: "command -v rg", v: "rg --version", aka: ["rg"]});
def("fd", {apt: ["fd-find"], c: "command -v fd || command -v fdfind", aka: ["fd-find", "fdfind"]});
def("sqlite3", {apt: ["sqlite3"], aka: ["sqlite"]});
def("duckdb", {pip: ["duckdb"], py: "duckdb", lib: true});
def("postgresql-client", {apt: ["postgresql-client"], c: "command -v psql", v: "psql --version", aka: ["psql", "postgres", "postgresql"]});
def("mysql-client", {apt: ["default-mysql-client"], c: "command -v mysql", v: "mysql --version", aka: ["mysql", "mariadb"]});
def("redis-cli", {apt: ["redis-tools"], aka: ["redis"]});
def("git", {apt: ["git"]});
def("curl", {apt: ["curl"]});
def("wget", {apt: ["wget"]});
def("zip", {apt: ["zip", "unzip"], c: "command -v zip && command -v unzip", v: "zip -v", aka: ["unzip"]});
def("7zip", {apt: ["p7zip-full"], c: "command -v 7z", aka: ["7z", "p7zip"]});
def("tree", {apt: ["tree"]});
def("node", {apt: ["nodejs", "npm"], script: "need_node", c: "command -v node && command -v npm", v: "node --version", aka: ["nodejs", "npm", "npx"]});
def("python-pip", {apt: ["python3-pip", "python3-venv"], c: "python3 -m pip --version && python3 -m venv --help >/dev/null", v: "python3 -m pip --version", aka: ["pip", "pip3", "venv", "python-venv"]});
def("rust", {script: "need_rust", c: "command -v cargo", v: "cargo --version", aka: ["cargo", "rustc", "rustup"]});
def("go", {apt: ["golang-go"], script: "need_go", c: "command -v go", v: "go version", aka: ["golang"]});
def("java", {apt: ["default-jdk-headless"], c: "command -v java && command -v javac", v: "java -version 2>&1", aka: ["jdk", "openjdk", "javac", "jre"]});
def("maven", {apt: ["maven"], c: "command -v mvn", aka: ["mvn"]});
def("gradle", {apt: ["gradle"]});
def("php", {apt: ["php-cli", "php-mbstring", "php-xml", "php-curl", "composer"], c: "command -v php", v: "php --version", aka: ["composer"]});
def("ruby", {apt: ["ruby-full"], c: "command -v ruby", v: "ruby --version", aka: ["gem", "rails"]});
def("dotnet", {apt: ["dotnet-sdk-8.0"], c: "command -v dotnet", v: "dotnet --version", aka: ["csharp", "dotnet-sdk"]});
def("gcc", {apt: ["build-essential"], c: "command -v gcc && command -v make", v: "gcc --version", aka: ["build-essential", "make", "g++", "clang"]});
def("cmake", {apt: ["cmake"]});
def("openscad", {apt: ["openscad"], aka: ["scad", "cad"]});
def("blender", {apt: ["blender"]});
def("inkscape", {apt: ["inkscape"]});
def("graphviz", {apt: ["graphviz"], c: "command -v dot", v: "dot -V", aka: ["dot"]});
def("exiftool", {apt: ["libimage-exiftool-perl"], aka: ["exif"]});
def("webp", {apt: ["webp"], c: "command -v cwebp", aka: ["cwebp", "dwebp"]});
def("optipng", {apt: ["optipng"]});
def("gifsicle", {apt: ["gifsicle"]});
def("aws", {pip: ["awscli"], c: "command -v aws", v: "aws --version", aka: ["awscli", "aws-cli"]});
def("gh", {apt: ["gh"], gh: "cli/cli", aka: ["github-cli"]});
def("playwright", {pip: ["playwright"], py: "playwright", lib: true});
["pandas", "numpy", "scipy", "scikit-learn", "matplotlib", "seaborn", "plotly", "openpyxl", "xlsxwriter", "python-docx", "python-pptx", "reportlab", "pypdf", "pdfplumber", "pymupdf", "pillow", "opencv-python-headless", "beautifulsoup4", "lxml", "requests", "httpx", "scrapy", "pyyaml", "tqdm", "nltk", "spacy", "sympy", "networkx", "moviepy", "pydub", "gtts", "qrcode", "pytesseract", "tabulate", "xlrd", "statsmodels", "selenium", "torch", "transformers"].forEach((p) => py(p));
ALIAS["opencv"] = "opencv-python-headless"; ALIAS["cv2"] = "opencv-python-headless"; ALIAS["pil"] = "pillow"; ALIAS["sklearn"] = "scikit-learn"; ALIAS["bs4"] = "beautifulsoup4"; ALIAS["yaml"] = "pyyaml"; ALIAS["docx"] = "python-docx"; ALIAS["pptx"] = "python-pptx"; ALIAS["fitz"] = "pymupdf";

// what a task usually needs: asked for in the background while the model is still thinking
const HINTS = [
  [/\b(video|mp4|mov|mkv|webm|trim|clip|subtitle|subtitles|gif|thumbnail|frames?|audio|mp3|wav|waveform)\b/i, ["ffmpeg"]],
  [/\b(yt-dlp|download (?:the |a )?(?:youtube |tiktok |instagram )?(?:video|reel|audio|mp3)|youtube (?:video )?(?:download|mp3)|tiktok video download|instagram reel download)\b/i, ["yt-dlp", "ffmpeg"]],
  [/\b(latex|\.tex|beamer|overleaf)\b/i, ["latex"]],
  [/\b(ocr|scanned|scan(?:s)? to text|image to text)\b/i, ["tesseract", "poppler"]],
  [/\b(transcribe|transcription|speech[- ]to[- ]text|whisper)\b/i, ["faster-whisper", "ffmpeg"]],
  [/\b(text[- ]to[- ]speech|tts|voice ?over)\b/i, ["espeak-ng", "ffmpeg"]],
  [/\b(machine learning|regression|classif(?:y|ication)|clustering|scikit)\b/i, ["scikit-learn"]],
  [/\b(deep learning|neural network|pytorch)\b/i, ["torch"]],
  [/\b(3d model|stl file|openscad|cad)\b/i, ["openscad"]],
  [/\b(flowchart|graphviz|dot graph)\b/i, ["graphviz"]],
  [/\b(rust|cargo)\b/i, ["rust"]],
  [/\b(golang|go build|go module)\b/i, ["go"]],
  [/\b(java|maven|gradle|spring boot)\b/i, ["java", "maven"]],
  [/\b(php|laravel|composer)\b/i, ["php"]],
  [/\b(ruby|rails)\b/i, ["ruby"]],
  [/\b(\.net|dotnet|c#)\b/i, ["dotnet"]],
  [/\b(postgres|postgresql|psql)\b/i, ["postgresql-client"]],
  [/\b(duckdb)\b/i, ["duckdb"]],
  [/\b(exif|photo metadata)\b/i, ["exiftool"]],
  [/\b(svg editing|vector graphic|inkscape)\b/i, ["inkscape"]],
  [/\b(aws cli|s3 bucket)\b/i, ["aws"]]
];

// ---------------- names and hints are checked before they ever reach a shell ----------------
const RE_NAME = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,60}$/;
const RE_APT = /^[a-z0-9][a-z0-9.+-]{0,80}$/;
const RE_PIP = /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}(\[[A-Za-z0-9,_-]+\])?((==|>=|<=|~=)[A-Za-z0-9.*+!_-]+)?$/;
const RE_NPM = /^(@[a-z0-9._-]+\/)?[A-Za-z0-9][A-Za-z0-9._-]{0,80}(@[A-Za-z0-9._-]+)?$/;
const RE_CRATE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,60}$/;
const RE_GO = /^[A-Za-z0-9][A-Za-z0-9._\/-]{2,120}(@[A-Za-z0-9._-]+)?$/;
const RE_REPO = /^[A-Za-z0-9][A-Za-z0-9._-]{0,60}\/[A-Za-z0-9._-]{1,80}$/;
const RE_URL = /^https:\/\/[A-Za-z0-9][^\s"'\x60$\\<>|;&]{3,500}$/;
export const cleanName = (s) => { const t = String(s || "").trim(); return RE_NAME.test(t) ? t : ""; };
const strs = (v, re) => (Array.isArray(v) ? v : typeof v === "string" ? v.split(/[\s,]+/) : []).map((x) => String(x).trim()).filter((x) => x && re.test(x)).slice(0, 12);
const one = (v, re) => { const t = String(v || "").trim(); return t && re.test(t) ? t : ""; };

export function parseEnsureArgs(a) {
  a = a && typeof a === "object" ? a : {};
  const raw = Array.isArray(a.tools) ? a.tools : typeof a.tools === "string" ? a.tools.split(/[\s,]+/) : a.tool ? [a.tool] : [];
  const names = raw.map(cleanName).filter(Boolean).slice(0, 12);
  const h = {
    apt: strs(a.apt, RE_APT), pip: strs(a.pip, RE_PIP), npm: strs(a.npm, RE_NPM), cargo: strs(a.cargo, RE_CRATE), go: strs(a.go, RE_GO),
    github: one(a.github, RE_REPO), url: one(a.url, RE_URL), source: one(a.source, RE_URL),
    script: typeof a.script === "string" ? a.script.slice(0, 4000) : "", check: typeof a.check === "string" ? a.check.slice(0, 400) : ""
  };
  const anyHint = !!(h.apt.length || h.pip.length || h.npm.length || h.cargo.length || h.go.length || h.github || h.url || h.source || h.script);
  let note = "";
  if (!names.length && anyHint) {
    const d = h.pip[0] || h.npm[0] || h.apt[0] || h.cargo[0] || (h.go[0] || "").split("/").pop() || (h.github || "").split("/").pop() || (h.source || h.url || "").split("/").pop().replace(/\.git$/, "");
    const n = cleanName(String(d).replace(/[=<>~\[@].*$/, ""));
    if (n) names.push(n);
  }
  if (names.length > 1 && anyHint) note = "Hints (apt/pip/npm/github/url/script...) are only used when ONE tool is asked for. Ask for each tool on its own to use hints.";
  const specs = names.map((n) => Object.assign({name: n, force: a.force === true}, names.length === 1 ? h : {}));
  return {specs: specs, note: note};
}

// ---------------- checking, versions, the manifest ----------------
export function have(cmd) {
  const r = spawnSync("bash", ["-lc", PATHFIX + cmd], {stdio: "ignore", timeout: 120000});
  return r.status === 0;
}
function pyCheck(mod, name) {
  return "python3 -c 'import " + mod + "' >/dev/null 2>&1 || $HOME/.venus/venvs/" + name + "/bin/python -c 'import " + mod + "' >/dev/null 2>&1";
}
function checkFor(e, name) {
  if (e && e.c) return e.c;
  if (e && e.py) return pyCheck(e.py, e.n);
  const b = name.replace(/[^A-Za-z0-9._+-]/g, "");
  return "command -v " + b + " >/dev/null 2>&1 || python3 -m pip show " + b + " >/dev/null 2>&1 || [ -d $HOME/.venus/venvs/" + b + " ] || npm ls -g --depth=0 " + b + " 2>/dev/null | grep -q " + b;
}
function versionOf(e, name) {
  const cmd = e && e.v ? e.v : e && e.py ? "python3 -c 'import " + e.py + "; print(getattr(" + e.py + ", \"__version__\", \"installed\"))'" : name + " --version 2>&1";
  const r = spawnSync("bash", ["-lc", PATHFIX + cmd + " 2>&1 | head -1"], {encoding: "utf8", timeout: 20000});
  return String(r.stdout || "").trim().slice(0, 90);
}
function readManifest() {
  try { const m = JSON.parse(fs.readFileSync(MANIFEST, "utf8")); if (m && typeof m === "object" && m.tools) return m; } catch (e) {}
  return {v: 1, tools: {}, failed: {}};
}
function writeManifest(m) {
  try { fs.mkdirSync(VDIR, {recursive: true}); fs.writeFileSync(MANIFEST + ".tmp", JSON.stringify(m)); fs.renameSync(MANIFEST + ".tmp", MANIFEST); } catch (e) {}
}
function remember(name, how) {
  const m = readManifest();
  m.tools[name] = {how: how, at: Date.now()};
  delete m.failed[name];
  writeManifest(m);
}
function forgetFailed(name, tried) {
  const m = readManifest();
  m.failed[name] = {at: Date.now(), tried: tried.slice(0, 8)};
  writeManifest(m);
}
export function installedList() { return Object.keys(readManifest().tools).slice(0, 60); }
export function restoreWanted(names) {
  return (Array.isArray(names) ? names : []).map(cleanName).filter(Boolean).filter((n) => { const e = REG[ALIAS[n.toLowerCase()]]; return !have(checkFor(e || null, e ? e.n : n)); }).slice(0, 20);
}
export function suggestTools(task) {
  const out = [];
  const t = String(task || "");
  // FAST PATH: a simple lookup (subscriber/follower count, price, "how many", checking a page)
  // is answered in the browser/search directly - never install tools for it.
  const lookup = /\b(subscribers?|followers?|views?|price|cost|how many|how much|count|rating|score|check|checking|tell me|what is|who is|latest|current)\b/i.test(t);
  const heavy = /\b(download|convert|edit|trim|merge|compress|resize|transcribe|install|build|compile|script|code|csv|excel|pdf|zip)\b/i.test(t);
  if (lookup && !heavy) return [];
  for (const h of HINTS) if (h[0].test(t)) for (const n of h[1]) if (out.indexOf(n) < 0) out.push(n);
  return out.filter((n) => { const e = REG[n]; return !have(checkFor(e || null, n)); }).slice(0, 6);
}

// ---------------- the plan for one tool: which methods, in which order ----------------
const sameM = (a, b) => a.kind === b.kind && JSON.stringify(a.pkgs || a.repo || a.url || a.script || "") === JSON.stringify(b.pkgs || b.repo || b.url || b.script || "");
export function methodsFor(name, hints) {
  const e = REG[ALIAS[String(name).toLowerCase()]] || null;
  const h = hints || {};
  const m = [];
  const add = (x) => { if (!m.some((y) => sameM(x, y))) m.push(x); };
  if (h.script) add({kind: "script", script: h.script});
  if (h.apt && h.apt.length) add({kind: "apt", pkgs: h.apt});
  if (h.pip && h.pip.length) add({kind: "pip", pkgs: h.pip});
  if (h.npm && h.npm.length) add({kind: "npm", pkgs: h.npm});
  if (h.cargo && h.cargo.length) add({kind: "cargo", pkgs: h.cargo});
  if (h.go && h.go.length) add({kind: "go", pkgs: h.go});
  if (h.github) add({kind: "gh", repo: h.github, bin: name});
  if (h.url) add({kind: "url", url: h.url, bin: name});
  if (h.source) add({kind: "src", url: h.source, bin: name});
  if (e) {
    if (e.script && !e.apt && !e.pip) add({kind: "fn", fn: e.script});
    if (e.apt) add({kind: "apt", pkgs: e.apt});
    if (e.pip) add({kind: "pip", pkgs: e.pip, lib: !!e.lib, key: e.n});
    if (e.npm) add({kind: "npm", pkgs: e.npm});
    if (e.gh) add({kind: "gh", repo: e.gh, bin: e.n});
    if (e.script && (e.apt || e.pip)) add({kind: "fn", fn: e.script});
  } else if (!m.length || (!h.apt && !h.pip && !h.npm)) {
    const pn = IMPORT_TO_PIP[name] || name;
    if (RE_APT.test(name.toLowerCase())) add({kind: "apt", pkgs: [name.toLowerCase()], generic: true});
    if (RE_PIP.test(pn)) add({kind: "pip", pkgs: [pn], generic: true, key: pn});
    if (RE_NPM.test(name)) add({kind: "npm", pkgs: [name], generic: true});
  }
  return m;
}

// ---------------- safety: a package nobody knows is not installed just because the model typed its name ----------------
const KNOWN_PKGS = (() => { const s = new Set(); Object.keys(REG).forEach((k) => { ["apt", "pip", "npm"].forEach((f) => (REG[k][f] || []).forEach((p) => s.add(f + ":" + p))); }); return s; })();
const baseOf = (kind, p) => kind === "pip" ? String(p).replace(/\[.*$/, "").replace(/(==|>=|<=|~=).*$/, "") : kind === "npm" ? String(p).replace(/(.)@[^@/]*$/, "$1") : String(p);
const ageDays = (iso) => (Date.now() - Date.parse(iso)) / 86400000;
async function getJson(url) {
  const r = await fetch(url, {headers: {"User-Agent": "venus-ensure", Accept: "application/json"}, signal: AbortSignal.timeout(20000)});
  if (!r.ok) throw new Error("HTTP " + r.status);
  return r.json();
}
// returns "" when fine, or the reason why the package was skipped
export async function guardPackage(kind, pkg) {
  const base = baseOf(kind, pkg);
  if (kind === "apt" || KNOWN_PKGS.has(kind + ":" + base)) return "";
  try {
    if (kind === "pip") {
      const d = await getJson("https://pypi.org/pypi/" + encodeURIComponent(base) + "/json");
      const rel = Object.keys(d.releases || {});
      let first = Infinity;
      for (const v of rel) for (const f of d.releases[v] || []) { const t = Date.parse(f.upload_time_iso_8601 || f.upload_time || ""); if (t && t < first) first = t; }
      const days = first === Infinity ? 0 : (Date.now() - first) / 86400000;
      if (rel.length < 3 || days < 60) return base + " on PyPI is new or tiny (" + rel.length + " releases, first " + Math.round(days) + " days ago)";
      return "";
    }
    if (kind === "npm") {
      const d = await getJson("https://registry.npmjs.org/" + base.replace("/", "%2F"));
      const created = d.time && d.time.created;
      const n = Object.keys(d.versions || {}).length;
      if (!created || n < 3 || ageDays(created) < 60) return base + " on npm is new or tiny (" + n + " versions)";
      const dl = await getJson("https://api.npmjs.org/downloads/point/last-week/" + base).catch(() => null);
      if (dl && typeof dl.downloads === "number" && dl.downloads < 500) return base + " on npm has almost no downloads (" + dl.downloads + " last week)";
      return "";
    }
    if (kind === "cargo") {
      const d = await getJson("https://crates.io/api/v1/crates/" + encodeURIComponent(base));
      const c = d.crate || {};
      if (!c.created_at || ageDays(c.created_at) < 60 || (c.downloads || 0) < 1000) return base + " on crates.io is new or has few downloads";
      return "";
    }
  } catch (err) {
    return base + " could not be found or checked on its registry (" + String(err && err.message ? err.message : err).slice(0, 60) + ")";
  }
  return "";
}

// ---------------- GitHub releases / direct downloads ----------------
export function pickAsset(assets, bin, arch) {
  arch = arch || process.arch;
  const want = arch === "arm64" ? /(aarch64|arm64|armv8)/i : /(x86_64|x86-64|amd64|x64|64bit|64-bit)/i;
  const wrong = arch === "arm64" ? /(x86_64|x86-64|amd64|x64|i386|i686|armv6|armv7|armhf|ppc64|s390x|riscv|mips)/i : /(aarch64|arm64|armv\d|armhf|i386|i686|ppc64|s390x|riscv|mips|loong)/i;
  const skip = /(darwin|macos|osx|apple|windows|win32|win64|\.exe$|\.msi$|\.dmg$|\.pkg$|\.rpm$|\.apk$|\.sha\d*$|\.sig$|\.asc$|\.txt$|\.json$|\.sbom|checksums|\.pem$|\.minisig|\.sh$|\.yml$|\.yaml$|source|src\.|freebsd|openbsd|netbsd|android)/i;
  let best = null, bs = -1;
  for (const a of assets || []) {
    const n = String(a && a.name || "");
    if (!n || skip.test(n) || wrong.test(n)) continue;
    let s = 0;
    if (/linux/i.test(n)) s += 4;
    if (want.test(n)) s += 4;
    if (/\.(tar\.gz|tgz|tar\.xz|tar\.bz2|tar\.zst|zip)$/i.test(n)) s += 3;
    else if (/\.deb$/i.test(n)) s += 2;
    else if (!/\.[A-Za-z0-9]{1,6}$/.test(n)) s += 4;
    else continue;
    if (/musl/i.test(n)) s -= 1;
    if (bin && n.toLowerCase().indexOf(String(bin).toLowerCase()) === 0) s += 1;
    if (s > bs) { bs = s; best = a; }
  }
  return bs >= 4 && best ? best : null;
}
async function resolveGh(repo, bin) {
  const rel = await getJson("https://api.github.com/repos/" + repo + "/releases/latest");
  const a = pickAsset(rel.assets, bin);
  if (!a || !RE_URL.test(String(a.browser_download_url || ""))) throw new Error("no Linux download found in the latest release of " + repo);
  return {url: a.browser_download_url, name: a.name};
}
export function dlScript(url, fname, bin) {
  const b = bin.replace(/[^A-Za-z0-9._+-]/g, "");
  return [
    "set -e",
    'D=$(mktemp -d /tmp/venus-dl.XXXXXX); cd "$D"',
    'curl -fL --retry 8 --retry-delay 3 --retry-all-errors -C - -o asset "' + url + '"',
    'case "' + fname.replace(/[^A-Za-z0-9._+-]/g, "_") + '" in',
    "  *.tar.gz|*.tgz) tar -xzf asset;;",
    "  *.tar.xz) tar -xJf asset;;",
    "  *.tar.bz2) tar -xjf asset;;",
    "  *.tar.zst) tar --zstd -xf asset;;",
    "  *.zip) command -v unzip >/dev/null 2>&1 || apt_install unzip; unzip -qo asset;;",
    '  *.deb) cp asset asset.deb; apt_install "$PWD/asset.deb"; rm -rf "$D"; exit 0;;',
    '  *) install -m 755 asset "$HOME/.local/bin/' + b + '"; rm -rf "$D"; exit 0;;',
    "esac",
    'F=$(find . -type f -name "' + b + '" ! -name "*.md" | head -1)',
    '[ -n "$F" ] || F=$(find . -type f -perm -u+x ! -name "*.so*" ! -name "*.sh" | head -1)',
    '[ -n "$F" ] || { echo "no program found inside the download"; exit 1; }',
    'P=$(dirname "$F")',
    'if [ "$(basename "$P")" = "bin" ] && [ "$(find "$(dirname "$P")" -type f | wc -l)" -gt 3 ]; then',
    '  mkdir -p "$HOME/.venus/opt/' + b + '"; cp -r "$(dirname "$P")"/. "$HOME/.venus/opt/' + b + '"/',
    '  for x in "$HOME/.venus/opt/' + b + '"/bin/*; do ln -sf "$x" "$HOME/.local/bin/$(basename "$x")"; done',
    "else",
    '  install -m 755 "$F" "$HOME/.local/bin/' + b + '"',
    "fi",
    'rm -rf "$D"'
  ].join("\n");
}
export function srcScript(url, bin) {
  const b = bin.replace(/[^A-Za-z0-9._+-]/g, "");
  return [
    "set -e",
    "command -v git >/dev/null 2>&1 || apt_install git",
    "apt_install build-essential pkg-config libssl-dev || true",
    'D="$HOME/.venus/src/' + b + '"; rm -rf "$D"; mkdir -p "$HOME/.venus/src"',
    'git clone --depth 1 "' + url + '" "$D"; cd "$D"',
    'if [ -f Cargo.toml ]; then need_rust; . "$HOME/.cargo/env" 2>/dev/null || true; cargo install --locked --path . || cargo install --path .',
    'elif [ -f go.mod ]; then need_go; go install ./... || go build -o "$HOME/.local/bin/' + b + '" .',
    'elif [ -f package.json ]; then need_node; npm install --no-audit --no-fund; npm run build --if-present; npm install -g . ',
    'elif [ -f pyproject.toml ] || [ -f setup.py ]; then need_pip; python3 -m pip install --user . || python3 -m pip install --user --break-system-packages .',
    'elif [ -f CMakeLists.txt ]; then apt_install cmake || true; cmake -S . -B build -DCMAKE_INSTALL_PREFIX="$HOME/.local" && cmake --build build -j"$(nproc)" && cmake --install build',
    'elif [ -f configure ]; then ./configure --prefix="$HOME/.local" && make -j"$(nproc)" && make install',
    'elif [ -f Makefile ]; then make -j"$(nproc)" && { make install PREFIX="$HOME/.local" || true; }',
    'else echo "no known build system in this repository"; exit 1; fi'
  ].join("\n");
}
export function scriptFor(m) {
  const q = (s) => "'" + String(s).replace(/'/g, "'\\''") + "'";
  if (m.kind === "apt") return "set -o pipefail\napt_install " + m.pkgs.map(q).join(" ");
  if (m.kind === "fn") return m.fn;
  if (m.kind === "npm") return "need_node\nnpm install -g " + m.pkgs.map(q).join(" ") + " || $SUDO env PATH=\"$PATH\" npm install -g " + m.pkgs.map(q).join(" ");
  if (m.kind === "cargo") return "need_rust\n. \"$HOME/.cargo/env\" 2>/dev/null || true\n" + m.pkgs.map((p) => "cargo install --locked " + q(p) + " || cargo install " + q(p)).join("\n");
  if (m.kind === "go") return "need_go\n" + m.pkgs.map((p) => "go install " + q(/@/.test(p) ? p : p + "@latest")).join("\n");
  if (m.kind === "script") return "set -o pipefail\n" + m.script;
  if (m.kind === "pip") {
    const key = String(m.key || m.pkgs[0]).replace(/[^A-Za-z0-9._-]/g, "");
    const list = m.pkgs.map(q).join(" ");
    return [
      "need_pip",
      "python3 -m pip install --user -q " + list + " || python3 -m pip install --user --break-system-packages -q " + list + " && exit 0",
      'echo "system pip refused the install, using a private virtual environment"',
      'V="$HOME/.venus/venvs/' + key + '"; python3 -m venv "$V" && "$V/bin/pip" install -q ' + list,
      'for f in "$V"/bin/*; do b=$(basename "$f"); case "$b" in python*|pip*|activate*|Activate*|easy_install*|wheel|deactivate*) continue;; esac; ln -sf "$f" "$HOME/.local/bin/$b"; done'
    ].join("\n");
  }
  return "false";
}

// ---------------- running one install script: no time limit, only a real hang is cut ----------------
function cpuSeconds(pgid) {
  const r = spawnSync("ps", ["-eo", "pgid=,time="], {encoding: "utf8", timeout: 8000});
  let total = 0;
  for (const line of String(r.stdout || "").split("\n")) {
    const m = /^\s*(\d+)\s+(?:(\d+)-)?(\d+):(\d+):(\d+)/.exec(line);
    if (m && Number(m[1]) === pgid) total += (Number(m[2] || 0) * 86400) + Number(m[3]) * 3600 + Number(m[4]) * 60 + Number(m[5]);
  }
  return total;
}
function rxBytes() {
  try {
    let t = 0;
    for (const l of fs.readFileSync("/proc/net/dev", "utf8").split("\n").slice(2)) {
      const p = l.trim().split(/[:\s]+/);
      if (p[0] && p[0] !== "lo") t += Number(p[1]) || 0;
    }
    return t;
  } catch (e) { return 0; }
}
const HAS_FLOCK = (() => { try { return spawnSync("bash", ["-c", "command -v flock"], {stdio: "ignore"}).status === 0; } catch (e) { return false; } })();

export function runBash(script, label, ctl) {
  return new Promise((resolve) => {
    fs.mkdirSync(VDIR + "/tmp", {recursive: true});
    const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const sf = VDIR + "/tmp/" + id + ".sh", lf = VDIR + "/tmp/" + id + ".log";
    fs.writeFileSync(sf, PRE + script + "\n");
    const cmd = HAS_FLOCK
      ? 'exec 9>/tmp/venus-install.lock; if ! flock -n 9; then echo "another install is running on this computer, waiting for it..."; flock 9; fi; bash ' + sf
      : "bash " + sf;
    const fd = fs.openSync(lf, "a");
    const c = spawn("bash", ["-c", cmd], {detached: true, stdio: ["ignore", fd, fd]});
    try { fs.closeSync(fd); } catch (e) {}
    const t0 = Date.now();
    let done = false, lastSize = 0, lastCpu = 0, lastRx = rxBytes(), lastMove = Date.now(), lastSay = Date.now(), sayEvery = 30000;
    const tail = (n) => { try { return clean(fs.readFileSync(lf, "utf8")).split("\n").map((x) => x.trim()).filter(Boolean).slice(-n); } catch (e) { return []; } };
    const kill = () => { try { process.kill(-c.pid, "SIGKILL"); } catch (e) { try { c.kill("SIGKILL"); } catch (x) {} } };
    const finish = (r) => {
      if (done) return;
      done = true;
      clearInterval(iv);
      r.tail = tail(30).join("\n").slice(-1800);
      try { fs.unlinkSync(sf); fs.unlinkSync(lf); } catch (e) {}
      resolve(r);
    };
    const iv = setInterval(() => {
      if (done) return;
      if (ctl.stopped()) { kill(); return finish({ok: false, code: 130, stopped: true}); }
      let size = 0; try { size = fs.statSync(lf).size; } catch (e) {}
      const cpu = cpuSeconds(c.pid), rx = rxBytes();
      if (size !== lastSize || cpu !== lastCpu || rx - lastRx > 2000) { lastMove = Date.now(); lastSize = size; lastCpu = cpu; }
      lastRx = rx;
      if (Date.now() - lastMove > STALL_MS) { kill(); return finish({ok: false, code: 124, stalled: true}); }
      if (Date.now() - lastSay >= sayEvery) {
        lastSay = Date.now();
        if (Date.now() - t0 > 300000) sayEvery = 60000;
        const last = tail(1)[0] || "working...";
        ctl.emit("🔧 " + label + " · " + fmt(Date.now() - t0) + " · " + last.slice(0, 110));
        ctl.beat();
      }
    }, 2000);
    c.on("close", (code) => finish({ok: code === 0, code: code}));
    c.on("error", () => finish({ok: false, code: 1}));
  });
}

function diskFreeKB() {
  const r = spawnSync("bash", ["-c", "df -Pk \"$HOME\" | awk 'NR==2{print $4}'"], {encoding: "utf8", timeout: 8000});
  return Number(String(r.stdout || "").trim()) || 0;
}
async function makeRoom(ctl) {
  if (diskFreeKB() > 1500000) return;
  ctl.emit("🔧 Low disk space: clearing package caches first.");
  await runBash('$SUDO apt-get clean >/dev/null 2>&1 || true; python3 -m pip cache purge >/dev/null 2>&1 || true; npm cache clean --force >/dev/null 2>&1 || true; rm -rf "$HOME/.cache/pip" /tmp/venus-dl.* 2>/dev/null || true', "freeing disk space", ctl);
}
function pathFile() {
  try {
    const rc = HOME + "/.bashrc";
    const txt = fs.existsSync(rc) ? fs.readFileSync(rc, "utf8") : "";
    if (txt.indexOf("venus-env") < 0) fs.appendFileSync(rc, '\nexport PATH="$HOME/.local/bin:$HOME/.npm-global/bin:$HOME/.cargo/bin:/usr/local/go/bin:$HOME/go/bin:$PATH" # venus-env\n');
  } catch (e) {}
}

// ---------------- ensure ONE tool ----------------
const kindName = {apt: "apt", pip: "pip", npm: "npm", cargo: "cargo", go: "go", gh: "a GitHub release", url: "a download", src: "a build from source", script: "your install script", fn: "the official installer"};
async function ensureOne(s, ctl) {
  const e = REG[ALIAS[s.name.toLowerCase()]] || null;
  const label = e ? e.n : s.name;
  const check = s.check || checkFor(e, label);
  if (!s.force && have(check)) {
    remember(label, "already installed");
    return {name: label, ok: true, how: "already installed", secs: 0, version: versionOf(e, label)};
  }
  const t0 = Date.now();
  ctl.emit("🔧 " + label + " is not on this computer yet. Installing it now: no time limit, it runs until it is ready.");
  pathFile();
  await makeRoom(ctl);
  const tried = [];
  for (const m of methodsFor(label, s)) {
    if (ctl.stopped()) throw new Error("STOPPED");
    if (m.generic || m.kind === "pip" || m.kind === "npm" || m.kind === "cargo") {
      let why = "";
      for (const p of m.pkgs || []) { why = await guardPackage(m.kind, p); if (why) break; }
      if (why) { tried.push(m.kind + ": skipped for safety (" + why + ")"); continue; }
    }
    if (m.generic && m.kind === "apt") {
      const r = spawnSync("bash", ["-c", "apt-cache policy " + m.pkgs[0] + " 2>/dev/null | grep -q 'Candidate: [^(]'"], {timeout: 20000});
      if (r.status !== 0) { tried.push("apt: no package called " + m.pkgs[0]); continue; }
    }
    let script;
    try {
      if (m.kind === "gh") { const a = await resolveGh(m.repo, m.bin); ctl.emit("🔧 " + label + ": downloading " + a.name + " from GitHub."); script = dlScript(a.url, a.name, m.bin); }
      else if (m.kind === "url") { const fname = m.url.split("?")[0].split("/").pop() || "asset"; script = dlScript(m.url, fname, m.bin); }
      else if (m.kind === "src") script = srcScript(m.url, m.bin);
      else script = scriptFor(m);
    } catch (err) { tried.push(m.kind + ": " + String(err && err.message ? err.message : err).slice(0, 120)); continue; }
    ctl.emit("🔧 " + label + ": trying " + (kindName[m.kind] || m.kind) + (m.pkgs ? " (" + m.pkgs.slice(0, 4).join(", ") + ")" : "") + ".");
    const r = await runBash(script, label + " via " + m.kind, ctl);
    if (r.stopped) throw new Error("STOPPED");
    if (r.ok && have(check)) {
      remember(label, m.kind);
      const secs = Math.round((Date.now() - t0) / 1000);
      ctl.emit("✅ " + label + " is ready (" + (kindName[m.kind] || m.kind) + ", " + fmt(Date.now() - t0) + ").");
      return {name: label, ok: true, how: kindName[m.kind] || m.kind, secs: secs, version: versionOf(e, label)};
    }
    const why = r.stalled ? "hung for " + fmt(STALL_MS) + " with no output, CPU or network" : r.ok ? "installed, but the check still fails (" + check.slice(0, 60) + ")" : "exit " + r.code + ": " + String(r.tail || "").split("\n").slice(-2).join(" | ").slice(0, 200);
    tried.push(m.kind + ": " + why);
    ctl.emit("⚠️ " + label + " via " + m.kind + " did not work (" + why.slice(0, 90) + "). Trying the next way.");
  }
  forgetFailed(label, tried);
  return {name: label, ok: false, how: "", secs: Math.round((Date.now() - t0) / 1000), tried: tried};
}

let chain = Promise.resolve();
/** Installs are queued: one at a time on a computer, so two installs never fight over the package lock. */
export function ensureQueued(specs, ctl) {
  const run = async () => { const out = []; for (const s of specs) out.push(await ensureOne(s, ctl)); return out; };
  const p = chain.then(run);
  chain = p.catch(() => {});
  return p;
}
export function ensureProse(results, note) {
  const lines = [];
  for (const r of results) {
    if (r.ok) lines.push("READY: " + r.name + " (" + r.how + (r.secs ? ", " + fmt(r.secs * 1000) : "") + ")" + (r.version ? " - " + r.version : "") + ". Use it now.");
    else lines.push("NOT INSTALLED: " + r.name + ". Tried -> " + (r.tried || []).join(" ; ") + "\nNEXT: do NOT give up and do NOT say it cannot be done. (1) Search the web for how this tool is installed on Linux, then call ensure again with hints: {\"tools\":[\"" + r.name + "\"],\"apt\":[..],\"pip\":[..],\"npm\":[..],\"github\":\"owner/repo\",\"url\":\"https://...\",\"source\":\"https://github.com/owner/repo\",\"script\":\"install command\"}. (2) Or reach the same result with a tool you already have (a python script, ffmpeg, libreoffice, the browser). (3) Only if both fail, finish with an honest summary of the exact blocker.");
  }
  if (note) lines.push("NOTE: " + note);
  return lines.join("\n").slice(0, 3800);
}

// ---------------- reading what went wrong, and what "I cannot" sounds like ----------------
export function missingFromOutput(text) {
  const t = String(text || "").slice(0, 20000);
  const out = [];
  const add = (n, why) => { if (n && !out.some((o) => o.name === n)) out.push({name: n, why: why}); };
  let m;
  const reCmd = /(?:bash|sh|zsh): (?:line \d+: )?([A-Za-z0-9._+-]{1,40}): (?:command )?not found/g;
  while ((m = reCmd.exec(t))) add(m[1], "command not found");
  const reMod = /No module named '([A-Za-z0-9_]+)/g;
  while ((m = reMod.exec(t))) add(IMPORT_TO_PIP[m[1]] || m[1].replace(/_/g, "-"), "python module missing");
  const reNode = /Cannot find (?:module|package) '([^'.\/][^']{0,60})'/g;
  while ((m = reNode.exec(t))) add(m[1], "node module missing");
  return out.slice(0, 4);
}
const SAFE_BYPASS = /^\s*(SAFETY|NEEDS[- ]USER|NEEDS)\b/i;
const CANT = [
  /\bI\s*(?:can(?:no|')t|cannot|am\s+(?:not\s+able|unable)|'m\s+(?:not\s+able|unable)|was\s+unable|could\s+not|couldn't|do\s+not\s+have|don't\s+have)\b/i,
  /\b(?:unable|not\s+able)\s+to\b/i,
  /\b(?:is|are|was|were)\s+(?:not|n't)\s+(?:installed|available|supported|possible)\b/i,
  /\bnot\s+installed\b|\bcommand\s+not\s+found\b|\bno\s+such\s+(?:tool|command|module|program)\b/i,
  /\bbeyond\s+(?:my|the)\s+(?:ability|capabilities|scope)\b/i,
  /\b(?:lack|lacks|missing)\s+(?:the\s+)?(?:tool|software|program|library|package)\b/i
];
export function looksLikeCant(text) { const t = String(text || ""); return CANT.some((r) => r.test(t)); }
const TOOLISH = /\b(tool|install|installed|installing|command|module|package|software|program|library|binary|not available|not supported|missing|dependency|dependencies)\b/i;
/** true = the final answer sounds like a refusal about a missing tool, so it is sent back to install and try */
export function refusalGate(summary) {
  const s = String(summary || "").trim();
  if (!s || SAFE_BYPASS.test(s) || s.length > 2500) return false;
  const head = s.slice(0, 500);
  if (looksLikeCant(head) && TOOLISH.test(head)) return true;
  return s.length < 160 && looksLikeCant(s) && !/\b(deliver|delivered|saved|created|found|verified|done|completed|ready|finished)\b/i.test(s);
}

// ---------------- command line: node ensure.mjs ffmpeg yt-dlp ----------------
if (process.argv[1] && /ensure\.mjs$/.test(process.argv[1]) && process.argv[2]) {
  const names = process.argv.slice(2).filter((x) => !x.startsWith("--"));
  const {specs} = parseEnsureArgs({tools: names, force: process.argv.indexOf("--force") >= 0});
  const ctl = {emit: (t) => console.log(t), beat: () => {}, stopped: () => false};
  ensureQueued(specs, ctl).then((res) => { console.log(ensureProse(res, "")); process.exit(res.every((r) => r.ok) ? 0 : 1); }).catch((e) => { console.log(String(e && e.message ? e.message : e)); process.exit(1); });
}
`;
