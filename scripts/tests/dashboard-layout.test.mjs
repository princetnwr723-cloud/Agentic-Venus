import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const read=(p)=>readFileSync(new URL("../../"+p,import.meta.url),"utf8");

test("sidebar: icon rail + coworkers list, no brand overlap",()=>{
  const s=read("components/dashboard/Sidebar.tsx");
  assert.match(s,/vs-rail/); assert.match(s,/Connect apps/);
  const css=read("components/dashboard/workspace.css");
  assert.match(css,/\.vs-shell \{[^}]*width: 332px/);
  assert.match(css,/@media \(min-width: 1024px\) \{ \.vs-shell \{ width: 356px/);
});

test("sidebar: loading shows skeletons, not 'No coworkers yet'",()=>{
  const s=read("components/dashboard/Sidebar.tsx");
  assert.match(s,/loading && chats\.length === 0/);
  assert.match(s,/!loading && chats\.length === 0 && <p className="vs-empty">No coworkers yet/);
  const page=read("app/dashboard/page.tsx");
  assert.match(page,/<Sidebar loading=\{!chatsLoaded\}/);
});

test("chat header: backdrop covers buddy + name pill, scroll padding clears it",()=>{
  const css=read("app/globals.css");
  assert.match(css,/\.vw-top::before \{[^}]*height: calc\(var\(--sat\) \+ 156px\)/);
  assert.ok(!css.includes("vw-buddy-disc"),"buddy is original, no disc");
  assert.match(css,/\.vw-scroll \{ padding-top: calc\(var\(--sat\) \+ 142px\)/);
  const h=read("components/dashboard/ChatHeader.tsx");
  assert.ok(!h.includes("vw-buddy-disc"));
  assert.match(h,/vw-island/);
});

test("messages: user right, agent left, no stray offset, dots mouse-only",()=>{
  const t=read("components/dashboard/ChatThread.tsx");
  assert.match(t,/group\/msg relative w-full/);
  assert.match(t,/ml-auto flex w-fit max-w-\[88%\][^"]*sm:max-w-\[76%\]/);
  assert.match(t,/w-fit min-w-0 max-w-\[94%\][^`]*sm:max-w-\[88%\]/);
  assert.ok(!t.includes("ml-11"),"no floating offset badge/chip");
  assert.match(t,/vw-msg-dots/);
  assert.ok(!/group-hover\/msg:opacity-100 md:flex/.test(t),"dots not shown by width alone (tablet touch)");
  const css=read("app/globals.css");
  assert.match(css,/\.vw-msg-dots \{ display: none; \}/);
  assert.match(css,/@media \(hover: hover\) and \(pointer: fine\) \{ \.vw-msg-dots \{ display: flex; \} \}/);
  // hold menu still there for touch
  assert.match(t,/LONG_PRESS_MS/); assert.match(t,/role="menu"/);
});

test("loading chats: skeleton, slow hint, error with retry (never stuck silent)",()=>{
  const page=read("app/dashboard/page.tsx");
  assert.match(page,/aria-label="Loading your chats"/);
  assert.match(page,/animate-pulse rounded-\[22px\] bg-panel2/);
  assert.match(page,/loadSlow/); assert.match(page,/taking longer than usual/);
  assert.match(page,/loadError && chats\.length === 0/);
  assert.match(page,/setReloadTick\(\(n\) => n \+ 1\)/);
  assert.match(page,/\[user, reloadTick\]/);
});

test("touch rows: workspace rename/move icons never sit on the row",()=>{
  const css=read("components/dashboard/workspace.css");
  assert.match(css,/@media \(hover: none\), \(pointer: coarse\) \{ \.vs-acts \{ opacity: 0/);
});
