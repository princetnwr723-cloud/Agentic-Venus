"use client";

/** Opens the Gumroad checkout in its overlay (falls back to a new tab when the script cannot load). */
export function openGumroad(url: string) {
  document.querySelectorAll("a[data-agv]").forEach((e) => e.remove());
  document.querySelectorAll("script[data-agv]").forEach((e) => e.remove());
  const a = document.createElement("a");
  a.href = url;
  a.className = "gumroad-button";
  a.setAttribute("data-agv", "1");
  a.style.display = "none";
  a.textContent = "Pay";
  document.body.appendChild(a);
  const s = document.createElement("script");
  s.src = "https://gumroad.com/js/gumroad.js";
  s.async = true;
  s.setAttribute("data-agv", "1");
  s.onload = () => setTimeout(() => a.click(), 300);
  s.onerror = () => window.open(url, "_blank", "noopener");
  document.body.appendChild(s);
}
