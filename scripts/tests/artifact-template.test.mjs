// The fixed Vite + React + TS + Tailwind template: the agent writes src/ only, the platform completes the project.
import test from "node:test";
import assert from "node:assert/strict";
import { completeViteProject, isViteStyle, importedPackages } from "../../lib/artifact-template.ts";
import { makeArtifact, previewMode, buildSrcDoc } from "../../lib/artifacts.ts";

const APP = `import { useState } from "react";\nimport { Heart } from "lucide-react";\nimport { cn } from "@/lib/utils";\nexport default function App(){ const [n,setN]=useState(0); return <div className={cn("p-6")}><Heart/>{n}</div>; }`;

test("only src/App.tsx -> a complete runnable Vite project", () => {
  const out = completeViteProject([{ path: "src/App.tsx", content: APP }], "Car Shop");
  const names = out.map((f) => f.path);
  for (const n of ["package.json", "index.html", "src/main.tsx", "src/index.css", "tailwind.config.js", "postcss.config.js", "vite.config.ts", "tsconfig.json", "src/lib/utils.ts"]) assert.ok(names.includes(n), n);
  const pkg = JSON.parse(out.find((f) => f.path === "package.json").content);
  assert.equal(pkg.dependencies["lucide-react"], "0.462.0");
  assert.equal(pkg.dependencies.react, "18.3.1");
  assert.ok(pkg.dependencies.clsx && pkg.dependencies["tailwind-merge"]);
  assert.ok(pkg.devDependencies.vite);
});

test("never overwrites what the agent wrote, and leaves Next.js alone", () => {
  const mine = [{ path: "src/App.tsx", content: APP }, { path: "index.html", content: "<div id=root></div><script type=module src=/src/main.tsx></script>" }, { path: "src/main.tsx", content: "// mine" }];
  const out = completeViteProject(mine);
  assert.equal(out.find((f) => f.path === "index.html").content, mine[1].content);
  assert.equal(out.find((f) => f.path === "src/main.tsx").content, "// mine");
  const next = [{ path: "app/page.tsx", content: "export default function P(){return null}" }, { path: "package.json", content: '{"dependencies":{"next":"14"}}' }];
  assert.equal(isViteStyle(next), false);
  assert.equal(completeViteProject(next), next);
});

test("a Vite project from the agent previews in the browser (no cloud computer) with Tailwind on", () => {
  const a = makeArtifact({ type: "code", id: "p", title: "Car Shop" }, `<file path="src/App.tsx">\n${APP}\n</file>`);
  assert.ok(a.files.length >= 8);
  assert.equal(previewMode(a), "frame");
  const doc = buildSrcDoc(a);
  assert.ok(doc && /tailwindcss/.test(doc));
});

test("imports are read", () => {
  assert.deepEqual(importedPackages([{ path: "src/a.tsx", content: `import a from "react-router-dom";import "@scope/pkg/x";import b from "./b";` }]), ["@scope/pkg", "react-router-dom"]);
});

test("single-file react: duplicate hook imports no longer clash, and router / icon imports go through the bundler", async () => {
  const { reactNeedsBundler } = await import("../../lib/artifacts.ts");
  const dup = `import React, {useState,useEffect} from "react";\nimport {useState, useMemo} from "react";\nexport default function App(){return <div/>}`;
  const doc = buildSrcDoc({ kind: "react", content: dup });
  assert.ok(/var \{useState, useMemo\} = React/.test(doc.replace(/&amp;/g, "&")) && !/const \{useState, useMemo\}/.test(doc));
  assert.equal(reactNeedsBundler(dup), false);
  const rich = `import { HashRouter } from "react-router-dom";\nimport { Heart } from "lucide-react";\nexport default function App(){return <HashRouter><Heart/></HashRouter>}`;
  assert.equal(reactNeedsBundler(rich), true);
  const d2 = buildSrcDoc({ kind: "react", content: rich });
  assert.ok(/lucide-react/.test(d2) && !/is not available in the sandbox/.test(d2) && /tailwindcss/.test(d2));
});
