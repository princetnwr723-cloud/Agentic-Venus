// App-style back button. Open sheets and drawers register a closer here;
// the phone's back button closes the topmost one first, then goes to the
// previous in-app screen, and only at the chat home does it leave the app.
// It never walks the website history back to the landing page.

type Closer = () => void;
const stack: Closer[] = [];

/** Register an open sheet/drawer. Returns the unregister function. */
export function registerBackHandler(close: Closer): () => void {
  stack.push(close);
  return () => {
    const i = stack.lastIndexOf(close);
    if (i >= 0) stack.splice(i, 1);
  };
}

/** Close the topmost sheet/drawer. True if one was closed. */
export function runBackHandlers(): boolean {
  const top = stack[stack.length - 1];
  if (!top) return false;
  top();
  return true;
}

export const APP_ROOT_PATHS = ["/m", "/dashboard", "/app-login"];

export type BackDecision =
  | { kind: "close-overlay" }
  | { kind: "go"; path: string }
  | { kind: "leave-app" };

/**
 * Decide what one back press does. Pure, for tests.
 * history = in-app screens visited this session, oldest first, current last.
 */
export function decideBack(opts: { overlayOpen: boolean; history: string[]; signedIn: boolean }): BackDecision {
  if (opts.overlayOpen) return { kind: "close-overlay" };
  const hist = [...opts.history];
  const current = hist.pop();
  // walk back through in-app screens only, skipping repeats and, when
  // signed in, the login/landing screens that must never reappear
  while (hist.length) {
    const prev = hist.pop()!;
    if (prev === current) continue;
    if (opts.signedIn && (prev === "/" || prev.startsWith("/app-login") || prev.startsWith("/login"))) continue;
    return { kind: "go", path: prev };
  }
  if (current && !APP_ROOT_PATHS.some((p) => current === p || current.startsWith(p + "/"))) {
    return { kind: "go", path: opts.signedIn ? "/m" : "/app-login" };
  }
  return { kind: "leave-app" };
}
