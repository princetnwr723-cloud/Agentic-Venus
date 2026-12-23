"use client";

// Keeps the app shell inside the part of the screen the keyboard does not
// cover, and pauses all animation while the app is in the background.
// visualViewport fires resize+scroll in bursts (keyboard animation,
// rotation, rubber-band). Writing CSS vars on every event forced a full
// shell relayout per event — on iPad that read as hang/jump. Now: rAF
// coalescing + only write when the value actually changed by >1px.
import { useEffect } from "react";

export default function KeyboardViewport() {
  useEffect(() => {
    const root = document.documentElement;
    const vv = window.visualViewport;
    let raf = 0;
    let lastH = -1;
    let lastTop = -1;
    let lastKb: boolean | null = null;

    const apply = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        if (!vv) return;
        const h = Math.round(vv.height);
        const top = Math.round(vv.offsetTop);
        if (Math.abs(h - lastH) > 1) { root.style.setProperty("--av-vvh", `${h}px`); lastH = h; }
        if (Math.abs(top - lastTop) > 1) { root.style.setProperty("--av-vvtop", `${top}px`); lastTop = top; }
        const kb = window.innerHeight - vv.height - vv.offsetTop > 120;
        if (kb !== lastKb) { root.classList.toggle("av-keyboard-open", kb); lastKb = kb; }
      });
    };
    // Rotation: iOS reports intermediate sizes; settle once, then apply.
    let settle = 0;
    const onOrientation = () => {
      window.clearTimeout(settle);
      settle = window.setTimeout(() => { lastH = -1; lastTop = -1; apply(); }, 120);
    };
    const onVisibility = () => root.classList.toggle("av-hidden", document.hidden);

    apply();
    onVisibility();
    vv?.addEventListener("resize", apply);
    vv?.addEventListener("scroll", apply);
    window.addEventListener("orientationchange", onOrientation);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(settle);
      vv?.removeEventListener("resize", apply);
      vv?.removeEventListener("scroll", apply);
      window.removeEventListener("orientationchange", onOrientation);
      document.removeEventListener("visibilitychange", onVisibility);
      root.style.removeProperty("--av-vvh");
      root.style.removeProperty("--av-vvtop");
      root.classList.remove("av-keyboard-open", "av-hidden");
    };
  }, []);
  return null;
}
