"use client";

import { useEffect, useRef } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import { collection, onSnapshot } from "firebase/firestore";
import { auth, db } from "@/lib/firebase";
import { disableThisDevice, enablePush, hideSplash, initNativeBack, initNativeLinks, isNativeApp, startRunnerLoop } from "@/lib/native";
import { isStandalonePwa, nativeBounce, pwaBounce } from "@/lib/app-home";
import { decideBack, runBackHandlers } from "@/lib/back-stack";
import { clearScheduler, resyncScheduler, setupScheduler } from "@/lib/native-scheduler";
import {
  clearAppBadge, enableWebPush, listenForSubscriptionChanges, registerServiceWorker,
} from "@/lib/web-notifications";
import NotificationPrompt from "@/components/pwa/NotificationPrompt";

const OPEN = ["/app-login", "/native-login", "/terms", "/privacy"];

/** Mounted once in the layout. On the website it only wakes due routines while the site is open; inside the Android app it wires login, push, the runner and the phone's own scheduler. */
export default function NativeBridge() {
  const { user, loading } = useAuth();
  const path = usePathname() || "/";
  const router = useRouter();

  // login link coming back from Chrome
  useEffect(() => {
    if (!isNativeApp()) return;
    let off = () => {};
    let dead = false;
    void initNativeLinks().then((f) => { if (dead) f(); else off = f; });
    return () => { dead = true; off(); };
  }, []);

  // Splash held until auth settles and the first screen (chat or login
  // card) has painted, then faded once. Hard cap so a slow network can
  // never leave the buddy covering the app.
  useEffect(() => {
    if (!isNativeApp()) return;
    const cap = window.setTimeout(() => void hideSplash(), 4000);
    if (!loading) {
      const raf = requestAnimationFrame(() => requestAnimationFrame(() => void hideSplash()));
      return () => { window.clearTimeout(cap); cancelAnimationFrame(raf); };
    }
    return () => window.clearTimeout(cap);
  }, [loading]);

  // Notification tap (app open or cold start): route inside the app,
  // never a full reload. Cold start leaves the link in sessionStorage.
  useEffect(() => {
    if (!isNativeApp() || loading || !user) return;
    const go = (url: string) => {
      if (url.startsWith("/") && !url.startsWith("//")) router.push(url);
    };
    try {
      const pending = sessionStorage.getItem("av:push-url");
      if (pending) { sessionStorage.removeItem("av:push-url"); go(pending); }
    } catch { /* private mode */ }
    const on = (e: Event) => {
      const url = (e as CustomEvent<string>).detail;
      try { sessionStorage.removeItem("av:push-url"); } catch { /* ignore */ }
      if (typeof url === "string") go(url);
    };
    window.addEventListener("venus:push-url", on);
    return () => window.removeEventListener("venus:push-url", on);
  }, [loading, user, router]);

  // The app never shows the website: no landing page, ever. Signed in it
  // lives on the chat (/m); signed out, on its own login page.
  useEffect(() => {
    if (!isNativeApp() || loading) return;
    const bounce = nativeBounce(path, !!user);
    if (bounce && bounce !== path) { router.replace(bounce); return; }
    const open = OPEN.some((p) => path.startsWith(p));
    if (!user && !open) router.replace("/app-login");
  }, [user, loading, path, router]);

  // The installed PWA is an app too: website-only pages (landing, pricing…)
  // bounce to the chat or the plain login screen, never the landing page.
  useEffect(() => {
    if (isNativeApp() || loading || !isStandalonePwa()) return;
    const bounce = pwaBounce(path, !!user);
    if (bounce && bounce !== path) router.replace(bounce);
  }, [user, loading, path, router]);

  // App-style back button: close the open sheet/drawer first, then the
  // previous in-app screen, and at the chat home leave (minimize) the app.
  // It never walks website history back to the landing page.
  const historyRef = useRef<string[]>([]);
  const stateRef = useRef({ user: !!user, path });
  stateRef.current = { user: !!user, path };
  useEffect(() => {
    if (!isNativeApp()) return;
    const h = historyRef.current;
    if (h[h.length - 1] !== path) h.push(path);
    if (h.length > 50) h.splice(0, h.length - 50);
  }, [path]);
  useEffect(() => {
    if (!isNativeApp()) return;
    let off = () => {};
    let dead = false;
    void initNativeBack(() => {
      const decision = decideBack({
        overlayOpen: false, // runBackHandlers below is the real check
        history: historyRef.current,
        signedIn: stateRef.current.user,
      });
      if (runBackHandlers()) return;
      if (decision.kind === "go") {
        // drop the current screen so the next back goes one step further
        historyRef.current = historyRef.current.slice(0, -1);
        router.replace(decision.path);
        return;
      }
      return "leave";
    }).then((f) => { if (dead) f(); else off = f; });
    return () => { dead = true; off(); };
  }, [router]);

  useEffect(() => {
    if (!isNativeApp() || !user) return;
    void enablePush();
    const stop = startRunnerLoop();
    const orig = auth.signOut.bind(auth);
    auth.signOut = async () => { await disableThisDevice(); await clearScheduler(); await orig(); };
    return () => { stop(); auth.signOut = orig; };
  }, [user]);

  // schedules on the phone: hand over the login once, then keep the alarms fresh (on open, on coming back, every 10 minutes)
  useEffect(() => {
    if (!isNativeApp() || !user) return;
    void setupScheduler().catch(() => undefined);
    const tick = () => { if (document.visibilityState === "visible") void resyncScheduler(); };
    const id = window.setInterval(tick, 10 * 60_000);
    document.addEventListener("visibilitychange", tick);
    return () => { window.clearInterval(id); document.removeEventListener("visibilitychange", tick); };
  }, [user]);

  // website/PWA: register the service worker on every open (offline shell +
  // updates; asks for no permission). Buddy notifications are only silently
  // re-subscribed when permission was already granted earlier — permission is
  // requested solely from an explicit tap (Settings, or the gentle prompt),
  // never on app open.
  useEffect(() => {
    if (isNativeApp()) return;
    void registerServiceWorker();
    void clearAppBadge();
  }, []);
  useEffect(() => {
    if (isNativeApp() || !user) return;
    void enableWebPush(user); // requestPermission defaults to false: silent only
    return listenForSubscriptionChanges(user);
  }, [user]);

  // website: start this user's routines at their exact due time, with NO polling.
  // Firestore (not our server) tells us when the next routine is due; we set one
  // timer for that moment and call /api/routines/wake once. Idle app = zero calls.
  useEffect(() => {
    if (isNativeApp() || !user) return;
    let busy = false;
    let timer: number | undefined;
    const wake = async () => {
      if (busy) return;
      busy = true;
      try {
        await fetch("/api/routines/wake", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${await user.getIdToken()}` }, body: "{}" });
      } catch { /* the cloud scheduler still runs it */ } finally { busy = false; }
    };
    const off = onSnapshot(collection(db, "users", user.uid, "routines"), (snap) => {
      window.clearTimeout(timer);
      const now = Date.now();
      let next = Infinity;
      let overdue = false;
      snap.forEach((d) => {
        const r = d.data() as { enabled?: boolean; nextRunAt?: number };
        if (!r.enabled || !r.nextRunAt) return;
        if (r.nextRunAt <= now) overdue = true;
        else next = Math.min(next, r.nextRunAt);
      });
      if (overdue) void wake();
      if (next !== Infinity) timer = window.setTimeout(() => void wake(), Math.min(next - now + 250, 2_147_000_000));
    }, () => undefined);
    return () => { off(); window.clearTimeout(timer); };
  }, [user]);

  // a routine was created, edited, paused or deleted (by you or by the agent): re-arm the alarms within a few seconds
  useEffect(() => {
    if (!isNativeApp() || !user) return;
    let last = "";
    let timer: number | undefined;
    const off = onSnapshot(collection(db, "users", user.uid, "routines"), (snap) => {
      const sig = snap.docs.map((d) => { const r = d.data() as { enabled?: boolean; nextRunAt?: number; schedule?: unknown; everyMinutes?: number }; return `${d.id}|${r.enabled}|${r.nextRunAt}|${JSON.stringify(r.schedule ?? r.everyMinutes)}`; }).sort().join(";");
      if (sig === last) return;
      const first = last === "";
      last = sig;
      if (first) return; // the first snapshot is just the current state: setupScheduler() already armed it
      window.clearTimeout(timer);
      timer = window.setTimeout(() => { void resyncScheduler(); }, 3000);
    }, () => undefined);
    return () => { off(); window.clearTimeout(timer); };
  }, [user]);

  // The one-time gentle notifications prompt lives in the dashboard only.
  if (!isNativeApp() && path.startsWith("/dashboard")) return <NotificationPrompt />;
  return null;
}