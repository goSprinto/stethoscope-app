import { RENDERER_SETTINGS, readSetting, writeSetting } from "./rendererSettings";

const makeStore = (data = {}) => ({
  get: jest.fn((key, fallback) => (key in data ? data[key] : fallback)),
  set: jest.fn((key, value) => (data[key] = value)),
  delete: jest.fn((key) => delete data[key]),
});

describe("settings the app window may use", () => {
  test.each(["autoLaunch", "disableAutomaticScanning", "userHasLaunchedApp", "__proto__", ""])(
    "reads nothing for %s",
    (key) => {
      const store = makeStore({ [key]: "secret" });
      expect(readSetting(store, key)).toBeUndefined();
      expect(store.get).not.toHaveBeenCalled();
    }
  );

  test.each(["autoLaunch", "disableAutomaticScanning", "userHasLaunchedApp"])("writes nothing for %s", (key) => {
    const store = makeStore();
    expect(writeSetting(store, key, true)).toBe(false);
    expect(store.set).not.toHaveBeenCalled();
  });

  test.each(RENDERER_SETTINGS)("reads %s with its fallback", (key) => {
    expect(readSetting(makeStore(), key, "fallback")).toBe("fallback");
  });

  test("stores a value the page owns", () => {
    const store = makeStore();
    expect(writeSetting(store, "recentHang", 2)).toBe(true);
    expect(store.set).toHaveBeenCalledWith("recentHang", 2);
  });

  test.each([
    ["isSprintoAppConnected", "yes"],
    ["recentHang", -1],
    ["recentHang", "1"],
    ["firstName", { a: 1 }],
    ["firstName", "x".repeat(101)],
  ])("refuses %s = %p", (key, value) => {
    const store = makeStore();
    expect(writeSetting(store, key, value)).toBe(false);
    expect(store.set).not.toHaveBeenCalled();
  });

  // the device token is sent to this host (V8-2208)
  test.each([
    "https://evil.example",
    "https://app.sprinto.com.evil.tld",
    "http://app.sprinto.com",
    "https://app.sprinto.com/path",
    "not a url",
    null,
  ])("refuses the API base URL %p", (value) => {
    const store = makeStore();
    expect(writeSetting(store, "sprintoAPPBaseUrl", value)).toBe(false);
    expect(store.set).not.toHaveBeenCalled();
  });

  test("stores a Sprinto regional host, and the dev server only in development", () => {
    const store = makeStore();
    expect(writeSetting(store, "sprintoAPPBaseUrl", "https://eu.sprinto.com")).toBe(true);
    expect(writeSetting(store, "sprintoAPPBaseUrl", "http://localhost:5000")).toBe(false);
    expect(writeSetting(store, "sprintoAPPBaseUrl", "http://localhost:5000", { isDev: true })).toBe(true);
  });

  test("undefined clears the key, which the store would throw on", () => {
    const store = makeStore({ scanResult: { a: 1 } });
    expect(writeSetting(store, "scanResult", undefined)).toBe(true);
    expect(store.delete).toHaveBeenCalledWith("scanResult");
    expect(store.set).not.toHaveBeenCalled();
  });

  test("refuses a value too large for the settings file, or one that cannot be stored", () => {
    const store = makeStore();
    expect(writeSetting(store, "scanResult", "x".repeat(200 * 1000))).toBe(false);
    const loop = {};
    loop.self = loop;
    expect(writeSetting(store, "scanResult", loop)).toBe(false);
    expect(store.set).not.toHaveBeenCalled();
  });
});
