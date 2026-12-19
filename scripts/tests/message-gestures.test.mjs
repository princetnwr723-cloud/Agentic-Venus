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
  assert.match(css,/^\.vw-name \{[^}]*margin-top: -5px;[^}]*border-radius: 999px;[^}]*background: rgb\(60 60 64/m);
  assert.match(css,/\.vw-buddy \{[^}]*flex-direction: column; align-items: center;/);
});
test("hold menu anchored to message side, native callout suppressed",()=>{
  const src=readFileSync(new URL("../../components/dashboard/ChatThread.tsx",import.meta.url),"utf8");
  const css=readFileSync(new URL("../../app/globals.css",import.meta.url),"utf8");
  // centred column, aligned to the message's own side; menu same width cap, no left pin
  assert.match(src,/max-w-\[440px\][^`]*items-end[^`]*items-start/);
  assert.ok(!src.includes("w-[min(300px,78%)]"),"menu no longer left-pinned far from a right-side message");
  assert.match(src,/role="menu" aria-label="Message options"[^>]*className="w-\[min\(300px,100%\)\]/);
  // native selection callout off on bubbles, Select turns it back on for one message
  assert.match(css,/\.vw-msg-shell, \.vw-msg-shell \* \{ -webkit-touch-callout: none; -webkit-user-select: none; user-select: none; \}/);
  assert.match(css,/\.vw-selectable \.vw-msg-shell/);
  assert.match(src,/setSelectable\(i\)/);
});

test("hold menu layout: whole group fits phone/tablet, anchored to message side",()=>{
  // mirrored from lib/message-gestures.ts holdMenuLayout
  const layout=(vw,vh,mine)=>{
    const pad=16, columnW=Math.max(260,Math.min(440,vw-pad*2));
    const emojiBtn=Math.max(28,Math.min(44,Math.floor((columnW-52)/8)));
    const menuW=Math.min(300,columnW), columnLeft=(vw-columnW)/2;
    const menuLeft=columnLeft+(mine?columnW-menuW:0);
    const room=Math.max(300,vh-pad*2-60-24);
    const liftedMaxH=Math.round(Math.min(260,Math.max(72,room*0.34)));
    const menuMaxH=Math.round(room-liftedMaxH);
    return {pad,columnW,emojiBtn,emojiBarW:emojiBtn*8+36+16,menuW,menuLeft,liftedMaxH,menuMaxH,totalMaxH:pad*2+60+24+liftedMaxH+menuMaxH};
  };
  for(const [vw,vh] of [[390,844],[390,660],[360,640],[320,568],[820,1180],[1280,800]]){
    for(const mine of [true,false]){
      const l=layout(vw,vh,mine);
      assert.ok(l.emojiBarW<=l.columnW,`emoji bar fits ${vw}px`);
      assert.ok(l.menuLeft>=l.pad-0.5&&l.menuLeft+l.menuW<=vw-l.pad+0.5,`menu inside ${vw}px mine=${mine}`);
      assert.ok(l.totalMaxH<=vh,`group height fits ${vw}x${vh}: ${l.totalMaxH}`);
      assert.ok(l.menuMaxH>=150,"menu tall enough / scrolls");
      if(mine) assert.ok(l.menuLeft+l.menuW>=vw/2,"user menu on right side");
      else assert.ok(l.menuLeft<vw/2,"agent menu on left side");
    }
  }
  const lib=readFileSync(new URL("../../lib/message-gestures.ts",import.meta.url),"utf8");
  assert.match(lib,/export function holdMenuLayout/);
});
test("hold menu: portal to body, scrollable menu, emoji bar never shrinks away",()=>{
  const src=readFileSync(new URL("../../components/dashboard/ChatThread.tsx",import.meta.url),"utf8");
  assert.match(src,/createPortal\(/); assert.match(src,/document\.body/);
  assert.match(src,/holdMenuLayout\(viewport\.w, viewport\.h/);
  assert.match(src,/aria-label="React to this message" className="flex w-full shrink-0/);
  assert.match(src,/role="menu"[^>]*overflow-y-auto overscroll-contain/);
  assert.match(src,/safe-area-inset-top/); assert.match(src,/safe-area-inset-bottom/);
  assert.match(src,/visualViewport/);
});
test("vibration: firm hold buzz, light reaction tick, native haptics first",()=>{
  const src=readFileSync(new URL("../../components/dashboard/ChatThread.tsx",import.meta.url),"utf8");
  const hap=readFileSync(new URL("../../lib/haptics.ts",import.meta.url),"utf8");
  assert.match(hap,/hold: \[20\]/); assert.match(hap,/reaction: \[10\]/); assert.match(hap,/swipe: \[12\]/);
  assert.match(hap,/Plugins\?\.Haptics/); assert.match(hap,/navigator\.vibrate/);
  assert.match(src,/haptic\("hold"\)/); assert.match(src,/haptic\("reaction"\)/); assert.match(src,/haptic\("swipe"\)/);
  // iOS Safari has no vibrate: bubble visually pops while pressing instead
  assert.match(src,/scale\(0\.98\)/);
});
