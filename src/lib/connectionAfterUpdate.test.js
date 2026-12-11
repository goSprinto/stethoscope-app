import {
  updateLastRunAppVersion,
  checkConnectionAfterUpdate,
} from "./connectionAfterUpdate";
import { SETTINGS, CONNECTION_FAILURE_REASON } from "../constants";

const {
  LAST_RUN_APP_VERSION,
  IS_SPRINTO_APP_CONNECTED,
  CONNECTION_CHECK_PENDING,
} = SETTINGS;

const PREVIOUS_APP_VERSION = "4.0.8";
const CURRENT_APP_VERSION = "4.0.9";

// the electron-store calls these use
const memoryStore = (initial = {}) => {
  const data = { ...initial };
  return {
    data,
    get: (key, fallback) => (key in data ? data[key] : fallback),
    set: (key, value) => {
      data[key] = value;
    },
    delete: (key) => {
      delete data[key];
    },
  };
};

const connectedAfterRunning = (lastRunAppVersion) =>
  memoryStore({
    [LAST_RUN_APP_VERSION]: lastRunAppVersion,
    [IS_SPRINTO_APP_CONNECTED]: true,
  });

describe("updateLastRunAppVersion", () => {
  it("keeps a connected device connected when the version changes", () => {
    const settings = connectedAfterRunning(PREVIOUS_APP_VERSION);
    updateLastRunAppVersion(settings, CURRENT_APP_VERSION);
    expect(settings.data[IS_SPRINTO_APP_CONNECTED]).toBe(true);
    expect(settings.data[LAST_RUN_APP_VERSION]).toBe(CURRENT_APP_VERSION);
    expect(settings.data[CONNECTION_CHECK_PENDING]).toBe(true);
  });

  it("asks for no check when the version is unchanged", () => {
    const settings = connectedAfterRunning(CURRENT_APP_VERSION);
    updateLastRunAppVersion(settings, CURRENT_APP_VERSION);
    expect(settings.data[CONNECTION_CHECK_PENDING]).toBeUndefined();
  });

  it("asks for no check on a device that isn't connected", () => {
    const settings = memoryStore({ [LAST_RUN_APP_VERSION]: PREVIOUS_APP_VERSION });
    updateLastRunAppVersion(settings, CURRENT_APP_VERSION);
    expect(settings.data[LAST_RUN_APP_VERSION]).toBe(CURRENT_APP_VERSION);
    expect(settings.data[CONNECTION_CHECK_PENDING]).toBeUndefined();
  });
});

describe("checkConnectionAfterUpdate", () => {
  const afterUpdate = () => {
    const settings = connectedAfterRunning(PREVIOUS_APP_VERSION);
    updateLastRunAppVersion(settings, CURRENT_APP_VERSION);
    return settings;
  };

  it("stays connected and stops checking when Sprinto accepts the token", async () => {
    const settings = afterUpdate();
    const verifyStoredToken = jest.fn(async () => ({ ok: true }));
    await expect(checkConnectionAfterUpdate(settings, verifyStoredToken)).resolves.toBe(true);
    expect(settings.data[IS_SPRINTO_APP_CONNECTED]).toBe(true);

    await checkConnectionAfterUpdate(settings, verifyStoredToken);
    expect(verifyStoredToken).toHaveBeenCalledTimes(1);
  });

  it("stays connected and stops checking when Sprinto answers 401, so the user can sign in again", async () => {
    const settings = afterUpdate();
    const verifyStoredToken = async () => ({ ok: false, reason: CONNECTION_FAILURE_REASON.REJECTED, status: 401 });
    await expect(checkConnectionAfterUpdate(settings, verifyStoredToken)).resolves.toBe(true);
    expect(settings.data[IS_SPRINTO_APP_CONNECTED]).toBe(true);
    expect(settings.data[CONNECTION_CHECK_PENDING]).toBeUndefined();
  });

  it("disconnects when there is no saved token", async () => {
    const settings = afterUpdate();
    const verifyStoredToken = async () => ({ ok: false, reason: CONNECTION_FAILURE_REASON.REJECTED });
    await expect(checkConnectionAfterUpdate(settings, verifyStoredToken)).resolves.toBe(false);
    expect(settings.data[IS_SPRINTO_APP_CONNECTED]).toBe(false);
    expect(settings.data[CONNECTION_CHECK_PENDING]).toBeUndefined();
  });

  it("stays connected and checks again on the next scan when Sprinto is unreachable", async () => {
    const settings = afterUpdate();
    const verifyStoredToken = jest
      .fn()
      .mockResolvedValueOnce({ ok: false, reason: CONNECTION_FAILURE_REASON.UNREACHABLE })
      .mockResolvedValueOnce({ ok: true });

    await expect(checkConnectionAfterUpdate(settings, verifyStoredToken)).resolves.toBe(true);
    expect(settings.data[IS_SPRINTO_APP_CONNECTED]).toBe(true);
    expect(settings.data[CONNECTION_CHECK_PENDING]).toBe(true);

    await expect(checkConnectionAfterUpdate(settings, verifyStoredToken)).resolves.toBe(true);
    expect(verifyStoredToken).toHaveBeenCalledTimes(2);
    expect(settings.data[CONNECTION_CHECK_PENDING]).toBeUndefined();
  });

  it("stays connected and checks again when the check itself fails", async () => {
    const settings = afterUpdate();
    const verifyStoredToken = async () => {
      throw new Error("No handler registered for 'auth:verifyStoredToken'");
    };
    await expect(checkConnectionAfterUpdate(settings, verifyStoredToken)).resolves.toBe(true);
    expect(settings.data[IS_SPRINTO_APP_CONNECTED]).toBe(true);
    expect(settings.data[CONNECTION_CHECK_PENDING]).toBe(true);
  });

  it("doesn't call Sprinto when no check is pending", async () => {
    const verifyStoredToken = jest.fn();
    await expect(
      checkConnectionAfterUpdate(connectedAfterRunning(CURRENT_APP_VERSION), verifyStoredToken)
    ).resolves.toBe(true);
    await expect(checkConnectionAfterUpdate(memoryStore(), verifyStoredToken)).resolves.toBe(false);
    expect(verifyStoredToken).not.toHaveBeenCalled();
  });
});
