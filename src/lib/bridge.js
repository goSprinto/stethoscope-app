// The page's only way to the rest of the system: window.drsprinto, set up by
// preload.js. The page has no Node, so nothing in src/ may use window.require.
// In a browser or a test there is no bridge, and these fall back to harmless
// stand-ins.
const bridge = typeof window !== "undefined" ? window.drsprinto : undefined;

const none = () => undefined;

export const platform = bridge ? bridge.platform : "";

export const ipcRenderer = bridge
  ? {
      send: bridge.send,
      sendSync: bridge.sendSync,
      invoke: bridge.invoke,
      on: bridge.on,
    }
  : { send: none, sendSync: none, invoke: async () => null, on: none };

export const settings = bridge
  ? bridge.settings
  : { get: (key, fallback) => fallback, set: none };

export const log = bridge ? bridge.log : console;

// opens a page in the default browser; the main process refuses anything but
// a Sprinto regional host over https
export const openExternal = (url) => ipcRenderer.invoke("shell:openExternal", url);
