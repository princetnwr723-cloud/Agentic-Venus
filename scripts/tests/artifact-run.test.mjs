// How a project runs in the cloud computer (lib/artifact-run.ts) and the video renderer that runs there (lib/artifact-render.ts).
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { planRun, runScript, renderScript, safeProjectFiles, inferPipPackages, inferNpmPackages, PREVIEW_ROOT } from "../../lib/artifact-run.ts";
import { VIDEO_RENDER_PY } from "../../lib/artifact-render.ts";
import { parseVideoSpec } from "../../lib/artifacts.ts";

const F = (o) => Object.entries(o).map(([path, content]) => ({ path, content }));
const bashOk = (script) => spawnSync("bash", ["-n"], { input: script }).status === 0;

test("Next.js, Nuxt, Astro, Angular, CRA run as a dev server on port 3000, bound to all addresses", () => {
  const mk = (dep, extra = {}) => planRun(F({ "package.json": JSON.stringify({ dependencies: { [dep]: "1.0.0", ...extra } }), "index.js": "" }));
  const n = mk("next", { react: "18" });
  assert.equal(n.mode, "web"); assert.equal(n.label, "Next.js"); assert.equal(n.port, 3000);
  assert.match(n.start, /next dev -H 0\.0\.0\.0 -p 3000/);
  assert.match(n.install, /npm install/);
  assert.match(mk("nuxt").start, /nuxt dev --host 0\.0\.0\.0/);
  assert.match(mk("astro").start, /astro dev --host 0\.0\.0\.0/);
  assert.match(mk("@angular/core").start, /ng serve --host 0\.0\.0\.0.*--disable-host-check/);
  assert.equal(mk("react-scripts").env.DANGEROUSLY_DISABLE_HOST_CHECK, "true");
  const e = planRun(F({ "package.json": JSON.stringify({ dependencies: { express: "4" }, scripts: { start: "node server.js" } }), "server.js": "app.listen(5050)" }));
  assert.equal(e.label, "Express"); assert.equal(e.port, 5050); assert.equal(e.start, "npm start");
  const v = planRun(F({ "package.json": JSON.stringify({ devDependencies: { vite: "5", "@vitejs/plugin-vue": "5" }, dependencies: { vue: "3" } }), "src/App.vue": "<template/>", "index.html": "<div id=app>" }));
  assert.equal(v.mode, "web"); assert.match(v.start, /vite --host 0\.0\.0\.0/);
  assert.match(v.env.__VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS, /e2b/);        // vite refuses unknown hosts otherwise
});

test("python web frameworks, node servers, go, php are detected; plain scripts stay in the browser", () => {
  const fl = planRun(F({ "app.py": "from flask import Flask\napp = Flask(__name__)\n@app.route('/')\ndef i(): return 'x'" }));
  assert.equal(fl.label, "Flask"); assert.match(fl.start, /flask --app 'app' run --host 0\.0\.0\.0 --port 3000/); assert.match(fl.install, /flask/);
  const fa = planRun(F({ "main.py": "import fastapi\napp = fastapi.FastAPI()\nfrom fastapi import FastAPI\napi = FastAPI()", "requirements.txt": "fastapi" }));
  assert.equal(fa.label, "FastAPI"); assert.match(fa.start, /uvicorn main:api --host 0\.0\.0\.0 --port 3000/); assert.match(fa.install, /PROJECT_ROOT\/requirements\.txt/);
  assert.match(planRun(F({ "app.py": "import streamlit as st\nst.title('x')" })).start, /streamlit run 'app\.py' --server\.port 3000 --server\.address 0\.0\.0\.0/);
  const nodeSrv = planRun(F({ "server.js": "const express=require('express');const app=express();app.listen(8080)" }));
  assert.equal(nodeSrv.label, "Node.js server"); assert.equal(nodeSrv.port, 8080); assert.match(nodeSrv.install, /express/);
  const go = planRun(F({ "go.mod": "module x", "main.go": 'package main\nimport "net/http"\nfunc main(){ http.ListenAndServe(":9000", nil) }' }));
  assert.equal(go.mode, "web"); assert.equal(go.port, 9000);
  assert.equal(planRun(F({ "main.go": "package main\nfunc main(){ println(1) }" })).mode, "cli");
  assert.equal(planRun(F({ "main.rs": "fn main(){}" })).mode, "cli");
  assert.equal(planRun(F({ "a.c": "int main(){return 0;}" })).label, "C");
  assert.equal(planRun(F({ "Main.java": "public class Main { public static void main(String[] a){} }" })).label, "Java");
  assert.equal(planRun(F({ "hello.py": "print(1)" })).mode, "browser");
  assert.equal(planRun(F({ "hello.py": "print(1)" }), { sandbox: true }).mode, "cli");
  assert.equal(planRun(F({ "a.js": "console.log(1)" })).mode, "browser");
  assert.equal(planRun(F({ "a.js": "require('fs').readFileSync('x')" })).mode, "cli");
  assert.equal(planRun(F({ "index.html": "<h1>x</h1>" })).mode, "browser");
  assert.match(planRun(F({ "index.html": "<h1>x</h1>" }), { sandbox: true }).start, /http\.server 3000/);
  assert.equal(planRun(F({ "notes.txt": "x" })).mode, "none");
  assert.equal(planRun(F({ "index.php": "<?php echo 1;" })).label, "PHP");
});

test("packages are inferred when there is no package.json / requirements.txt", () => {
  assert.deepEqual(inferPipPackages(F({ "a.py": "import os\nimport requests\nfrom PIL import Image\nimport helper", "helper.py": "" })).sort(), ["pillow", "requests"]);
  assert.deepEqual(inferPipPackages(F({ "a.py": "import requests", "requirements.txt": "requests" })), []);
  assert.deepEqual(inferNpmPackages(F({ "a.js": "const e=require('express'); import x from 'lodash/fp'; require('fs'); import y from './y'" })).sort(), ["express", "lodash"]);
});

test("the scripts for the cloud computer are valid bash and report their phases", () => {
  const web = planRun(F({ "package.json": JSON.stringify({ dependencies: { next: "14" } }) }));
  const s = runScript(web, "pvabc123", `${PREVIEW_ROOT}/demo`);
  assert.ok(bashOk(s));
  for (const p of ["tools", "install", "start", "wait", "ready", "failed"]) assert.match(s, new RegExp(`phase ${p} `));
  assert.match(s, /127\.0\.0\.1:3000/);
  assert.match(s, /setsid nohup/);
  const cli = planRun(F({ "main.go": "package main\nfunc main(){}" }));
  const c = runScript(cli, "pvxyz", `${PREVIEW_ROOT}/demo`);
  assert.ok(bashOk(c)); assert.match(c, /phase done /);
  assert.ok(bashOk(renderScript("pvvid", `${PREVIEW_ROOT}/video`)));
  assert.match(renderScript("pvvid", "/x"), /\[s\]erve\.py 8765/); // bracketed: pkill must not match its own shell
});

test("unsafe or oversized projects are cut down before they reach the computer", () => {
  const out = safeProjectFiles([{ path: "../etc/passwd", content: "x" }, { path: "a/../../b", content: "x" }, { path: "node_modules/x/i.js", content: "x" }, { path: ".git/config", content: "x" }, { path: "src/ok.js", content: "ok" }, { path: "/abs/p.js", content: "y" }]);
  assert.deepEqual(out.map((f) => f.path), ["src/ok.js", "abs/p.js"]);
  assert.equal(safeProjectFiles(Array.from({ length: 200 }, (_, i) => ({ path: `f${i}.txt`, content: "x" }))).length, 80);
});

const haveRender = spawnSync("python3", ["-c", "import PIL, numpy"]).status === 0 && spawnSync("ffmpeg", ["-version"]).status === 0;
test("the frame-by-frame renderer turns a storyboard into a real MP4 (video + music)", { skip: !haveRender && "needs python3, Pillow, numpy and ffmpeg" }, () => {
  const spec = parseVideoSpec(JSON.stringify({ title: "T", music: "upbeat", voice: false, scenes: [
    { duration: 1, bg: { type: "gradient", colors: ["#0f172a", "#1d4ed8"] }, caption: "Hi", elements: [{ type: "text", text: "Hello", anim: "fadeUp" }] },
    { duration: 1, bg: "#111", elements: [{ type: "counter", to: 500 }, { type: "bar", value: 0.5, y: 0.7 }, { type: "shape", shape: "circle", x: 0.2, y: 0.2 }] }] }));
  const dir = mkdtempSync(join(tmpdir(), "venus-render-"));
  writeFileSync(join(dir, "spec.json"), JSON.stringify(spec)); writeFileSync(join(dir, "render.py"), VIDEO_RENDER_PY);
  const r = spawnSync("python3", ["render.py", "spec.json", "out.mp4", "progress.txt"], { cwd: dir, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(existsSync(join(dir, "out.mp4")));
  assert.match(readFileSync(join(dir, "progress.txt"), "utf8"), /^60\/60 done/);
  const probe = spawnSync("ffprobe", ["-v", "error", "-show_entries", "stream=codec_name", "-of", "csv=p=0", join(dir, "out.mp4")], { encoding: "utf8" });
  assert.match(probe.stdout, /h264/); assert.match(probe.stdout, /aac/);
});
