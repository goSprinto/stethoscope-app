import os from "os";
import fs from "fs";
import path from "path";
import { canProtectToken } from "./canProtectToken";
import { removeLegacyCredentials, LEGACY_AUTH_FILE } from "./legacyCredentials";
import { checkStoredSession } from "./sessionCheck";
import { tightenPermissions } from "./ownerOnly";
import { sprintoApiBaseUrl } from "./originCheck";
import config from "../config.json";

const log = { warn: jest.fn(), error: jest.fn(), info: jest.fn() };
const makeSettings = (data = {}) => ({
  get: (key) => data[key],
  set: (key, value) => (data[key] = value),
  delete: (key) => delete data[key],
  data,
});

describe("no key is shipped with the app (V8-2472, V8-2594, V8-2595)", () => {
  test("config.json has no encryption key", () => {
    expect(Object.keys(config).filter((k) => /key|secret|password/i.test(k))).toEqual([]);
  });

  test("AuthService does not read one", () => {
    const source = fs.readFileSync(path.join(__dirname, "../services/AuthService.js"), "utf8");
    expect(source).not.toMatch(/encryptionKey/);
  });
});

describe("canProtectToken", () => {
  const storage = (available, backend) => ({
    isEncryptionAvailable: () => available,
    getSelectedStorageBackend: backend ? () => backend : undefined,
  });

  test("true with an OS key store", () => {
    expect(canProtectToken(storage(true))).toBe(true);
    expect(canProtectToken(storage(true, "gnome_libsecret"))).toBe(true);
    expect(canProtectToken(storage(true, "kwallet5"))).toBe(true);
  });

  test("false when encryption is unavailable", () => {
    expect(canProtectToken(storage(false))).toBe(false);
  });

  test("false for the Linux fallback with a fixed key", () => {
    expect(canProtectToken(storage(true, "basic_text"))).toBe(false);
  });
});

describe("removeLegacyCredentials", () => {
  let dir;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "drs-"));
  });

  test("removes the old file and disconnects the device", () => {
    fs.writeFileSync(path.join(dir, LEGACY_AUTH_FILE), "encrypted-with-the-shipped-key");
    const endSession = jest.fn();
    expect(removeLegacyCredentials({ userDataPath: dir, fs, endSession, log })).toBe(true);
    expect(fs.existsSync(path.join(dir, LEGACY_AUTH_FILE))).toBe(false);
    expect(endSession).toHaveBeenCalledTimes(1);
  });

  test("does nothing when there is no old file", () => {
    const endSession = jest.fn();
    expect(removeLegacyCredentials({ userDataPath: dir, fs, endSession, log })).toBe(false);
    expect(endSession).not.toHaveBeenCalled();
  });

  test("keeps the session when the old file cannot be removed", () => {
    const endSession = jest.fn();
    const stubFs = { existsSync: () => true, unlinkSync: () => { throw new Error("EPERM"); } };
    expect(removeLegacyCredentials({ userDataPath: dir, fs: stubFs, endSession, log })).toBe(false);
    expect(endSession).not.toHaveBeenCalled();
  });
});

describe("checkStoredSession (V8-2587)", () => {
  const run = (data, { token = "tok", result = { ok: true }, platform = "darwin", tokenAfter = token } = {}) => {
    const settings = makeSettings(data);
    const endSession = jest.fn();
    let calls = 0;
    const verifyConnection = jest.fn(async () => result);
    return checkStoredSession({
      settings,
      platform,
      // the token as read before the check, then as read after it
      getToken: () => (calls++ === 0 ? token : tokenAfter),
      getPolicy: jest.fn(),
      verifyConnection,
      endSession,
      log,
      sprintoApiBaseUrl,
    }).then((outcome) => ({ outcome, endSession, verifyConnection }));
  };
  const connected = { isSprintoAppConnected: true, sprintoAPPBaseUrl: "https://app.sprinto.com" };

  test("does nothing when the device is not connected", async () => {
    const r = await run({ isSprintoAppConnected: false });
    expect(r.outcome).toBe("none");
    expect(r.verifyConnection).not.toHaveBeenCalled();
  });

  test("keeps a session Sprinto accepts", async () => {
    const r = await run(connected);
    expect(r.outcome).toBe("valid");
    expect(r.endSession).not.toHaveBeenCalled();
  });

  test("ends a session when the token is missing or cannot be decrypted", async () => {
    const r = await run(connected, { token: null });
    expect(r.outcome).toBe("ended");
    expect(r.endSession).toHaveBeenCalled();
    expect(r.verifyConnection).not.toHaveBeenCalled();
  });

  test("ends a session whose API host is not a Sprinto host (an injected setting)", async () => {
    const r = await run({ isSprintoAppConnected: true, sprintoAPPBaseUrl: "https://evil.example" });
    expect(r.outcome).toBe("ended");
    expect(r.verifyConnection).not.toHaveBeenCalled();
  });

  test("ends a session Sprinto rejects", async () => {
    const r = await run(connected, { result: { ok: false, reason: "rejected", status: 401 } });
    expect(r.outcome).toBe("ended");
    expect(r.endSession).toHaveBeenCalled();
  });

  test("a 403 (a proxy or firewall can send one) does not sign the user out", async () => {
    const r = await run(connected, { result: { ok: false, reason: "rejected", status: 403 } });
    expect(r.outcome).toBe("unchecked");
    expect(r.endSession).not.toHaveBeenCalled();
  });

  test("a rejection of the old token does not end a session the user has since renewed", async () => {
    const r = await run(connected, { result: { ok: false, reason: "rejected" }, tokenAfter: "new-token" });
    expect(r.outcome).toBe("valid");
    expect(r.endSession).not.toHaveBeenCalled();
  });

  test("on Linux an unreadable token (keyring still locked at login) is not a sign-out", async () => {
    const r = await run(connected, { token: null, platform: "linux" });
    expect(r.outcome).toBe("unchecked");
    expect(r.endSession).not.toHaveBeenCalled();
  });

  test("keeps the session when Sprinto cannot be reached", async () => {
    const r = await run(connected, { result: { ok: false, reason: "unreachable" } });
    expect(r.outcome).toBe("unchecked");
    expect(r.endSession).not.toHaveBeenCalled();
  });
});

describe("tightenPermissions (V8-2588)", () => {
  const mode = (p) => fs.statSync(p).mode & 0o777;

  test("makes the folder's files and the folder owner-only, and leaves sub-folders' contents", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "drs-"));
    const file = path.join(dir, "settings.json");
    fs.writeFileSync(file, "{}");
    fs.chmodSync(file, 0o666);
    fs.chmodSync(dir, 0o777);
    fs.mkdirSync(path.join(dir, "Cache"));
    const inner = path.join(dir, "Cache", "data");
    fs.writeFileSync(inner, "x");
    fs.chmodSync(inner, 0o644);

    const changed = tightenPermissions(dir, { fs, platform: "linux", log });

    expect(mode(file)).toBe(0o600);
    expect(mode(dir)).toBe(0o700);
    expect(mode(inner)).toBe(0o644);
    expect(changed).toBeGreaterThanOrEqual(2);
  });

  test("does not touch what a symlink points to", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "drs-"));
    const outside = path.join(os.tmpdir(), `drs-outside-${process.pid}`);
    fs.writeFileSync(outside, "x");
    fs.chmodSync(outside, 0o644);
    fs.symlinkSync(outside, path.join(dir, "link"));
    tightenPermissions(dir, { fs, platform: "linux", log });
    expect(mode(outside)).toBe(0o644);
  });

  test("does nothing on Windows", () => {
    const stubFs = { statSync: jest.fn(), chmodSync: jest.fn(), readdirSync: jest.fn() };
    expect(tightenPermissions("C:\\x", { fs: stubFs, platform: "win32", log })).toBe(0);
    expect(stubFs.chmodSync).not.toHaveBeenCalled();
  });
});

describe("one routine ends a session (V8-2586)", () => {
  const start = fs.readFileSync(path.join(__dirname, "../start.js"), "utf8");
  const body = start.slice(start.indexOf("function endSession()"), start.indexOf("function prepareDataFolder"));

  test("clears the token, the connection, the host, and what the last session left", () => {
    expect(body).toContain("AuthService.logout()");
    expect(body).toContain('"isSprintoAppConnected", false');
    expect(body).toContain("sprintoAPPBaseUrl");
    expect(body).not.toMatch(/delete\("sprintoAPPBaseUrl"\)/);
    ["deviceLogLastReportedOn", "scanResult", "policyLastSyncedOn"].forEach((key) => expect(body).toContain(key));
  });

  test("logout, a rejected token and the upgrade all use it", () => {
    expect(start).toMatch(/ipcMain\.on\("auth:logout"[\s\S]*?endSession\(\);/);
    expect(start).toMatch(/checkStoredSession\([\s\S]*?\bendSession,/);
    expect(start).toMatch(/removeLegacyCredentials\(\{[^}]*endSession/);
  });
});

describe("the app's own calls to the local API carry the launch secret (V8-2582)", () => {
  const mainSrc = fs.readFileSync(path.join(__dirname, "../start.js"), "utf8");
  const menu = fs.readFileSync(path.join(__dirname, "../Menu.js"), "utf8");

  test("the window's requests get it in the main process, only for the app page, and a header from the page is dropped", () => {
    const hook = mainSrc.slice(mainSrc.indexOf("onBeforeSendHeaders"), mainSrc.indexOf("onHeadersReceived"));
    expect(hook).toContain("requestHeaders[APP_TOKEN_HEADER] = getAppToken()");
    expect(hook).toContain("isAppPageUrl(sender.getURL(), BASE_URL)");
    expect(hook).toMatch(/toLowerCase\(\) === APP_TOKEN_HEADER[\s\S]*delete requestHeaders/);
  });

  test("the menu's Copy Debug Info and Disconnect send it too", () => {
    expect(menu.match(/\[APP_TOKEN_HEADER\]: getAppToken\(\)/g)).toHaveLength(2);
  });
});
