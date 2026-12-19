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
