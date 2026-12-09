"use strict";
// Catches the "Sign in with ChatGPT" redirect for the user. OpenAI only redirects to http://127.0.0.1:1455/auth/callback,
// so the desktop app listens there for a moment and hands the full address to the website window (which finishes the
// sign-in on the server). Nothing is stored here and the listener never leaves this PC.
//
// Safety rules:
//  * binds to 127.0.0.1 only (never 0.0.0.0)
//  * answers only GET /auth/callback with the Host header 127.0.0.1:<port> or localhost:<port> (blocks DNS-rebinding)
//  * accepts only a request whose `state` equals the one we started with, so a stray or hostile request cannot end the wait
//  * the page it shows is fixed text: nothing from the request is ever echoed back
//  * one listener at a time, always closed on success, error, cancel or timeout
const http = require("http");

const HOST = "127.0.0.1";
const PORT = 1455;
const PATH = "/auth/callback";
const REDIRECT_URI = `http://${HOST}:${PORT}${PATH}`;

const PAGE = (title, line) => `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title><style>body{font:16px system-ui,sans-serif;background:#0f1115;color:#e8e8ea;display:flex;min-height:100vh;align-items:center;justify-content:center;margin:0}
div{max-width:360px;text-align:center;padding:24px}h1{font-size:18px;margin:0 0 8px}p{color:#a0a3ad;margin:0;line-height:1.5}</style></head>
<body><div><h1>${title}</h1><p>${line}</p></div></body></html>`;

const OK_PAGE = PAGE("You are signed in", "You can close this tab and go back to AgenticVenus.");
const BAD_PAGE = PAGE("Sign-in did not finish", "Go back to AgenticVenus and press the sign-in button again.");

let active = null; // { server, finish }

/** True while the app is waiting for the ChatGPT redirect on the port (Codex's own sign-in uses the same port). */
function isActive() { return Boolean(active); }

/** Stops the waiting listener (if any). */
function cancel(reason = "Sign-in was cancelled.") {
  if (active) active.finish(new Error(reason), true);
}

/**
 * Waits for the browser to land on the redirect address.
 * Resolves with the full address (so the server can read code + state), rejects on timeout / cancel / port in use.
 * `state` is the value that was put in the sign-in address; requests with another state are ignored.
 */
function waitForCallback({ state, timeoutMs = 10 * 60_000, port = PORT } = {}) {
  if (!state || typeof state !== "string") return Promise.reject(new Error("Missing sign-in state."));
  cancel("A newer sign-in replaced this one.");

  return new Promise((resolve, reject) => {
    let done = false;
    const server = http.createServer((req, res) => {
      const bad = (code, body = BAD_PAGE) => { res.writeHead(code, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", Connection: "close" }); res.end(body); };
      let url;
      try { url = new URL(req.url || "/", `http://${HOST}:${port}`); } catch { return bad(400); }
      if (req.method !== "GET" || url.pathname !== PATH) return bad(404);
      const h = String(req.headers.host || "").toLowerCase();
      if (h !== `${HOST}:${port}` && h !== `localhost:${port}`) return bad(403);
      if (url.searchParams.get("state") !== state) return bad(400);
      const hasResult = url.searchParams.has("code") || url.searchParams.has("error");
      if (!hasResult) return bad(400);
      const failed = url.searchParams.has("error") && !url.searchParams.has("code");
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", Connection: "close" });
      res.end(failed ? BAD_PAGE : OK_PAGE);
      finish(null, false, `http://${HOST}:${port}${PATH}${url.search}`);
    });

    const timer = setTimeout(() => finish(new Error("The sign-in took too long. Please start again."), true), timeoutMs);

    function finish(err, _forced, value) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (active && active.server === server) active = null;
      try { server.close(); server.closeAllConnections && server.closeAllConnections(); } catch { /* already closed */ }
      if (err) reject(err); else resolve(value);
    }

    server.on("error", (e) => {
      const busy = e && e.code === "EADDRINUSE";
      const err = new Error(busy ? `Port ${port} is used by another program (maybe the Codex CLI is signing in). Close it and try again.` : `Could not listen for the sign-in: ${e && e.message}`);
      err.code = busy ? "PORT_IN_USE" : "LISTEN_FAILED";
      finish(err, true);
    });

    active = { server, finish };
    server.listen(port, HOST);
  });
}

/** Only the real OpenAI sign-in address (with our loopback redirect) may be opened from the website. Returns { url, state } or throws. */
function checkAuthUrl(raw) {
  let u;
  try { u = new URL(String(raw)); } catch { throw new Error("That is not a sign-in address."); }
  if (u.protocol !== "https:" || u.hostname !== "auth.openai.com" || u.pathname !== "/api/accounts/authorize") throw new Error("That is not a ChatGPT sign-in address.");
  if (u.searchParams.get("redirect_uri") !== REDIRECT_URI) throw new Error("The sign-in address has the wrong return address.");
  const state = u.searchParams.get("state");
  if (!state || state.length < 16) throw new Error("The sign-in address has no state.");
  return { url: u.toString(), state };
}

module.exports = { waitForCallback, cancel, isActive, checkAuthUrl, REDIRECT_URI, PORT };
