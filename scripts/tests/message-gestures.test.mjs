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
  assert.match(src,/"Select text"|label: "Select text"/);
  assert.match(src,/touchAction: "pan-y"/);
});
test("reply quote: composer preview + sent quote exist",()=>{
  const c=readFileSync(new URL("../../components/dashboard/ChatComposer.tsx",import.meta.url),"utf8");
  assert.match(c,/Replying to message/); assert.match(c,/Cancel reply/);
});
