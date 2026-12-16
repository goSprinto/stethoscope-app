import React from "react";
import { createRoot } from "react-dom/client";
import { act } from "react-dom/test-utils";
import { SETTINGS } from "./constants";

const mockSocketHandlers = {};
jest.mock("socket.io-client", () => () => ({
  on: (event, handler) => (mockSocketHandlers[event] = handler),
  emit: () => {},
}));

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

const MINUTE = 60 * 1000;
const POLICY = { diskEncryption: "ALWAYS" };
const ENCRYPTED = { status: "PASS", diskEncryption: "PASS" };
const NOT_ENCRYPTED = { status: "FAIL", diskEncryption: "FAIL" };

let root;
// what Sprinto answers, and what the scan finds
let policyFromSprinto;
let reportAccepted;
let reportRefused;
let scanFinds;

const settle = () =>
  act(async () => {
    for (let i = 0; i < 20; i += 1) await Promise.resolve();
  });

const emit = async (channel, payload) => {
  await act(async () => {
    ipcRenderer.on.mock.calls
      .filter(([name]) => name === channel)
      .forEach(([, listener]) => listener({}, payload));
  });
  await settle();
};
const autoscan = () => emit("autoscan:start");

const wait = async (ms) => {
  await act(async () => {
    jest.advanceTimersByTime(ms);
  });
  await settle();
};

const calls = (channel) =>
  ipcRenderer.invoke.mock.calls.filter(([name]) => name === channel);
const reports = () => calls("api:reportDevice").map(([, result]) => result);

async function startApp() {
  await act(async () => {
    root.render(<App />);
  });
  await settle();
}

beforeEach(() => {
  jest.useFakeTimers();
  policyFromSprinto = POLICY;
  reportAccepted = true;
  reportRefused = false;
  scanFinds = ENCRYPTED;
  Object.keys(mockSettings).forEach((key) => delete mockSettings[key]);
  // reported an hour ago, so only a changed result makes the app report
  Object.assign(mockSettings, {
    [SETTINGS.LAST_RUN_APP_VERSION]: require("../package.json").version,
    [SETTINGS.IS_SPRINTO_APP_CONNECTED]: true,
    [SETTINGS.SPRINTO_APP_BASE_URL]: "https://app.sprinto.com",
    deviceLogLastReportedOn: new Date(Date.now() - 60 * MINUTE),
    scanResult: NOT_ENCRYPTED,
  });
  ipcRenderer.sendSync.mockImplementation((channel) =>
    ({
      "get:app:name": "Dr. Sprinto",
      "get:env:isDev": false,
      "get:env:basePath": require("path").join(__dirname, "practices"),
    }[channel])
  );
  ipcRenderer.invoke.mockImplementation(async (channel) => {
    if (channel === "api:getPolicy") return policyFromSprinto;
    if (channel === "api:reportDevice")
      return { accepted: reportAccepted, refused: reportRefused };
    return undefined;
  });
  jest.spyOn(Stethoscope, "validate").mockImplementation(async () => {
    const device = { deviceId: "device-1" };
    mockSocketHandlers["scan:complete"]({
      result: { data: { policy: { validate: scanFinds }, device } },
    });
    return { device, result: scanFinds, timing: { total: 1 } };
  });
  jest.spyOn(Stethoscope, "getDeviceInfo").mockResolvedValue({ device: {} });
  jest.spyOn(console, "error").mockImplementation(() => {});
  document.head.innerHTML = "<title>Dr. Sprinto</title>";
  root = createRoot(document.createElement("div"));
});

afterEach(() => {
  act(() => root.unmount());
  jest.restoreAllMocks();
  jest.useRealTimers();
});

describe("a report Sprinto didn't accept", () => {
  it("is sent again by the next automatic scan", async () => {
    reportAccepted = false;
    await startApp();
    expect(reports()).toEqual([ENCRYPTED]);

    reportAccepted = true;
    await autoscan();
    expect(reports()).toEqual([ENCRYPTED, ENCRYPTED]);

    // accepted now, and nothing changed since
    await autoscan();
    expect(reports()).toHaveLength(2);
  });

  it("is followed by a report even if the device went back to its last accepted result", async () => {
    reportAccepted = false;
    await startApp();

    // the failed send may still have reached Sprinto
    scanFinds = NOT_ENCRYPTED;
    reportAccepted = true;
    await autoscan();

    expect(reports()).toEqual([ENCRYPTED, NOT_ENCRYPTED]);
  });

  it("is retried after 1, 5 and 10 minutes, then left to the next automatic scan", async () => {
    reportAccepted = false;
    await startApp();

    let sent = 1;
    for (const minutes of [1, 5, 10]) {
      await wait(minutes * MINUTE - 1);
      expect(reports()).toHaveLength(sent);
      await wait(1);
      sent += 1;
      expect(reports()).toHaveLength(sent);
    }
    await wait(60 * MINUTE);
    expect(reports()).toHaveLength(4);

    await autoscan();
    await wait(1 * MINUTE);
    expect(reports()).toHaveLength(6);
  });

  it("stops being retried once Sprinto accepts it", async () => {
    reportAccepted = false;
    await startApp();

    reportAccepted = true;
    await wait(1 * MINUTE);
    await wait(60 * MINUTE);

    expect(reports()).toHaveLength(2);
    expect(calls("api:getPolicy")).toHaveLength(2);
  });

  it("is not retried if Sprinto refused the report itself, only sent by the next automatic scan", async () => {
    reportAccepted = false;
    reportRefused = true;
    await startApp();

    await wait(60 * MINUTE);
    expect(reports()).toHaveLength(1);

    await autoscan();
    expect(reports()).toHaveLength(2);
  });

  it("is not retried while the device has to sign in again", async () => {
    reportAccepted = false;
    await startApp();
    await emit("auth:signInNeeded", { code: "token_revoked", since: 1, notifiedAt: 1 });

    await wait(60 * MINUTE);

    expect(reports()).toHaveLength(1);
  });
});

describe("a policy that couldn't be fetched", () => {
  it("is fetched again after a minute, and the device is checked and reported", async () => {
    policyFromSprinto = null;
    await startApp();
    expect(reports()).toHaveLength(0);

    policyFromSprinto = POLICY;
    await wait(1 * MINUTE);

    expect(reports()).toEqual([ENCRYPTED]);
  });

  it("shares its retries with a report that fails in the same scan", async () => {
    await startApp();
    policyFromSprinto = null;
    reportAccepted = false;
    scanFinds = NOT_ENCRYPTED;
    await autoscan();
    const fetched = calls("api:getPolicy").length;

    // two timers would fetch again at 1 and 5 minutes, one does at 1 and 6
    await wait(1 * MINUTE);
    expect(calls("api:getPolicy")).toHaveLength(fetched + 1);
    await wait(5 * MINUTE - 1);
    expect(calls("api:getPolicy")).toHaveLength(fetched + 1);
    await wait(1);
    expect(calls("api:getPolicy")).toHaveLength(fetched + 2);
  });

  it("starts its retries over at an automatic scan", async () => {
    policyFromSprinto = null;
    await startApp();
    await wait(1 * MINUTE);
    // the second retry is due in 5 minutes; this scan replaces it
    await autoscan();
    const fetched = calls("api:getPolicy").length;

    await wait(1 * MINUTE);
    expect(calls("api:getPolicy")).toHaveLength(fetched + 1);
    await wait(5 * MINUTE - 1);
    expect(calls("api:getPolicy")).toHaveLength(fetched + 1);
  });
});
