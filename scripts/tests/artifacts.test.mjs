// Artifacts: the agent writes ```artifact blocks; the chat parses them and runs them in a sandbox page. Pure logic only.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseInfo, artifactFenceStart, artifactFenceEnd, makeArtifact, buildSrcDoc, plainFenceArtifact, parseVideoSpec, videoSeconds, deckCount, codePreview, downloadable, cleanPath } from "../../lib/artifacts.ts";

test("fence line: attributes, and a longer fence closes only with a fence as long", () => {
  assert.deepEqual(parseInfo(`type="html" id='snake' title="Snake game"`), { type: "html", id: "snake", title: "Snake game" });
  assert.equal(artifactFenceStart("```js"), null);
  assert.equal(artifactFenceStart('````artifact type="markdown"').ticks, 4);
  assert.equal(artifactFenceEnd("```", 4), false);
  assert.equal(artifactFenceEnd("````", 4), true);
});

test("kinds, ids and titles are worked out even when the model is sloppy", () => {
  assert.equal(makeArtifact({ type: "slides" }, "<section>a</section>").kind, "deck");
  assert.equal(makeArtifact({}, "<svg viewBox='0 0 1 1'></svg>").kind, "svg");
  assert.equal(makeArtifact({}, "graph TD; A-->B").kind, "mermaid");
  assert.equal(makeArtifact({ type: "html" }, "<!doctype html><title>Hello there</title>").title, "Hello there");
  assert.equal(makeArtifact({ title: "My Cool App!" }, "<p>x</p>").id, "my-cool-app");
  assert.equal(makeArtifact({ type: "html" }, "```html\n<p>x</p>\n```").content, "<p>x</p>");
});

test("every sandbox page carries a strict CSP, the storage shim and no same-origin hooks", () => {
  for (const [t, body] of [["html", "<h1>x</h1>"], ["react", "export default function App(){return <div/>}"], ["svg", "<svg viewBox='0 0 1 1'/>"], ["mermaid", "graph TD; A-->B"], ["deck", "<section>a</section>"]]) {
    const d = buildSrcDoc(makeArtifact({ type: t }, body));
    assert.match(d, /Content-Security-Policy/, t);
    assert.match(d, /default-src 'none'/, t);
    assert.match(d, /window\.storage=/, t);
    assert.doesNotMatch(d, /connect-src[^;]*api\.anthropic|connect-src \*/, t);
  }
});

test("svg: scripts and event handlers are stripped", () => {
  const d = buildSrcDoc(makeArtifact({ type: "svg" }, `<svg viewBox="0 0 9 9"><circle r="3" onclick="alert(1)"/><script>alert(1)</script></svg>`));
  assert.doesNotMatch(d, /alert\(1\)/);
  assert.match(d, /<circle/);
});

test("react: imports of react and recharts become globals, the default export is mounted", () => {
  const d = buildSrcDoc(makeArtifact({ type: "react" }, `import { useState } from "react";\nimport { LineChart } from "recharts";\nexport default function Counter(){ const [n]=useState(0); return <b>{n}</b> }`));
  assert.match(d, /const \{useState\} = React;/);
  assert.match(d, /window\.Recharts/);
  assert.match(d, /typeof Counter!==/);
  assert.doesNotMatch(d, /export default/);
});

test("deck: one slide per <section>, author classes and styles are kept", () => {
  const a = makeArtifact({ type: "deck" }, `<style>.x{color:red}</style><section class="x" style="background:#123"><h1>One</h1></section><section><h1>Two</h1></section>`);
  assert.equal(deckCount(a.content), 2);
  const d = buildSrcDoc(a);
  assert.match(d, /class="slide x"/);
  assert.match(d, /\.x\{color:red\}/);
});

test("video: the JSON is cleaned, bounded and turned into a player", () => {
  const a = makeArtifact({ type: "video" }, JSON.stringify({ aspect: "9:16", scenes: [{ duration: 3, elements: [{ type: "text", text: "Hi" }] }, { duration: 999, elements: [{ type: "shape" }] }, { duration: 2, elements: [] }] }));
  const s = parseVideoSpec(a.content);
  assert.equal(s.width, 720); assert.equal(s.height, 1280);
  assert.equal(s.scenes.length, 2);               // the empty scene is dropped
  assert.equal(s.scenes[1].duration, 60);          // clamped
  assert.equal(videoSeconds(s), 63);
  assert.equal(parseVideoSpec("not json"), null);
  assert.equal(parseVideoSpec(JSON.stringify({ scenes: [] })), null);
  assert.match(buildSrcDoc(a), /MediaRecorder/);
  assert.equal(parseVideoSpec('{"scenes":[{"duration":2,"elements":[{"type":"text","text":"a"},],},]}')?.scenes.length, 1); // trailing commas
});

test("code projects: files are parsed, local css/js are inlined, python and js can run", () => {
  const a = makeArtifact({ type: "code" }, `<file path="index.html">\n<link rel="stylesheet" href="style.css"><script src="app.js"></script>\n</file>\n<file path="style.css">\nbody{color:red}\n</file>\n<file path="app.js">\nconsole.log(1)\n</file>`);
  assert.equal(a.files.length, 3);
  const p = codePreview(a.files);
  assert.equal(p.how, "page"); assert.match(p.doc, /body\{color:red\}/); assert.match(p.doc, /console\.log\(1\)/);
  assert.equal(codePreview(makeArtifact({ type: "code", language: "python" }, "print(1)").files).how, "run");
  assert.equal(codePreview(makeArtifact({ type: "code", language: "js" }, "console.log(1)").files).how, "run");
  assert.equal(codePreview(makeArtifact({ type: "code", language: "go" }, "package main").files), null);
  assert.equal(cleanPath("../etc/passwd"), "");
  assert.equal(cleanPath("src//a.js"), "src/a.js");
});

test("download gives a standalone file", () => {
  assert.equal(downloadable(makeArtifact({ type: "html", title: "A B" }, "<p>x</p>")).name, "a-b.html");
  assert.equal(downloadable(makeArtifact({ type: "markdown", title: "Doc" }, "# x")).name, "doc.md");
});

test("the agent is told how to write artifacts, and never about the removed tools", () => {
  const prompt = readFileSync(new URL("../../lib/artifact-prompt.ts", import.meta.url), "utf8");
  assert.match(prompt, /artifact type="html" id="snake-game"/);
  for (const bad of ["Venus Pro", "Venus Apps", "Venus Deck", "Venus Code", "vapp.", "deck.create", "make_video"]) assert.ok(!prompt.includes(bad), bad);
  const tools = readFileSync(new URL("../../lib/tools/registry.ts", import.meta.url), "utf8");
  for (const bad of ["VAPP_TOOLS", "VENUS_TOOLS", "SITE_TOOLS"]) assert.ok(!tools.includes(bad), bad);
});

test("a plain ```html block that is a whole page becomes an artifact; small snippets stay code", () => {
  assert.deepEqual(plainFenceArtifact("html", "<!DOCTYPE html>\n<html lang=\"hi\">"), { type: "html" });
  assert.deepEqual(plainFenceArtifact("svg", "<svg viewBox='0 0 1 1'/>"), { type: "svg" });
  assert.deepEqual(plainFenceArtifact("tsx", "export default function App(){ return (<div/>) }"), { type: "react" });
  assert.equal(plainFenceArtifact("html", "<div>hi</div>"), null);
  assert.equal(plainFenceArtifact("js", "console.log(1)"), null);
});

test("video JSON written sloppily is still played: comments, curly quotes, plain fields, pixel positions, odd names", () => {
  const sloppy = `{ // my video\n title: 'Tips', aspect: "vertical", music: "Upbeat energetic",\n scenes: [ {title:"5 Study Tips", subtitle:"Boost your grades", seconds: 3, background:"#1e3a8a"},\n {duration:"4", elements:[{type:"heading",text:"Tip 1",x:640,y:200,fontSize:90,animation:"fade-in"},{type:"rectangle",x:"50%",y:"60%",width:300,height:80,fill:"#f59e0b"}]},\n {text:"Thanks for watching!"}, ] }`;
  const s = parseVideoSpec(sloppy);
  assert.equal(s.height, 1280); assert.equal(s.music, "upbeat"); assert.equal(s.scenes.length, 3);
  assert.equal(s.scenes[1].elements[0].type, "text"); assert.equal(s.scenes[1].elements[0].anim, "fade");
  for (const sc of s.scenes) for (const e of sc.elements) { assert.ok(e.x >= 0 && e.x <= 1 && e.y >= 0 && e.y <= 1); }
  assert.equal(parseVideoSpec(`{“scenes”:[{“duration”:2,“elements”:[{“type”:“text”,“text”:“Hi”}]}]}`).scenes.length, 1);
  assert.equal(parseVideoSpec("hello"), null);
  assert.deepEqual(plainFenceArtifact("json", '{"scenes":[{"duration":2}]}'), { type: "video" });
});
