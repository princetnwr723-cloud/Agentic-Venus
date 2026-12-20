// Server only. The tabs of the Cloud browser: list, open, switch, close, go to an address, back, forward, reload.
// Everything talks to the Chrome of this chat's computer through its debugging port (9222, inside the computer).
// This is used by the browser's own toolbar only; the terminal has no access to it (lib/pc-guard.ts).
import { connect, exec, performAction } from "@/lib/e2b-server";
import { NEWTAB_URL } from "@/lib/browser-newtab";
import { addressFromInput } from "@/lib/cloud-browser-core";

export { addressFromInput };

type Sb = Awaited<ReturnType<typeof connect>>;
const q = (s: string) => "'" + s.replace(/'/g, "'\\''") + "'";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export type PcTab = { id: string; title: string; url: string };

const ID = /^[A-Za-z0-9]{8,64}$/;
export const isTabId = (s: string) => ID.test(s);

export async function listTabs(sb: Sb): Promise<{ tabs: PcTab[]; down: boolean }> {
  const r = await exec(sb, "curl -fsS -m 4 http://127.0.0.1:9222/json/list", 10_000).catch(() => null);
  if (!r || r.exitCode !== 0 || !r.stdout.trim()) return { tabs: [], down: true };
  try {
    const arr = JSON.parse(r.stdout) as Array<{ id?: string; type?: string; title?: string; url?: string }>;
    const tabs = arr
      .filter((t) => t.type === "page" && t.id && isTabId(t.id) && !/^(devtools|chrome-extension|chrome-untrusted):/i.test(t.url ?? ""))
      .map((t) => ({ id: String(t.id), title: String(t.title ?? "").slice(0, 120), url: String(t.url ?? "").slice(0, 600) }));
    return { tabs, down: false };
  } catch {
    return { tabs: [], down: true };
  }
}

export async function newTab(sb: Sb, url?: string): Promise<string> {
  const target = url && url.trim() ? url : NEWTAB_URL;
  const r = await exec(sb, `curl -fsS -m 6 -X PUT ${q("http://127.0.0.1:9222/json/new?" + encodeURIComponent(target))}`, 12_000);
  if (r.exitCode !== 0) throw new Error("The browser is not running yet. Wait a moment and try again.");
  let id = "";
  try { id = String((JSON.parse(r.stdout) as { id?: string }).id ?? ""); } catch { /* below */ }
  if (!isTabId(id)) throw new Error("The browser did not open the tab.");
  await exec(sb, `curl -fsS -m 4 http://127.0.0.1:9222/json/activate/${id}`, 8_000).catch(() => null);
  return id;
}

export async function activateTab(sb: Sb, id: string): Promise<void> {
  if (!isTabId(id)) throw new Error("Bad tab.");
  const r = await exec(sb, `curl -fsS -m 4 http://127.0.0.1:9222/json/activate/${id}`, 8_000);
  if (r.exitCode !== 0) throw new Error("That tab was closed.");
}

// Closes for one computer are serialised: two closes racing when two tabs are open both
// saw "2 tabs", both closed, and Chrome's window shut with every tab in it (the watchdog
// then relaunched a blank new-tab page; the session was lost).
const closeChains = new Map<string, Promise<unknown>>();
export function closeTab(sb: Sb, id: string): Promise<void> {
  const key = String((sb as unknown as { sandboxId?: string }).sandboxId ?? "one");
  const run = async () => {
    if (!isTabId(id)) throw new Error("Bad tab.");
    const { tabs } = await listTabs(sb);
    if (!tabs.some((t) => t.id === id)) return; // already closed: nothing to do
    if (tabs.length <= 1) await newTab(sb); // closing the last tab would close the window
    const r = await exec(sb, `curl -fsS -m 4 http://127.0.0.1:9222/json/close/${id}`, 8_000);
    if (r.exitCode !== 0) throw new Error("That tab was already closed.");
  };
  const next = (closeChains.get(key) ?? Promise.resolve()).then(run, run);
  closeChains.set(key, next.catch(() => {}));
  return next;
}

// A tiny DevTools client that runs inside the computer (Node 22 has WebSocket built in).
const CDP_JS = `
const id = process.argv[2];
const calls = JSON.parse(process.argv[3]);
let n = 0;
const out = [];
const fail = (m) => { console.log(JSON.stringify({ error: m })); process.exit(1); };
setTimeout(() => fail("timeout"), 9000);
if (typeof WebSocket === "undefined") fail("no-websocket");
const ws = new WebSocket("ws://127.0.0.1:9222/devtools/page/" + id);
ws.onerror = () => fail("connect");
const step = () => {
  if (n >= calls.length) { console.log(JSON.stringify({ ok: true, out })); process.exit(0); }
  const c = calls[n];
  if (c[0] === "history") ws.send(JSON.stringify({ id: 1000 + n, method: "Page.getNavigationHistory" }));
  else ws.send(JSON.stringify({ id: n + 1, method: c[0], params: c[1] || {} }));
};
ws.onopen = step;
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  const c = calls[n];
  if (!c) return;
  if (m.id === 1000 + n) {
    const h = m.result, t = h && h.entries && h.entries[h.currentIndex + c[1]];
    if (!t) { out.push({ noop: true }); n++; return step(); }
    ws.send(JSON.stringify({ id: n + 1, method: "Page.navigateToHistoryEntry", params: { entryId: t.id } }));
  } else if (m.id === n + 1) {
    out.push(m.result || m.error || {});
    n++;
    step();
  }
};
`;

async function cdp(sb: Sb, id: string, calls: Array<[string, unknown?]>): Promise<boolean> {
  if (!isTabId(id)) throw new Error("Bad tab.");
  const b64 = Buffer.from(CDP_JS, "utf8").toString("base64");
  // Unique temp file: overlapping go/back/reload calls used to truncate the shared
  // /tmp/venus-cdp.mjs while the other copy was starting node on it.
  const r = await exec(sb, `F=$(mktemp /tmp/venus-cdp.XXXXXX.mjs) && echo ${b64} | base64 -d > "$F" && node "$F" ${id} ${q(JSON.stringify(calls))}; C=$?; rm -f "$F"; exit $C`, 20_000).catch(() => null);
  if (!r) return false;
  try {
    const line = r.stdout.trim().split("\n").pop() || "{}";
    return Boolean((JSON.parse(line) as { ok?: boolean }).ok);
  } catch { return false; }
}

export async function goTo(apiKey: string, sandboxId: string, id: string, input: string): Promise<string> {
  const url = addressFromInput(input);
  const sb = await connect(apiKey, sandboxId);
  // If the tab is gone (closed by the agent or in another window), say so. The old code
  // fell through to typing into whatever tab happened to be active and navigated THAT.
  await activateTab(sb, id);
  if (await cdp(sb, id, [["Page.navigate", { url }]])) return url;
  await activateTab(sb, id);
  // No DevTools client in this computer: type it into the address bar the old way.
  await performAction(apiKey, sandboxId, { type: "key", keys: "ctrl+l" });
  await sleep(250);
  await performAction(apiKey, sandboxId, { type: "type", text: url });
  await performAction(apiKey, sandboxId, { type: "key", keys: "Return" });
  return url;
}

export async function navigate(apiKey: string, sandboxId: string, id: string, what: "back" | "forward" | "reload"): Promise<void> {
  const sb = await connect(apiKey, sandboxId);
  await activateTab(sb, id); // gone tab: error, never reload/go-back on a different tab
  const calls: Array<[string, unknown?]> = what === "reload" ? [["Page.reload", {}]] : [["history", what === "back" ? -1 : 1]];
  if (await cdp(sb, id, calls)) return;
  await activateTab(sb, id);
  await performAction(apiKey, sandboxId, { type: "key", keys: what === "back" ? "alt+Left" : what === "forward" ? "alt+Right" : "F5" });
}

/**
 * Sign this browser in to Google with the agent's own account.
 * The password is read and typed on the server: it never goes to the page, the model or the screen.
 */
export async function signInGoogle(apiKey: string, sandboxId: string, email: string, password: string): Promise<void> {
  const sb = await connect(apiKey, sandboxId);
  await newTab(sb, "https://accounts.google.com/ServiceLogin?service=mail&continue=" + encodeURIComponent("https://mail.google.com/mail/"));
  await sleep(5000);
  await performAction(apiKey, sandboxId, { type: "type", text: email });
  await performAction(apiKey, sandboxId, { type: "key", keys: "Return" });
  await sleep(4500);
  await performAction(apiKey, sandboxId, { type: "type", text: password });
  await performAction(apiKey, sandboxId, { type: "key", keys: "Return" });
}
