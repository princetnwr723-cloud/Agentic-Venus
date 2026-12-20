"use strict";
// Venus Dive overlay only (a local page, never the website). The page can ask for a command to
// run, stop it, answer a confirm card, or close the pill. The main process re-checks everything
// and is the only place that captures the screen or presses keys.
const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("venusDive", {
  platform: process.platform,
  // { command, model, speed } -> starts the loop in main. Resolves { ok } or { ok:false, error }.
  command: (o) => ipcRenderer.invoke("dive:command", {
    command: String((o && o.command) || "").slice(0, 2000),
    model: String((o && o.model) || ""),
    speed: o && o.speed === "balanced" ? "balanced" : "fast",
  }),
  stop: () => ipcRenderer.invoke("dive:stop"),
  // Streaming prep: interim speech text; main decides the one safe open (if any) and dedupes.
  prep: (text) => ipcRenderer.invoke("dive:prep", String(text || "").slice(0, 500)),
  prepClear: () => ipcRenderer.invoke("dive:prepClear"),
  // Live mic redirect while working: new spoken instruction, dive keeps running.
  redirect: (text) => ipcRenderer.invoke("dive:redirect", String(text || "").slice(0, 500)),
  close: () => ipcRenderer.invoke("dive:close"),
  // Answer the confirm card: true = go ahead with the risky step, false = skip/stop it.
  confirm: (approved) => ipcRenderer.invoke("dive:confirm", Boolean(approved)),
  state: () => ipcRenderer.invoke("dive:state"),
  // Events from main: { type: "status"|"error"|"done"|"confirm"|"annotate"|"permission"|"shortcut", ... }
  onEvent: (cb) => ipcRenderer.on("dive:event", (_e, ev) => cb(ev)),
});
