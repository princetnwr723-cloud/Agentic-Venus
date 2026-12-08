"use client";

// Opens the Paddle checkout INSIDE our own page (an inline frame in the element with class FRAME_CLASS).
// Paddle.js is loaded from Paddle's CDN only when someone pays.

export const FRAME_CLASS = "paddle-frame";

export type PaddleCheckout = {
  token: string;
  env: "sandbox" | "production";
  transactionId: string;
};

declare global {
  interface Window { Paddle?: any }
}

let loading: Promise<any> | null = null;
let ready = "";
let listener: ((name: string) => void) | undefined;

function load(): Promise<any> {
  if (window.Paddle) return Promise.resolve(window.Paddle);
  if (!loading) {
    loading = new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = "https://cdn.paddle.com/paddle/v2/paddle.js";
      s.async = true;
      s.onload = () => resolve(window.Paddle);
      s.onerror = () => { loading = null; reject(new Error("Could not load the Paddle checkout. Check your connection or ad blocker and try again.")); };
      document.head.appendChild(s);
    });
  }
  return loading;
}

const settings = {
  displayMode: "inline",
  frameTarget: FRAME_CLASS,
  frameInitialHeight: 520,
  frameStyle: "width: 100%; min-width: 312px; background-color: transparent; border: none;",
  theme: "dark",
  allowQuantity: false,
};

/** Shows the checkout for a transaction the server created. onEvent gets Paddle's event names, like "checkout.completed". */
export async function openPaddle(c: PaddleCheckout, onEvent?: (name: string) => void): Promise<void> {
  const P = await load();
  listener = onEvent;
  const key = `${c.env}:${c.token}`;
  if (ready !== key) {
    if (c.env === "sandbox") P.Environment.set("sandbox");
    P.Initialize({ token: c.token, checkout: { settings }, eventCallback: (e: any) => listener?.(String(e?.name ?? "")) });
    ready = key;
  }
  try { P.Checkout.close(); } catch { /* nothing was open */ }
  P.Checkout.open({ transactionId: c.transactionId, settings });
}
