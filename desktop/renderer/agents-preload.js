"use strict";
// Local window only (never the website). Hands the page the few actions it may ask for; the main process re-checks every one.
const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("venusAgents", {
  status: () => ipcRenderer.invoke("agents:status"),
  signIn: (id) => ipcRenderer.invoke("agents:signIn", String(id)),
  signOut: (id) => ipcRenderer.invoke("agents:signOut", String(id)),
  pickFolder: () => ipcRenderer.invoke("agents:pickFolder"),
  run: (o) => ipcRenderer.invoke("agents:run", { agent: String(o.agent), cwd: String(o.cwd), prompt: String(o.prompt), mode: o.mode === "edit" ? "edit" : "read" }),
  cancel: () => ipcRenderer.invoke("agents:cancel"),
  help: (id) => ipcRenderer.invoke("agents:help", String(id)),
  onEvent: (cb) => ipcRenderer.on("agents:event", (_e, ev) => cb(ev)),
});
