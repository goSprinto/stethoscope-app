import React from "react";
import { createRoot } from "react-dom/client";
import { act } from "react-dom/test-utils";
import { SETTINGS, CONNECTION_FAILURE_REASON } from "./constants";

jest.mock("socket.io-client", () => () => ({ on: jest.fn(), emit: jest.fn() }));

// electron-store, one shared object per store name
const stores = {};
class MemoryStore {
  constructor({ name }) {
    this.data = stores[name] = stores[name] || {};
  }
  get(key, fallback) {
    return key in this.data ? this.data[key] : fallback;
  }
  set(key, value) {
    this.data[key] = value;
  }
  delete(key) {
    delete this.data[key];
  }
}

const ipcRenderer = {
  on: jest.fn(),
  send: jest.fn(),
  sendSync: jest.fn((channel) =>
    ({ "get:app:name": "Dr. Sprinto", "get:env:isDev": false, "get:env:basePath": "/practices" }[channel])
  ),
  invoke: jest.fn(),
};

window.require = (name) =>
  ({
    os: { platform: () => "darwin" },
    fs: { readFileSync: jest.fn(), readdirSync: () => [] },
    path: require("path"),
    electron: { shell: {}, ipcRenderer },
    "electron-store": MemoryStore,
    "@electron/remote": { getGlobal: () => ({ error: jest.fn(), info: jest.fn() }) },
  }[name]);

const currentAppVersion = require("../package.json").version;
const PREVIOUS_APP_VERSION = "an older version";
const App = require("./App").default;

// a scan that should be reported: no report sent yet
const scanPayload = {
  result: { data: { policy: { validate: { status: "PASS" } }, device: {} } },
  policy: {},
  showNotification: false,
};

const flush = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)));

let container;
let root;

async function startUpdatedApp(verifyResult) {
  Object.assign(stores.settings, {
    [SETTINGS.LAST_RUN_APP_VERSION]: PREVIOUS_APP_VERSION,
    [SETTINGS.IS_SPRINTO_APP_CONNECTED]: true,
    [SETTINGS.SPRINTO_APP_BASE_URL]: "https://app.sprinto.com",
  });
  ipcRenderer.invoke.mockImplementation(async (channel) => {
    if (channel === "auth:verifyStoredToken") return verifyResult;
    if (channel === "api:getPolicy") return {};
    if (channel === "api:reportDevice") return true;
    return undefined;
  });

  let app;
  await act(async () => {
    root.render(<App ref={(instance) => (app = instance)} />);
  });
  await flush();
  await flush();
  return app;
}

const reported = () =>
  ipcRenderer.invoke.mock.calls.some(([channel]) => channel === "api:reportDevice");

beforeEach(() => {
  // App holds this store from import, so clear it in place
  Object.keys(stores.settings).forEach((key) => delete stores.settings[key]);
  jest.clearAllMocks();
  document.head.innerHTML = "<title>Dr. Sprinto</title>";
  container = document.createElement("div");
  root = createRoot(container);
  jest.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  act(() => root.unmount());
  console.error.mockRestore();
});

describe("App after an update", () => {
  it("keeps a device with a valid token connected and reports the next scan", async () => {
    const app = await startUpdatedApp({ ok: true });

    expect(stores.settings[SETTINGS.LAST_RUN_APP_VERSION]).toBe(currentAppVersion);
    expect(stores.settings[SETTINGS.IS_SPRINTO_APP_CONNECTED]).toBe(true);
    expect(app.state.isSprintoAppConnected).toBe(true);

    await act(() => app.onScanComplete(scanPayload));
    expect(reported()).toBe(true);
  });

  it("stays connected and reports when Sprinto can't be reached", async () => {
    const app = await startUpdatedApp({ ok: false, reason: CONNECTION_FAILURE_REASON.UNREACHABLE });

    expect(stores.settings[SETTINGS.IS_SPRINTO_APP_CONNECTED]).toBe(true);
    await act(() => app.onScanComplete(scanPayload));
    expect(reported()).toBe(true);
  });

  it("disconnects and stops reporting when Sprinto rejects the token", async () => {
    const app = await startUpdatedApp({ ok: false, reason: CONNECTION_FAILURE_REASON.REJECTED, status: 401 });

    expect(stores.settings[SETTINGS.IS_SPRINTO_APP_CONNECTED]).toBe(false);
    expect(app.state.isSprintoAppConnected).toBe(false);
    await act(() => app.onScanComplete(scanPayload));
    expect(reported()).toBe(false);
  });
});
