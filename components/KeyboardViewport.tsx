"use client";

// Keeps the app shell inside the part of the screen the keyboard does not
// cover, pauses animation in the background, and keeps the focused box
// visible — WITHOUT shaking the screen or killing the keyboard.
//
// 23 Dec 2026 (Prince's iPhone video: password keyboard vanished, screen
// shaking). Root causes fixed here:
// 1. The shell was shifted by visualViewport.offsetTop (--av-vvtop). When iOS
//    scrolled to reveal the focused password box, the shell jumped by the same
//    amount, the box moved under the keyboard, iOS blurred it and the keyboard
//    closed leaving only the Done bar. The shell top is now always 0; only
//    its height follows the visible area.
// 2. Every visualViewport resize (keyboard animation frames, rubber-band,
//    URL-bar creep) rewrote the shell height -> relayout -> new resize events:
//    a loop that read as shaking/jitter on iPhone, iPad and Android. Now a new
//    height is published only for a real change (keyboard open/close flip, or
//    >24px); small wobbles are ignored (shouldPublishViewportHeight).
// 3. A focused input below the keyboard stayed hidden. On focus we scroll it
//    into the centre of the visible area once, after the keyboard settles.
import { useEffect } from "react";
import { shouldPublishViewportHeight } from "@/lib/login-flow-core";

export default function KeyboardViewport() {
  useEffect(() => {
    const root = document.documentElement;
    const vv = window.visualViewport;
    let raf = 0;
    let lastH = -1;
    let lastKb: boolean | null = null;

    const apply = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        if (!vv) return;
        const h = Math.round(vv.height);
        const kb = window.innerHeight - vv.height > 120;
        if (shouldPublishViewportHeight(lastH, h, lastKb ?? kb, kb)) {
          // Keyboard closed: hand height back to 100dvh (stable across URL-bar
          // creep); keyboard open: pin to the visible height above it.
          if (kb) root.style.setProperty("--av-vvh", `${h}px`);
          else root.style.removeProperty("--av-vvh");
          lastH = h;
        }
        if (kb !== lastKb) { root.classList.toggle("av-keyboard-open", kb); lastKb = kb; }
      });
    };
    // Rotation: iOS reports intermediate sizes; settle once, then apply.
    let settle = 0;
    const onOrientation = () => {
      window.clearTimeout(settle);
      settle = window.setTimeout(() => { lastH = -1; lastKb = null; apply(); }, 150);
    };
    const onVisibility = () => root.classList.toggle("av-hidden", document.hidden);

    // Keep the focused box visible above the keyboard (login card especially).
    // One scroll, after the keyboard animation, only if it is actually covered.
    let focusTimer = 0;
    const onFocusIn = (e: FocusEvent) => {
      const el = e.target as HTMLElement | null;
      if (!el || !/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) return;
      window.clearTimeout(focusTimer);
      focusTimer = window.setTimeout(() => {
        if (document.activeElement !== el) return;
        const visibleH = vv ? vv.height : window.innerHeight;
        const r = el.getBoundingClientRect();
        if (r.bottom > visibleH - 12 || r.top < 8) {
          el.scrollIntoView({ block: "center", behavior: "smooth" });
        }
      }, 320);
    };
    const onFocusOut = () => window.clearTimeout(focusTimer);

    apply();
    onVisibility();
    vv?.addEventListener("resize", apply);
    window.addEventListener("orientationchange", onOrientation);
    document.addEventListener("visibilitychange", onVisibility);
    document.addEventListener("focusin", onFocusIn);
    document.addEventListener("focusout", onFocusOut);
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(settle);
      window.clearTimeout(focusTimer);
      vv?.removeEventListener("resize", apply);
      window.removeEventListener("orientationchange", onOrientation);
      document.removeEventListener("visibilitychange", onVisibility);
      document.removeEventListener("focusin", onFocusIn);
      document.removeEventListener("focusout", onFocusOut);
      root.style.removeProperty("--av-vvh");
      root.classList.remove("av-keyboard-open", "av-hidden");
    };
  }, []);
  return null;
}
