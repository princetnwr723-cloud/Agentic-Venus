// The recorder for "teach-a-task". It runs INSIDE the E2B desktop as a detached Node process (like the background computer agent),
// attaches to the visible Chrome over CDP (port 9222) and writes what the OWNER does in the browser as one JSON line per event:
// clicks, typed text, chosen options, ticked boxes, Enter, page changes. teach-core.ts turns those lines into a skill.
//
// Privacy rules, enforced here AND again on the server (cleanEvents): a password / OTP / card / key field NEVER sends its value
// (only "this field was filled"), and the recorder never runs while the background agent is working (teach-server checks that).
// NOTE: the source below must not contain backticks or dollar-brace sequences (it lives in a template string).
export const TEACH_RECORDER_VERSION = "2";

export const TEACH_RECORDER_SOURCE = String.raw`import fs from "node:fs";
import {spawn, spawnSync} from "node:child_process";

process.env.DISPLAY = process.env.DISPLAY || ":0";
const id = process.argv[2];
const BASE = "/home/user/runner/teach/" + id;
const OUT = BASE + "/events.jsonl";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const stopped = () => fs.existsSync(BASE + "/stop");
const MAX_EVENTS = 1500;
const MAX_MS = 30 * 60 * 1000;
let count = 0;
function log(e) {
  if (count >= MAX_EVENTS) return;
  count++;
  try { fs.appendFileSync(OUT, JSON.stringify(e) + "\n"); } catch (x) {}
}
function status(s) { try { fs.writeFileSync(BASE + "/status", s); } catch (x) {} }
async function cdpUp() { try { const r = await fetch("http://127.0.0.1:9222/json/version", {signal: AbortSignal.timeout(2500)}); return r.ok; } catch (x) { return false; } }

// This function is serialised and runs INSIDE every page (and every frame). It must not use anything from the outside.
function pageRecorder() {
  if (window.__venusRecOn) return;
  window.__venusRecOn = true;
  var CLICKABLE = "a,button,input,select,textarea,summary,label,[role=button],[role=link],[role=tab],[role=menuitem],[role=option],[onclick]";
  var SECRET = /(pass(word|code|wd)?|pwd|otp|one.?time|verification.?code|cvv|cvc|card.?(num|no)|credit|debit|expir|valid.?thru|upi|bank.?account|account.?(num|no)|ifsc|routing|sort.?code|\bpin\b|ssn|aadhaa?r|secret|api.?key|token)/i;
  var send = function (e) {
    try { e.url = location.href; e.t = Date.now(); e.frame = window !== window.top; if (window.__venusRec) window.__venusRec(e); } catch (x) {}
  };
  var txt = function (s, n) { return String(s == null ? "" : s).replace(/\s+/g, " ").trim().slice(0, n || 80); };
  var textOf = function (id) { var el = document.getElementById(id); return el ? txt(el.innerText || el.textContent) : ""; };
  var label = function (el) {
    try {
      var a = el.getAttribute("aria-label"); if (a) return txt(a);
      var lb = el.getAttribute("aria-labelledby");
      if (lb) { var t = txt(lb.split(/\s+/).map(textOf).join(" ")); if (t) return t; }
      if (el.id) { var l = document.querySelector('label[for="' + String(el.id).replace(/"/g, "") + '"]'); if (l && txt(l.innerText)) return txt(l.innerText); }
      var wrap = el.closest ? el.closest("label") : null; if (wrap && txt(wrap.innerText)) return txt(wrap.innerText);
      return txt(el.placeholder || el.title || el.alt || "");
    } catch (x) { return ""; }
  };
  var sel = function (el) {
    try {
      if (el.id && /^[A-Za-z][\w-]{0,40}$/.test(el.id) && !/\d{4,}/.test(el.id)) return "#" + el.id;
      var tid = el.getAttribute("data-testid") || el.getAttribute("data-test");
      if (tid) return '[data-testid="' + String(tid).replace(/"/g, "") + '"]';
      var tag0 = el.tagName.toLowerCase();
      var nm = el.getAttribute("name"); if (nm) return tag0 + '[name="' + String(nm).replace(/"/g, "") + '"]';
      var al = el.getAttribute("aria-label"); if (al) return tag0 + '[aria-label="' + String(al).replace(/"/g, "") + '"]';
      var parts = [], cur = el, depth = 0;
      while (cur && cur.nodeType === 1 && depth < 4 && cur !== document.body) {
        var i = 1, sib = cur;
        while ((sib = sib.previousElementSibling)) { if (sib.tagName === cur.tagName) i++; }
        parts.unshift(cur.tagName.toLowerCase() + ":nth-of-type(" + i + ")");
        cur = cur.parentElement; depth++;
      }
      return parts.join(" > ");
    } catch (x) { return ""; }
  };
  var secretish = function (el) {
    var ac = String(el.getAttribute("autocomplete") || "");
    return el.type === "password" || /cc-|one-time-code|current-password|new-password/i.test(ac) ||
      SECRET.test(String(el.name || "") + " " + String(el.id || "") + " " + String(el.placeholder || "") + " " + String(el.getAttribute("aria-label") || "") + " " + label(el));
  };
  var desc = function (el) {
    var tag = el.tagName.toLowerCase();
    var plainInput = tag === "input" || tag === "textarea" || tag === "select";
    var isButtonInput = tag === "input" && /^(button|submit|reset)$/i.test(el.type || "");
    // the text of an input is what the owner TYPED: it must never be copied into a label
    var text = isButtonInput ? txt(el.value, 60) : plainInput ? "" : txt(el.innerText, 60);
    return { tag: tag, role: el.getAttribute("role") || "", itype: String(el.type || "").toLowerCase(), label: label(el), text: text,
      ph: txt(el.placeholder, 60), name: txt(el.name, 60), sel: sel(el) };
  };
  var typed = function (el, d) {
    d.type = "input";
    if (secretish(el)) { d.secret = true; } else { d.value = String(el.value == null ? "" : el.value).slice(0, 400); }
    send(d);
  };

  document.addEventListener("click", function (ev) {
    if (!ev.isTrusted) return;
    var el = ev.target && ev.target.closest ? ev.target.closest(CLICKABLE) : null;
    el = el || ev.target;
    if (!el || !el.tagName) return;
    var d = desc(el); d.type = "click"; send(d);
  }, true);

  document.addEventListener("change", function (ev) {
    if (!ev.isTrusted) return;
    var el = ev.target;
    if (!el || !el.tagName) return;
    var tag = el.tagName.toLowerCase(), d = desc(el);
    if (tag === "select") {
      var o = el.options && el.options[el.selectedIndex];
      d.type = "select"; d.value = txt(o ? o.text : el.value, 100); send(d); return;
    }
    if (tag === "input" && (el.type === "checkbox" || el.type === "radio")) { d.type = "check"; d.checked = !!el.checked; send(d); return; }
    if (tag === "input" || tag === "textarea") typed(el, d);
  }, true);

  document.addEventListener("keydown", function (ev) {
    if (!ev.isTrusted || ev.key !== "Enter") return;
    var el = ev.target;
    if (!el || !el.tagName) return;
    var tag = el.tagName.toLowerCase();
    if (tag === "textarea") return;
    if (tag === "input") typed(el, desc(el)); // the value is not "changed" yet when Enter is pressed: send it now
    send({type: "key", key: "Enter"});
  }, true);
}

async function main() {
  fs.mkdirSync(BASE, {recursive: true});
  status("starting");
  if (!(await cdpUp())) {
    const flags = "--no-sandbox --test-type --no-first-run --no-default-browser-check --disable-blink-features=AutomationControlled --remote-debugging-port=9222 --user-data-dir=/home/user/.chrome-agent --start-maximized about:blank";
    spawn("bash", ["-lc", "nohup google-chrome " + flags + " >/dev/null 2>&1 &"], {detached: true, stdio: "ignore"}).unref();
    for (let i = 0; i < 25 && !(await cdpUp()); i++) await sleep(1000);
    if (!(await cdpUp())) { status("error: the browser did not start"); process.exit(2); }
  }
  if (!fs.existsSync("/home/user/runner/node_modules/playwright-core")) {
    status("installing");
    spawnSync("bash", ["-lc", "cd /home/user/runner && (test -f package.json || echo '{}' > package.json) && npm i playwright-core@1.49.1 --no-audit --no-fund --silent"], {timeout: 300000});
  }
  const m = await import("playwright-core");
  const pw = m.chromium ? m : m.default;
  const browser = await pw.chromium.connectOverCDP("http://127.0.0.1:9222");
  const ctx = browser.contexts()[0];
  if (!ctx) { status("error: no browser window"); process.exit(3); }

  const hooked = new WeakSet();
  async function hook(p) {
    if (hooked.has(p)) return;
    hooked.add(p);
    try { await p.evaluate(pageRecorder); } catch (x) {}
    p.on("framenavigated", async (f) => {
      try {
        if (f !== p.mainFrame()) return;
        const u = f.url();
        if (!/^https?:/i.test(u)) return;
        let title = "";
        try { title = await p.title(); } catch (x) {}
        log({type: "nav", t: Date.now(), url: u, title: title});
      } catch (x) {}
    });
    try {
      const u = p.url();
      if (/^https?:/i.test(u)) { let title = ""; try { title = await p.title(); } catch (x) {} log({type: "nav", t: Date.now(), url: u, title: title}); }
    } catch (x) {}
  }
  try { await ctx.exposeBinding("__venusRec", (src, e) => { try { if (e && typeof e === "object") log(e); } catch (x) {} }); } catch (x) { status("error: cannot listen to the browser"); process.exit(4); }
  try { await ctx.addInitScript(pageRecorder); } catch (x) {}
  for (const p of ctx.pages()) await hook(p);
  ctx.on("page", (p) => { hook(p); });

  status("recording");
  const end = Date.now() + MAX_MS;
  while (!stopped() && Date.now() < end) {
    try { fs.writeFileSync(BASE + "/alive", String(Date.now())); } catch (x) {}
    await sleep(1000);
  }
  status("stopped");
  try { fs.writeFileSync(BASE + "/done", "1"); } catch (x) {}
  process.exit(0);
}
main().catch((e) => { status("error: " + String((e && e.message) || e).slice(0, 160)); process.exit(1); });
`;