import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const read=(p)=>readFileSync(new URL("../../"+p,import.meta.url),"utf8");

test("sidebar: Chats pill is phone-only, never overlaps the brand on tablet/PC",()=>{
  const s=read("components/dashboard/Sidebar.tsx");
  assert.match(s,/Chats[\s\S]{0,0}/); // label exists
  assert.match(s,/z-30 flex items-center gap-2 rounded-full px-4 py-2\.5 text-sm text-ink md:hidden/);
  assert.match(s,/md:w-\[264px\] lg:w-\[300px\]/);
  assert.match(s,/className="vs-user" title=\{label\}/);
  const css=read("components/dashboard/workspace.css");
  assert.match(css,/\.vs-user \{[^}]*text-overflow: ellipsis/);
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
  assert.ok(!css.includes("vw-buddy-disc"),"buddy is original, no glass disc");
  assert.match(css,/\.vw-scroll \{ padding-top: calc\(var\(--sat\) \+ 142px\)/);
  const h=read("components/dashboard/ChatHeader.tsx");
  assert.ok(!h.includes("vw-buddy-disc"));
  assert.match(h,/vw-name/);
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
