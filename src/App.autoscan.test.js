import React from "react";
import { createRoot } from "react-dom/client";
import { act } from "react-dom/test-utils";
import { SETTINGS } from "./constants";

jest.mock("socket.io-client", () => () => ({ on: jest.fn(), emit: jest.fn() }));

const mockSettings = {};
class MemoryStore {
  get(key, fallback) {
    return key in mockSettings ? mockSettings[key] : fallback;
  }
  set(key, value) {
    mockSettings[key] = value;
  }
  delete(key) {
    delete mockSettings[key];
  }
}

const ipcRenderer = {
  on: jest.fn(),
  send: jest.fn(),
  sendSync: jest.fn(),
  invoke: jest.fn(),
};

window.require = (name) =>
  ({
    os: { platform: () => "darwin" },
    fs: require("fs"),
    path: require("path"),
    electron: { shell: { openExternal: jest.fn() }, ipcRenderer },
    "electron-store": MemoryStore,
    "@electron/remote": { getGlobal: () => ({ error: jest.fn(), info: jest.fn() }) },
  }[name]);

const App = require("./App").default;
const Stethoscope = require("./lib/Stethoscope").default;

const POLICY = { diskEncryption: "ALWAYS" };

const flush = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)));

// what the main process sends when the scan timer fires
const autoscan = async () => {
  await act(async () => {
    ipcRenderer.on.mock.calls
      .filter(([channel]) => channel === "autoscan:start")
      .forEach(([, listener]) => listener({}));
  });
  await flush();
};

const scansScheduled = () =>
  ipcRenderer.send.mock.calls.filter(([channel]) => channel === "scan:init").length;

let root;
let container;
let policyFromSprinto;

async function startApp() {
  await act(async () => {
    root.render(<App />);
  });
  await flush();
}

beforeEach(() => {
  ipcRenderer.sendSync.mockImplementation((channel) =>
    ({
      "get:app:name": "Dr. Sprinto",
      "get:env:isDev": false,
      "get:env:basePath": require("path").join(__dirname, "practices"),
    }[channel])
  );
  Object.assign(mockSettings, {
    [SETTINGS.LAST_RUN_APP_VERSION]: require("../package.json").version,
    [SETTINGS.IS_SPRINTO_APP_CONNECTED]: true,
    [SETTINGS.SPRINTO_APP_BASE_URL]: "https://app.sprinto.com",
  });
  ipcRenderer.invoke.mockImplementation(async (channel) =>
    channel === "api:getPolicy"
      ? policyFromSprinto && { policy: policyFromSprinto }
      : undefined
  );
  jest.spyOn(Stethoscope, "validate").mockResolvedValue({
    device: {},
    result: { status: "PASS" },
    timing: { total: 1 },
  });
  jest.spyOn(Stethoscope, "getDeviceInfo").mockResolvedValue({ device: {} });
  jest.spyOn(console, "error").mockImplementation(() => {});
  document.head.innerHTML = "<title>Dr. Sprinto</title>";
  container = document.createElement("div");
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  jest.restoreAllMocks();
});

describe("App started without a policy", () => {
  beforeEach(() => {
    policyFromSprinto = null;
  });

  it("checks the device on the next automatic scan once Sprinto can be reached", async () => {
    await startApp();
    expect(Stethoscope.getDeviceInfo).toHaveBeenCalledTimes(1);
    expect(Stethoscope.validate).not.toHaveBeenCalled();

    policyFromSprinto = POLICY;
    await autoscan();

    expect(Stethoscope.validate).toHaveBeenCalledWith(POLICY);
  });

  it("keeps scheduling automatic scans while Sprinto stays unreachable", async () => {
    await startApp();
    const scheduledAtStart = scansScheduled();

    await autoscan();
    await autoscan();

    expect(scansScheduled()).toBe(scheduledAtStart + 2);
  });
});

describe("App with a scan still running when the next one is due", () => {
  it("skips that scan but still schedules the one after it", async () => {
    policyFromSprinto = POLICY;
    await startApp();
    Stethoscope.validate.mockReturnValueOnce(new Promise(() => {}));
    await autoscan();
    const scheduled = scansScheduled();

    await autoscan();

    expect(Stethoscope.validate).toHaveBeenCalledTimes(2);
    expect(scansScheduled()).toBe(scheduled + 1);
  });
});

describe("App after a failed scan", () => {
  beforeEach(() => {
    policyFromSprinto = POLICY;
  });

  it("shows the error, then recovers on the next automatic scan", async () => {
    Stethoscope.validate.mockRejectedValueOnce(new Error("reader timed out"));
    await startApp();
    expect(container.textContent).toContain("Scan failed. Please try again.");
    expect(container.textContent).toContain("reader timed out");

    await autoscan();

    expect(Stethoscope.validate).toHaveBeenCalledTimes(2);
    expect(container.textContent).not.toContain("Scan failed");
  });

  it("shows the error and keeps scanning when the device can't be read without a policy", async () => {
    policyFromSprinto = null;
    Stethoscope.getDeviceInfo.mockRejectedValueOnce(new Error("no device"));
    await startApp();
    expect(container.textContent).toContain("no device");

    policyFromSprinto = POLICY;
    await autoscan();

    expect(Stethoscope.validate).toHaveBeenCalledWith(POLICY);
    expect(container.textContent).not.toContain("no device");
  });
});

describe("App after a failed update download", () => {
  it("shows why the download failed", async () => {
    policyFromSprinto = POLICY;
    await startApp();

    await act(async () => {
      ipcRenderer.on.mock.calls
        .filter(([channel]) => channel === "download:error")
        .forEach(([, listener]) => listener({}, "disk is full"));
    });

    expect(container.textContent).toContain("disk is full");
  });
});
