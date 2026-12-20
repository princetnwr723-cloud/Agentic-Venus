"use client";

// Keeps the app shell inside the part of the screen the keyboard does not
// cover. Android Chrome and the Android WebView do not shrink the layout
// viewport for the keyboard by default, so a bottom message box ends up
// hidden behind it. We publish the visual viewport size as CSS variables
// (--av-vvh / --av-vvtop) and the dashboard shell sizes itself to them:
// keyboard opens -> shell shrinks -> composer sits just above the keyboard.
import { useEffect } from "react";

export default function KeyboardViewport() {
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const root = document.documentElement;
    let raf = 0;
    const apply = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        root.style.setProperty("--av-vvh", `${Math.round(vv.height)}px`);
        root.style.setProperty("--av-vvtop", `${Math.round(vv.offsetTop)}px`);
        const keyboard = window.innerHeight - vv.height - vv.offsetTop;
        root.classList.toggle("av-keyboard-open", keyboard > 120);
      });
    };
    apply();
    vv.addEventListener("resize", apply);
    vv.addEventListener("scroll", apply);
    window.addEventListener("orientationchange", apply);
    return () => {
      cancelAnimationFrame(raf);
      vv.removeEventListener("resize", apply);
      vv.removeEventListener("scroll", apply);
      window.removeEventListener("orientationchange", apply);
      root.style.removeProperty("--av-vvh");
      root.style.removeProperty("--av-vvtop");
      root.classList.remove("av-keyboard-open");
    };
  }, []);
  return null;
}
