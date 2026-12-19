"use strict";
// Runs in the website window. It only hands the page a few harmless things: this PC's local-computer key
// (not a secret on its own: it only works together with the signed-in account), the one-time login token, and the ChatGPT
// sign-in helper (it can only open OpenAI's sign-in address and returns the redirect address; no token passes through here).
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("venusDesktop", {
  isDesktop: true,
  platform: process.platform,
  localKey: ipcRenderer.sendSync("venus:localKey"),
  takeLoginToken: () => ipcRenderer.invoke("venus:takeLoginToken"),
  // "Continue with Google / Apple / GitHub" on the login page: opens the sign-in page in the real browser.
  startLogin: (provider) => ipcRenderer.invoke("venus:startLogin", String(provider || "google")),
  // Sign in with ChatGPT without copy-paste: the app catches OpenAI's redirect on this PC. Resolves { ok, callback } or { ok:false, error, fallback }.
  chatgptSignIn: (url) => ipcRenderer.invoke("venus:chatgptSignIn", String(url)),
  chatgptCancel: () => ipcRenderer.invoke("venus:chatgptCancel"),
  // Opens the app's own local "Coding agents" window. It takes no input: the page cannot start any tool itself.
  openAgents: () => ipcRenderer.invoke("venus:openAgents"),
  // Venus Dive sidebar button: minimises this window and drops the Venus Dive pill at the
  // top-centre of the screen. It takes no input — the page cannot send commands, only open it.
  // Resolves { ok:true, shortcut } where shortcut is the registered global shortcut label.
  startDive: () => ipcRenderer.invoke("venus:startDive"),
});