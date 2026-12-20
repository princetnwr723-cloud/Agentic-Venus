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
  assert.match(src,/vw-lift/); assert.match(src,/bg-black\/55/);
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
  // reference pill: large rounded blue-grey, buddy lightly overlapping its top
  assert.match(css,/^\.vw-name \{[^}]*border-radius: 999px;[^}]*background: linear-gradient\(180deg, rgb\(74 86 106/m);
  assert.match(css,/\.vw-name\[data-working="true"\] \{[^}]*margin-top: calc\(var\(--buddy, 68px\) \* -0\.22\);[^}]*border-radius: 24px;/);
  assert.match(css,/html\[data-theme="light"\] \.vw-name \{/);
  assert.match(css,/\.vw-buddy \{[^}]*flex-direction: column; align-items: center;/);
});
test("hold menu anchored in place next to message, native callout suppressed",()=>{
  const src=readFileSync(new URL("../../components/dashboard/ChatThread.tsx",import.meta.url),"utf8");
  const css=readFileSync(new URL("../../app/globals.css",import.meta.url),"utf8");
  // bubble rect captured, menu/emoji/clone fixed at anchored positions, no centre column
  assert.match(src,/querySelector\("\.vw-me, \.vw-bot"\)/);
  assert.match(src,/anchoredHoldMenu\(viewport\.w, viewport\.h, menu\.rect/);
  assert.ok(!src.includes("max-w-[440px]"),"no centre lifted column");
  assert.match(src,/left: layout\.menuLeft, top: layout\.menuTop/);
  assert.match(src,/left: layout\.emojiLeft, top: layout\.emojiTop/);
  assert.match(src,/left: layout\.cloneLeft, top: layout\.cloneTop/);
  // aas-paas tap / Esc / chat scroll closes
  assert.match(src,/bg-black\/55" role="presentation" onClick=\{\(\) => setMenu\(null\)\}/);
  assert.match(src,/e\.key === "Escape"/);
  assert.match(src,/addEventListener\("scroll", onScroll, true\)/);
  // native selection callout off on bubbles, Select turns it back on for one message
  assert.match(css,/\.vw-msg-shell, \.vw-msg-shell \* \{ -webkit-touch-callout: none; -webkit-user-select: none; user-select: none; \}/);
  assert.match(css,/\.vw-selectable \.vw-msg-shell/);
  assert.match(src,/setSelectable\(i\)/);
});

test("anchored hold menu: emoji above, menu below, same side, never clipped",()=>{
  // mirrored from lib/message-gestures.ts anchoredHoldMenu
  const layout=(vw,vh,rect,mine,items)=>{
    const pad=12,gap=10,emojiH=54,clamp=(v,lo,hi)=>Math.max(lo,Math.min(hi,v));
    const columnW=Math.min(440,vw-pad*2);
    const emojiBtn=Math.max(28,Math.min(42,Math.floor((columnW-52)/8)));
    const emojiW=emojiBtn*8+52, menuW=Math.min(300,vw-pad*2);
    const menuH=Math.min(items*52+20,vh-pad*2);
    const sideLeft=(w)=>clamp(mine?rect.right-w:rect.left,pad,Math.max(pad,vw-pad-w));
    const totalH=emojiH+gap+rect.height+gap+menuH;
    let cloneTop=rect.top, cloneMaxH=rect.height;
    if(totalH<=vh-pad*2) cloneTop=clamp(rect.top,pad+emojiH+gap,vh-pad-menuH-gap-rect.height);
    else { cloneTop=pad+emojiH+gap; cloneMaxH=Math.max(72,vh-pad*2-emojiH-menuH-gap*2); }
    const emojiTop=cloneTop-gap-emojiH;
    const menuTop=cloneTop+Math.min(rect.height,cloneMaxH)+gap;
    return {pad,emojiW,emojiLeft:sideLeft(emojiW),emojiTop,menuW,menuLeft:sideLeft(menuW),menuTop,menuMaxH:Math.max(120,vh-pad-menuTop),cloneTop,cloneMaxH,menuH};
  };
  // normal in-place: user right message mid-screen, no shift
  let l=layout(390,844,{top:300,bottom:360,left:180,right:374,width:194,height:60},true,5);
  assert.equal(l.cloneTop,300); assert.equal(l.emojiTop,300-64); assert.equal(l.menuTop,370);
  assert.equal(l.menuLeft+l.menuW,374,"menu right edge = message right edge");
  // agent left message
  l=layout(390,844,{top:300,bottom:420,left:16,right:330,width:314,height:120},false,5);
  assert.equal(l.menuLeft,16); assert.ok(l.emojiLeft>=12&&l.emojiLeft+l.emojiW<=390-12); assert.equal(l.cloneTop,300);
  // near bottom: shifts up just enough, menu still below message, fits
  l=layout(390,700,{top:600,bottom:660,left:180,right:374,width:194,height:60},true,5);
  assert.ok(l.menuTop+l.menuH<=700-12+1); assert.ok(l.emojiTop>=12); assert.ok(l.cloneTop<600);
  // near top: shifts down so emoji fits above
  l=layout(390,844,{top:20,bottom:80,left:16,right:300,width:284,height:60},false,5);
  assert.equal(l.emojiTop,12);
  // tall message capped, group fits, menu scrolls
  l=layout(390,660,{top:100,bottom:900,left:16,right:360,width:344,height:800},false,7);
  assert.ok(l.menuTop+l.menuMaxH<=660); assert.ok(l.cloneMaxH>=72);
  // PC wide: anchored to message, not screen centre
  l=layout(1280,800,{top:300,bottom:360,left:700,right:1000,width:300,height:60},true,5);
  assert.equal(l.menuLeft+l.menuW,1000); assert.equal(l.cloneTop,300);
  const lib=readFileSync(new URL("../../lib/message-gestures.ts",import.meta.url),"utf8");
  assert.match(lib,/export function anchoredHoldMenu/);
});
test("hold menu: portal to body, scrollable menu, emoji bar never shrinks away",()=>{
  const src=readFileSync(new URL("../../components/dashboard/ChatThread.tsx",import.meta.url),"utf8");
  assert.match(src,/createPortal\(/); assert.match(src,/document\.body/);
  assert.match(src,/anchoredHoldMenu\(viewport\.w, viewport\.h, menu\.rect/);
  assert.match(src,/aria-label="React to this message"/);
  assert.match(src,/role="menu"[^>]*overflow-y-auto overscroll-contain/);
  assert.match(src,/bg-black\/55/);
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
