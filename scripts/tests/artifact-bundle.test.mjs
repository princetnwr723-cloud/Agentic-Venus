// Multi-file code projects: the browser bundler (lib/artifact-bundle.ts) and the preview mode of a project (lib/artifacts.ts).
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { bundleProject, cdnUrl, scanSpecs, resolvePagePath, pickEntry } from "../../lib/artifact-bundle.ts";
import { codePreview, previewMode, sandboxPlan, makeArtifact } from "../../lib/artifacts.ts";

const vite = [
  { path: "dashboard/package.json", content: JSON.stringify({ dependencies: { react: "^18.2.0", "react-dom": "^18.2.0", "lucide-react": "^0.383.0" }, devDependencies: { vite: "^5.0.0", tailwindcss: "^3.4.0" } }) },
  { path: "dashboard/index.html", content: `<!doctype html><html><head><title>D</title><link rel="icon" href="/logo.svg"></head><body><div id="root"></div><script type="module" src="/src/main.jsx"></script></body></html>` },
  { path: "dashboard/public/logo.svg", content: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><rect width="1" height="1"/></svg>` },
  { path: "dashboard/src/main.jsx", content: `import React from "react";\nimport { createRoot } from "react-dom/client";\nimport App from "./App";\nimport "./index.css";\ncreateRoot(document.getElementById("root")).render(<App />);` },
  { path: "dashboard/src/App.jsx", content: `import { useState } from "react";\nimport { Home } from "lucide-react";\nimport Card from "./components/Card";\nimport { App as Self } from "./App";\nexport default function App(){ const [n]=useState(0); return <Card><Home/>{n}</Card> }` },
  { path: "dashboard/src/components/Card.tsx", content: `import type { ReactNode } from "react";\nexport default function Card({children}:{children:ReactNode}){ return <div className="p-4">{children}</div> }` },
  { path: "dashboard/src/index.css", content: `@tailwind base;\n@tailwind components;\n@tailwind utilities;\nbody{margin:0}\n.btn{@apply px-2 py-1}` },
  { path: "dashboard/tailwind.config.js", content: `/** @type {import('tailwindcss').Config} */\nexport default { content: ["./index.html"], theme: { extend: { colors: { brand: "#123456" } } }, plugins: [] }` },
];

test("a Vite + React project in a subfolder runs in the browser: modules, jsx, tsx, css, tailwind, public files", () => {
  assert.equal(previewMode({ kind: "code", content: "", files: vite }), "frame");
  const b = bundleProject(vite);
  assert.ok(b);
  assert.equal(b.entry, "dashboard/index.html");
  assert.equal(b.tailwind, true);
  assert.match(b.html, /cdn\.tailwindcss\.com/);
  assert.match(b.html, /@babel\/standalone/);
  assert.match(b.html, /tailwind\.config=__tw/);
  assert.match(b.html, /data:image\/svg\+xml/);               // the favicon from public/
  assert.doesNotMatch(b.html, /src="\/src\/main\.jsx"/);       // the module script is replaced by the boot script
  const proj = JSON.parse(/window\.__VPROJ=(\{.*?\});\(function/s.exec(b.html)[1].replace(/\\u003c/g, "<"));
  const keys = proj.mods.map((m) => m.key.replace(proj.base, ""));
  for (const k of ["dashboard/src/main.jsx", "dashboard/src/App.jsx", "dashboard/src/components/Card.tsx", "dashboard/src/index.css"]) assert.ok(keys.includes(k), k);
  const app = proj.mods.find((m) => m.key.endsWith("/App.jsx"));
  assert.equal(app.lang, "jsx");
  assert.equal(app.deps["lucide-react"], "https://cdn.jsdelivr.net/npm/lucide-react@0.383.0/+esm");
  assert.equal(app.deps["react"], "https://cdn.jsdelivr.net/npm/react@18.2.0/+esm");
  assert.equal(app.deps["react/jsx-runtime"], "https://cdn.jsdelivr.net/npm/react@18.2.0/jsx-runtime/+esm");
  assert.ok(app.deps["./components/Card"].endsWith("/dashboard/src/components/Card.tsx"));
  assert.ok(app.deps["./App"].endsWith("/dashboard/src/App.jsx"));   // a circular import is fine (import map)
  const css = proj.mods.find((m) => m.key.endsWith("index.css"));
  assert.match(css.code, /text\/tailwindcss/);
  assert.doesNotMatch(css.code, /@tailwind/);
});

test("the boot script compiles, rewrites imports to blob modules, builds the import map and starts the entry", () => {
  const b = bundleProject(vite);
  const scripts = [...b.html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]).filter((c) => c.includes("__VPROJ"));
  assert.equal(scripts.length, 1);
  const added = []; const blobs = [];
  const el = (tag) => ({ tag, set textContent(v) { this._t = v; }, get textContent() { return this._t; }, setAttribute() {} });
  const ctx = {
    window: {}, console, JSON, URL: { createObjectURL: (blob) => { blobs.push(blob.code); return "blob:test/" + blobs.length; } }, Blob: class { constructor(p) { this.code = p[0]; } },
    Babel: { transform: (code) => ({ code: code.replace(/<Card>.*<\/Card>|<App \/>|<Home\/>|<div[^]*<\/div>/g, "null").replace(/^import type.*$/m, "") + '\nimport {jsx as _jsx} from "react/jsx-runtime";' }) },
    document: { readyState: "complete", head: { appendChild: (n) => added.push(n) }, body: { appendChild: (n) => added.push(n) }, createElement: el, getElementById: () => ({}) },
    parent: { postMessage() {} }, btoa, unescape, encodeURIComponent, decodeURIComponent,
  };
  ctx.window = ctx; ctx.window.__VENUS_ENV__ = {};
  vm.runInNewContext(scripts[0], ctx);
  const map = added.find((n) => n.type === "importmap");
  assert.ok(map, "import map");
  const imports = JSON.parse(map.textContent).imports;
  assert.ok(Object.keys(imports).length >= 4);
  assert.ok(Object.values(imports).every((u) => u.startsWith("blob:")));
  const app = blobs.find((c) => c.includes("lucide-react"));
  assert.match(app, /https:\/\/cdn\.jsdelivr\.net\/npm\/lucide-react@0\.383\.0\/\+esm/);
  assert.match(app, /https:\/\/app\.venus\.invalid\/dashboard\/src\/components\/Card\.tsx/);
  const entry = added.find((n) => n.type === "module");
  assert.match(entry.textContent, /import "https:\/\/app\.venus\.invalid\/dashboard\/src\/main\.jsx"/);
});

test("a plain site: css and js files are inlined, relative names without ./ work, img svg becomes a data url", () => {
  const files = [
    { path: "index.html", content: `<html><head><link rel="stylesheet" href="css/style.css"></head><body><img src="img/a.svg"><a href="about.html">About</a><script src="js/app.js"></script></body></html>` },
    { path: "css/style.css", content: `body{background:url(../img/a.svg)}` },
    { path: "js/app.js", content: `console.log("hi")` },
    { path: "img/a.svg", content: `<svg xmlns="http://www.w3.org/2000/svg"/>` },
    { path: "about.html", content: `<h1>About</h1>` },
  ];
  const p = codePreview(files);
  assert.equal(p.how, "page");
  assert.match(p.doc, /<style[^>]*>body\{background:url\("data:image\/svg\+xml/);
  assert.match(p.doc, /console\.log\("hi"\)/);
  assert.match(p.doc, /<img src="data:image\/svg\+xml/);
  assert.deepEqual(p.pages.sort(), ["about.html", "index.html"]);
  assert.match(p.doc, /t:"nav"/);                                  // a click on about.html asks the viewer to open it
  const about = codePreview(files, { entry: "about.html" });
  assert.equal(about.entry, "about.html");
  assert.match(about.doc, /<h1>About<\/h1>/);
  assert.equal(resolvePagePath(files, "index.html", "./about.html#x"), "about.html");
  assert.equal(pickEntry(files), "index.html");
});

test("ES modules without any framework, text/babel pages, and sources without an index.html", () => {
  const mod = bundleProject([
    { path: "index.html", content: `<body><script type="module" src="./main.js"></script></body>` },
    { path: "main.js", content: `import { add } from "./lib/math.js";\nimport data from "./data.json";\nimport nope from "./missing.js";\nconsole.log(add(1,2), data)` },
    { path: "lib/math.js", content: `export const add=(a,b)=>a+b` },
    { path: "data.json", content: `{"a":1}` },
  ]);
  const proj = JSON.parse(/window\.__VPROJ=(\{.*?\});\(function/s.exec(mod.html)[1]);
  const main = proj.mods.find((m) => m.key.endsWith("/main.js"));
  assert.equal(main.lang, "");                                      // plain js is not compiled
  assert.match(proj.mods.find((m) => m.key === main.deps["./missing.js"]).code, /File not found: \.\/missing\.js/);
  assert.match(proj.mods.find((m) => m.key.endsWith("data.json")).code, /export default \{"a":1\}/);
  assert.doesNotMatch(mod.html, /@babel\/standalone/);

  const babel = bundleProject([{ path: "index.html", content: `<div id=r></div><script type="text/babel" src="app.jsx"></script>` }, { path: "app.jsx", content: `ReactDOM.render(<b>hi</b>, r)` }]);
  assert.match(babel.html, /@babel\/standalone/);
  assert.match(babel.html, /<script type="text\/babel">ReactDOM\.render/);

  const synth = bundleProject([{ path: "src/App.jsx", content: `export default function App(){ return <p>x</p> }` }]);
  assert.ok(synth);
  assert.match(synth.html, /id="root"/);
  assert.match(synth.html, /__venus_main\.jsx/);
  assert.equal(bundleProject([{ path: "notes.txt", content: "x" }]), null);
});

test("imports are found in every shape; bare imports get the version from package.json", () => {
  assert.deepEqual(scanSpecs(`import a from "x";\nimport {\n b,\n c } from './y.js';\nimport "./z.css";\nexport * from "w";\nexport { q } from "v";\nconst m = await import("lazy");`).sort(), ["./y.js", "./z.css", "lazy", "v", "w", "x"]);
  assert.equal(cdnUrl("react-dom/client", { "react-dom": "^18.3.1" }), "https://cdn.jsdelivr.net/npm/react-dom@18.3.1/client/+esm");
  assert.equal(cdnUrl("@scope/pkg/sub", {}), "https://cdn.jsdelivr.net/npm/@scope/pkg/sub/+esm");
  assert.equal(cdnUrl("react", {}), "https://cdn.jsdelivr.net/npm/react@18/+esm");
});

test("heavy projects go to the cloud computer, light ones stay in the browser", () => {
  const next = [{ path: "package.json", content: JSON.stringify({ dependencies: { next: "14.2.0", react: "18", "react-dom": "18" } }) }, { path: "app/page.tsx", content: "export default function P(){return <div/>}" }];
  assert.equal(previewMode({ kind: "code", content: "", files: next }), "sandbox");
  assert.equal(sandboxPlan({ kind: "code", content: "", files: next }).label, "Next.js");
  assert.equal(previewMode({ kind: "code", content: "", files: vite }), "frame");
  assert.equal(sandboxPlan({ kind: "code", content: "", files: vite }), null);
  assert.equal(sandboxPlan({ kind: "code", content: "", files: vite }, true).mode, "web");       // "Run in sandbox" button
  const go = makeArtifact({ type: "code", language: "go" }, "package main\nfunc main(){}");
  assert.equal(previewMode(go), "sandbox");
  assert.equal(previewMode(makeArtifact({ type: "code", language: "python" }, "print(1)")), "frame");
  assert.equal(previewMode(makeArtifact({ type: "html" }, "<h1>x</h1>")), "frame");
  assert.equal(previewMode(makeArtifact({ type: "markdown" }, "# hi")), "markdown");
});

test("a python project with several files and a js project with modules run as a console in the browser", () => {
  const py = codePreview([{ path: "main.py", content: "from util import f\nprint(f())" }, { path: "util.py", content: "def f(): return 1" }]);
  assert.equal(py.how, "run");
  assert.match(py.doc, /runpy\.run_path/);
  assert.match(py.doc, /util\.py/);
  const js = codePreview([{ path: "main.js", content: `import {a} from "./a.js";\nconsole.log(a)` }, { path: "a.js", content: "export const a=1" }]);
  assert.equal(js.how, "run");
  assert.match(js.doc, /__VPROJ/);
  const ts = codePreview([{ path: "main.ts", content: "const x: number = 1; console.log(x)" }]);
  assert.match(ts.doc, /typescript/);
});
