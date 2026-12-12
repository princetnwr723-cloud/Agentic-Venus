"use client";
// A small message at the bottom of the screen ("Archived Appu. Undo"). Not for plan limits: those use billing-client's announce().
export type ToastAction = { label: string; run: () => void };
export type ToastDetail = { message: string; action?: ToastAction; ms?: number };
export const toast = (message: string, opts: { action?: ToastAction; ms?: number } = {}) => {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<ToastDetail>("venus:toast", { detail: { message, ...opts } }));
};
