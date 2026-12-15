/**
 * @jest-environment node
 */
import { readFileSync } from "fs";
import path from "path";

const exposed = {};
const ipcRenderer = {
  send: jest.fn(),
  sendSync: jest.fn(() => "sync-result"),
  invoke: jest.fn(async () => "invoke-result"),
  on: jest.fn(),
};

// jest only lets a mock factory use variables whose name starts with "mock"
const mockExposed = exposed;
const mockIpc = ipcRenderer;
jest.mock("electron", () => ({
  contextBridge: { exposeInMainWorld: (name, api) => (mockExposed[name] = api) },
  ipcRenderer: mockIpc,
}));

const { CHANNELS, api } = require("./preload");
const startSource = readFileSync(path.join(__dirname, "start.js"), "utf8");
const rendererSources = ["App.js", "Action.js", "ErrorMessage.js", "components/OfflineSprintoApp.js"]
  .map((f) => readFileSync(path.join(__dirname, f), "utf8"))
  .join("\n");

describe("the preload bridge (V8-2481, V8-2598, V8-2599)", () => {
  // react-scripts resets mock implementations before every test
  beforeEach(() => {
    ipcRenderer.sendSync.mockReturnValue("sync-result");
    ipcRenderer.invoke.mockResolvedValue("invoke-result");
  });

  test("is exposed to the page as window.drsprinto", () => {
    expect(exposed.drsprinto).toBe(api);
  });

  test("exposes no Node, fs or electron objects", () => {
    expect(Object.keys(api).sort()).toEqual(
      ["invoke", "log", "on", "platform", "send", "sendSync", "settings"].sort()
    );
  });

  test.each([
    ["send"],
    ["sendSync"],
    ["invoke"],
  ])("%s refuses a channel that is not listed", (kind) => {
    expect(() => api[kind]("app:quit-and-run-anything")).toThrow(/Blocked IPC/);
    expect(ipcRenderer[kind]).not.toHaveBeenCalled();
  });

  test("on refuses a channel that is not listed", () => {
    expect(() => api.on("settings:set", () => {})).toThrow(/Blocked IPC/);
    expect(ipcRenderer.on).not.toHaveBeenCalled();
  });

  test("a listed channel goes through", () => {
    api.send("scan:init");
    expect(ipcRenderer.send).toHaveBeenCalledWith("scan:init");
    expect(api.sendSync("get:app:name")).toBe("sync-result");
  });

  test("the page cannot send on a channel by way of another kind", () => {
    // practices:read is for invoke only; sending it would never be answered
    expect(() => api.send("practices:read")).toThrow(/Blocked IPC/);
    expect(() => api.sendSync("api:getPolicy")).toThrow(/Blocked IPC/);
  });

  test("a listener is given a plain event, not the Electron one", () => {
    const listener = jest.fn();
    api.on("download:progress", listener);
    const wrapped = ipcRenderer.on.mock.calls[0][1];
    wrapped({ sender: "the real sender" }, { percent: 5 });
    expect(listener).toHaveBeenCalledWith({}, { percent: 5 });
  });

  test("settings and log use their own channels", () => {
    api.settings.get("recentHang", 0);
    api.settings.set("recentHang", 1);
    api.log.error(new Error("boom"));
    expect(ipcRenderer.sendSync).toHaveBeenCalledWith("settings:get", "recentHang", 0);
    expect(ipcRenderer.sendSync).toHaveBeenCalledWith("settings:set", "recentHang", 1);
    expect(ipcRenderer.send.mock.calls[0][0]).toBe("log:write");
    expect(ipcRenderer.send.mock.calls[0][1]).toBe("error");
    expect(typeof ipcRenderer.send.mock.calls[0][2][0]).toBe("string");
  });

  // the lists above and the handlers in start.js must say the same
  // app:loaded is sent by the page and has no listener; it is a no-op
  test.each(["send", "sendSync"])("every %s channel has a handler in start.js", (kind) => {
    CHANNELS[kind]
      .filter((channel) => channel !== "app:loaded")
      .forEach((channel) =>
        expect(startSource).toMatch(new RegExp(`ipcMain\\.on\\(\\s*"${channel}"`))
      );
  });

  test("every invoke channel has a handler in start.js", () => {
    CHANNELS.invoke.forEach((channel) =>
      expect(startSource).toMatch(new RegExp(`ipcMain\\.handle\\(\\s*"${channel}"`))
    );
  });

  test("the page uses only listed channels", () => {
    const used = [...rendererSources.matchAll(/ipcRenderer\.(send|sendSync|invoke|on)\(\s*"([^"]+)"/g)];
    expect(used.length).toBeGreaterThan(10);
    used.forEach(([, kind, channel]) => expect(CHANNELS[kind]).toContain(channel));
  });
});

describe("the window's security settings", () => {
  test.each([
    ["nodeIntegration: false"],
    ["contextIsolation: true"],
    ["sandbox: true"],
    ["webSecurity: true"],
    ["webviewTag: false"],
  ])("windowPrefs has %s", (setting) => {
    const prefs = startSource.slice(startSource.indexOf("const windowPrefs"), startSource.indexOf("// use build/ assets"));
    expect(prefs).toContain(setting);
  });

  test("the page no longer asks for Node or the remote module", () => {
    expect(startSource).not.toMatch(/remoteMain|@electron\/remote/);
    const all = ["App.js", "Action.js", "ErrorBoundary.js", "ErrorMessage.js", "components/OfflineSprintoApp.js", "lib/Stethoscope.js"]
      .map((f) => readFileSync(path.join(__dirname, f), "utf8"))
      .join("\n");
    expect(all).not.toMatch(/window\.require/);
  });
});
