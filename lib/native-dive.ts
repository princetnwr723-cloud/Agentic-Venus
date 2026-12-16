"use client";
// Venus Dive on Android: the phone reads its own screen as text and taps, types and scrolls for you (voice or text).
// Only inside the Android app (Capacitor). On the website and on iPhone every function here quietly does nothing.
import { Capacitor, registerPlugin } from "@capacitor/core";

export type DiveState = "idle" | "listening" | "working" | "confirm" | "ask" | "done" | "error";
export type DiveStatus = {
  platform: "android" | "ios" | "web";
  /** the user switched Venus Dive on in Accessibility settings */
  serviceEnabled: boolean;
  /** Android is really running it right now */
  serviceConnected: boolean;
  mic: boolean;
  loggedIn: boolean;
  running: boolean;
  state: DiveState;
  text: string;
  /** Android 13+ may grey out the switch for apps installed outside the Play Store ("Allow restricted settings") */
  restrictedLikely: boolean;
  /** this app build has no Venus Dive inside (an old APK): install the newest one */
  unavailable?: boolean;
};

type Handle = { remove: () => Promise<void> };
type Api = {
  status(): Promise<Omit<DiveStatus, "platform">>;
  openAccessibilitySettings(): Promise<void>;
  requestMic(): Promise<{ granted: boolean }>;
  configure(o: { lang: string; speak: boolean }): Promise<void>;
  start(o: { goal: string }): Promise<void>;
  listen(): Promise<void>;
  stop(): Promise<void>;
  addListener(ev: "dive", cb: (e: { state: DiveState; text: string }) => void): Promise<Handle>;
};

let api: Api | null = null;
const plugin = () => (api ??= registerPlugin<Api>("VenusDive"));
const isAndroid = () => { try { return Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android"; } catch { return false; } };

const NONE: DiveStatus = { platform: "web", serviceEnabled: false, serviceConnected: false, mic: false, loggedIn: false, running: false, state: "idle", text: "", restrictedLikely: false };

export async function diveStatus(): Promise<DiveStatus> {
  if (!isAndroid()) {
    const ios = (() => { try { return Capacitor.getPlatform() === "ios"; } catch { return false; } })();
    return { ...NONE, platform: ios ? "ios" : "web" };
  }
  try { return { platform: "android", ...(await plugin().status()) }; }
  catch { return { ...NONE, platform: "android", unavailable: true }; }
}

export const diveOpenAccessibility = () => (isAndroid() ? plugin().openAccessibilitySettings() : Promise.resolve());
export const diveAskMic = async () => (isAndroid() ? (await plugin().requestMic()).granted : false);
export const diveConfigure = (lang: string, speak: boolean) => (isAndroid() ? plugin().configure({ lang, speak }) : Promise.resolve());
export const diveStart = (goal: string) => plugin().start({ goal });
export const diveListen = () => plugin().listen();
export const diveStop = () => (isAndroid() ? plugin().stop().catch(() => undefined) : Promise.resolve());

/** Live updates while Venus works (what it is doing, questions, results). Returns a function that stops listening. */
export function onDive(cb: (e: { state: DiveState; text: string }) => void): () => void {
  if (!isAndroid()) return () => {};
  let handle: Handle | null = null, gone = false;
  plugin().addListener("dive", cb).then((h) => { if (gone) void h.remove(); else handle = h; }).catch(() => undefined);
  return () => { gone = true; if (handle) void handle.remove(); };
}

/** The things still to switch on, in order. Empty = ready. */
export function diveTodo(s: DiveStatus): Array<"login" | "accessibility" | "mic"> {
  if (s.platform !== "android" || s.unavailable) return [];
  const t: Array<"login" | "accessibility" | "mic"> = [];
  if (!s.loggedIn) t.push("login");
  if (!s.serviceEnabled) t.push("accessibility");
  if (!s.mic) t.push("mic");
  return t;
}
