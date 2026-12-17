// Preload script of the app window. The window runs with contextIsolation and
// the Chromium sandbox on and no Node access, so the page can reach the main
// process only through the narrow API exposed here, as window.drsprinto
// (V8-2481, V8-2598, V8-2599, V8-2580). Each channel is named: the page cannot
// send any other message to the main process, whatever it is made to run.
//
// A sandboxed preload can only require("electron"), so this file imports
// nothing else. The main process checks every message again (start.js).
const { contextBridge, ipcRenderer } = require("electron");

// keep in step with the handlers in start.js; preload.test.js checks they match
const CHANNELS = {
  send: [
    "contextmenu",
    "scan:init",
    "app:restart",
    "app:reload",
    "app:loaded",
    "download:start",
    "download:complete",
  ],
  sendSync: ["get:app:name", "get:env:isDev", "auth:storeToken", "auth:logout"],
  invoke: ["api:getPolicy", "api:reportDevice", "practices:read", "shell:openExternal"],
  on: ["download:progress", "download:error", "autoscan:start"],
};

const allow = (kind, channel) => {
  if (!CHANNELS[kind].includes(channel)) {
    throw new Error(`Blocked IPC ${kind} on "${channel}"`);
  }
};

const LOG_LEVELS = ["error", "warn", "info", "debug"];

// errors and objects do not survive the trip to the main process as they are,
// so send text. A value that cannot be turned into text must not make the log
// call throw: it is mostly called from catch blocks
const plain = (value) => {
  try {
    if (value instanceof Error) return value.stack || value.message;
    if (typeof value === "string") return value;
    return JSON.stringify(value);
  } catch (e) {
    return String(value);
  }
};

const api = {
  platform: process.platform,

  send(channel, ...args) {
    allow("send", channel);
    ipcRenderer.send(channel, ...args);
  },
  sendSync(channel, ...args) {
    allow("sendSync", channel);
    return ipcRenderer.sendSync(channel, ...args);
  },
  invoke(channel, ...args) {
    allow("invoke", channel);
    return ipcRenderer.invoke(channel, ...args);
  },
  // the page's handler gets (event, ...args) as before, with no real event:
  // the Electron event object would hand the page its sender
  on(channel, listener) {
    allow("on", channel);
    ipcRenderer.on(channel, (_event, ...args) => listener({}, ...args));
  },

  // the settings file lives in the main process; only the keys the page
  // uses are readable and writable
  settings: {
    get: (key, fallback) => ipcRenderer.sendSync("settings:get", key, fallback),
    set: (key, value) => ipcRenderer.sendSync("settings:set", key, value),
  },

  // the page's own log lines go to the app's log file
  log: Object.fromEntries(
    LOG_LEVELS.map((level) => [
      level,
      (...args) => ipcRenderer.send("log:write", level, args.map(plain)),
    ])
  ),
};

contextBridge.exposeInMainWorld("drsprinto", api);

if (typeof module !== "undefined" && module.exports) {
  module.exports = { CHANNELS, api };
}
