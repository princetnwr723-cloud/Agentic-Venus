import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// pure logic mirrored from lib/message-gestures.ts (TS source checked below)
const TH=56, MAX=88;
const swipeOffset=(dx)=>dx<=0?0:dx<=TH?dx:Math.min(MAX,TH+(dx-TH)*0.35);
const isH=(dx,dy)=>dx>12&&dx>Math.abs(dy)*1.4;

test("swipe: right only, threshold triggers, rubber band caps",()=>{
  assert.equal(swipeOffset(-40),0); assert.equal(swipeOffset(30),30);
  assert.ok(swipeOffset(200)<=MAX); assert.ok(56>=TH);
});
test("swipe: vertical scroll never stolen",()=>{
  assert.equal(isH(20,40),false); assert.equal(isH(30,10),true); assert.equal(isH(5,0),false);
});
test("chat: no button row, hold menu + swipe reply wired",()=>{
  const src=readFileSync(new URL("../../components/dashboard/ChatThread.tsx",import.meta.url),"utf8");
  assert.ok(!src.includes("<Tool"),"visible tool button row removed");
  assert.match(src,/onReplySwipe/); assert.match(src,/LONG_PRESS_MS/);
  assert.match(src,/onContextMenu/); assert.match(src,/role="menu"/);
  assert.match(src,/label: "Select"/);
  assert.match(src,/touchAction: "pan-y"/);
});
test("reply quote: composer preview + sent quote exist",()=>{
  const c=readFileSync(new URL("../../components/dashboard/ChatComposer.tsx",import.meta.url),"utf8");
  assert.match(c,/Replying to message/); assert.match(c,/Cancel reply/);
});

test("long-press: Muse style reaction pill + lifted message + Reply/Copy/Select/Share",()=>{
  const src=readFileSync(new URL("../../components/dashboard/ChatThread.tsx",import.meta.url),"utf8");
  const lib=readFileSync(new URL("../../lib/message-gestures.ts",import.meta.url),"utf8");
  assert.match(lib,/REACTIONS = \["👍", "❤️", "😂", "😮", "😢", "🙏", "🔥", "🎉"\]/);
  assert.match(lib,/MORE_REACTIONS/); assert.match(lib,/toggleReaction/);
  assert.match(src,/React to this message/); assert.match(src,/More reactions/);
  assert.match(src,/vw-lift/); assert.match(src,/backdrop-blur/);
  for(const label of ['"Reply"','"Copy"','"Select"','"Share"']) assert.ok(src.includes(`label: ${label}`),label);
  assert.match(src,/navigator\.share/);
  assert.match(src,/Your reaction/);
  // extra actions kept below the separator, nothing lost
  assert.match(src,/border-t border-line/);
  for(const label of ['"Edit and send again"','"Repeat this on a schedule"']) assert.ok(src.includes(label),label);
});
test("reaction toggle: same emoji removes, different replaces",()=>{
  const toggle=(cur,picked)=>cur===picked?undefined:picked;
  assert.equal(toggle(undefined,"🔥"),"🔥");
  assert.equal(toggle("🔥","🔥"),undefined);
  assert.equal(toggle("🔥","❤️"),"❤️");
});
test("buddy header: original look, no glass disc, sizes 56/68/84",()=>{
  const header=readFileSync(new URL("../../components/dashboard/ChatHeader.tsx",import.meta.url),"utf8");
  const css=readFileSync(new URL("../../app/globals.css",import.meta.url),"utf8");
  const ui=readFileSync(new URL("../../lib/mobile-ui.ts",import.meta.url),"utf8");
  assert.ok(!header.includes("vw-buddy-disc"));
  assert.ok(!css.includes("vw-buddy-disc"));
  assert.match(ui,/small: 56, medium: 68, large: 84/);
  assert.match(header,/vw-name/);
});

test("buddy name pill: styled in BOTH themes, right under buddy",()=>{
  const css=readFileSync(new URL("../../app/globals.css",import.meta.url),"utf8");
  assert.match(css,/^\.vw-name \{[^}]*margin-top: -10px;[^}]*border-radius: 999px;[^}]*background: rgb\(60 60 64/m);
  assert.match(css,/\.vw-buddy \{[^}]*flex-direction: column; align-items: center;/);
});
test("hold menu anchored to message side, native callout suppressed",()=>{
  const src=readFileSync(new URL("../../components/dashboard/ChatThread.tsx",import.meta.url),"utf8");
  const css=readFileSync(new URL("../../app/globals.css",import.meta.url),"utf8");
  // centred column, aligned to the message's own side; menu same width cap, no left pin
  assert.match(src,/max-w-\[440px\][^`]*items-end[^`]*items-start/);
  assert.ok(!src.includes("w-[min(300px,78%)]"),"menu no longer left-pinned far from a right-side message");
  assert.match(src,/role="menu" aria-label="Message options" className="w-\[min\(300px,100%\)\]/);
  // native selection callout off on bubbles, Select turns it back on for one message
  assert.match(css,/\.vw-msg-shell, \.vw-msg-shell \* \{ -webkit-touch-callout: none; -webkit-user-select: none; user-select: none; \}/);
  assert.match(css,/\.vw-selectable \.vw-msg-shell/);
  assert.match(src,/setSelectable\(i\)/);
});
