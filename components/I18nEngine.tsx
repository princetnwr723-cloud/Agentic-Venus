"use client";
// Mounted once in app/layout.tsx. When the saved language is not English it (1) sets <html lang dir>, (2) loads the page-translation
// script that turns the whole screen into that language, (3) keeps React from crashing when that script rewrites text on the page.
import { useEffect } from "react";
import { langByCode, savedLang } from "@/lib/i18n";

declare global {
  interface Window {
    google?: { translate?: { TranslateElement: new (o: Record<string, unknown>, id: string) => unknown } };
    avTranslateInit?: () => void;
  }
}

/** The translator wraps text in <font> tags. Without this React throws "removeChild / insertBefore" errors on the next update. */
function patchDomForTranslation() {
  const w = window as unknown as { __avDomPatched?: boolean };
  if (w.__avDomPatched) return;
  w.__avDomPatched = true;
  const rc = Node.prototype.removeChild;
  Node.prototype.removeChild = function <T extends Node>(this: Node, child: T): T {
    if (child.parentNode !== this) return child;
    return rc.call(this, child) as T;
  };
  const ib = Node.prototype.insertBefore;
  Node.prototype.insertBefore = function <T extends Node>(this: Node, n: T, ref: Node | null): T {
    if (ref && ref.parentNode !== this) return n;
    return ib.call(this, n, ref) as T;
  };
}

export default function I18nEngine() {
  useEffect(() => {
    const code = savedLang();
    const lang = langByCode(code);
    document.documentElement.lang = code;
    document.documentElement.dir = lang.rtl ? "rtl" : "ltr";
    if (code === "en") return;

    patchDomForTranslation();
    window.avTranslateInit = () => {
      const T = window.google?.translate?.TranslateElement;
      if (T) new T({ pageLanguage: "en", autoDisplay: false }, "av-translate-host");
    };
    if (document.getElementById("av-translate-script")) return;
    const s = document.createElement("script");
    s.id = "av-translate-script";
    s.src = "https://translate.google.com/translate_a/element.js?cb=avTranslateInit";
    s.async = true;
    document.body.appendChild(s);
  }, []);

  // the host element the translator needs; hidden by the rules in globals.css
  return <div id="av-translate-host" translate="no" aria-hidden="true" />;
}
