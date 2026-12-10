import {
  noteAppVersion,
  checkConnectionAfterUpdate,
} from "./connectionAfterUpdate";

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

const connectedOn = (version) =>
  memoryStore({ drSprintoAppVersion: version, isSprintoAppConnected: true });

describe("noteAppVersion", () => {
  it("keeps a connected device connected when the version changes", () => {
    const settings = connectedOn("4.0.8");
    noteAppVersion(settings, "4.0.9");
    expect(settings.data.isSprintoAppConnected).toBe(true);
    expect(settings.data.drSprintoAppVersion).toBe("4.0.9");
    expect(settings.data.connectionCheckPending).toBe(true);
  });

  it("asks for no check when the version is unchanged", () => {
    const settings = connectedOn("4.0.9");
    noteAppVersion(settings, "4.0.9");
    expect(settings.data.connectionCheckPending).toBeUndefined();
  });

  it("asks for no check on a device that isn't connected", () => {
    const settings = memoryStore({ drSprintoAppVersion: "4.0.8" });
    noteAppVersion(settings, "4.0.9");
    expect(settings.data.drSprintoAppVersion).toBe("4.0.9");
    expect(settings.data.connectionCheckPending).toBeUndefined();
  });
});

describe("checkConnectionAfterUpdate", () => {
  const afterUpdate = () => {
    const settings = connectedOn("4.0.8");
    noteAppVersion(settings, "4.0.9");
    return settings;
  };

  it("stays connected and stops checking when Sprinto accepts the token", async () => {
    const settings = afterUpdate();
    const verify = jest.fn(async () => ({ ok: true }));
    await expect(checkConnectionAfterUpdate(settings, verify)).resolves.toBe(true);
    expect(settings.data.isSprintoAppConnected).toBe(true);

    await checkConnectionAfterUpdate(settings, verify);
    expect(verify).toHaveBeenCalledTimes(1);
  });

  it("disconnects when Sprinto rejects the token", async () => {
    const settings = afterUpdate();
    const verify = async () => ({ ok: false, reason: "rejected", status: 401 });
    await expect(checkConnectionAfterUpdate(settings, verify)).resolves.toBe(false);
    expect(settings.data.isSprintoAppConnected).toBe(false);
    expect(settings.data.connectionCheckPending).toBeUndefined();
  });

  it("stays connected and checks again on the next scan when Sprinto is unreachable", async () => {
    const settings = afterUpdate();
    const verify = jest
      .fn()
      .mockResolvedValueOnce({ ok: false, reason: "unreachable" })
      .mockResolvedValueOnce({ ok: true });

    await expect(checkConnectionAfterUpdate(settings, verify)).resolves.toBe(true);
    expect(settings.data.isSprintoAppConnected).toBe(true);
    expect(settings.data.connectionCheckPending).toBe(true);

    await expect(checkConnectionAfterUpdate(settings, verify)).resolves.toBe(true);
    expect(verify).toHaveBeenCalledTimes(2);
    expect(settings.data.connectionCheckPending).toBeUndefined();
  });

  it("stays connected and checks again when the check itself fails", async () => {
    const settings = afterUpdate();
    const verify = async () => {
      throw new Error("No handler registered for 'auth:verifyStoredToken'");
    };
    await expect(checkConnectionAfterUpdate(settings, verify)).resolves.toBe(true);
    expect(settings.data.isSprintoAppConnected).toBe(true);
    expect(settings.data.connectionCheckPending).toBe(true);
  });

  it("doesn't call Sprinto when no check is pending", async () => {
    const verify = jest.fn();
    await expect(checkConnectionAfterUpdate(connectedOn("4.0.9"), verify)).resolves.toBe(true);
    await expect(checkConnectionAfterUpdate(memoryStore(), verify)).resolves.toBe(false);
    expect(verify).not.toHaveBeenCalled();
  });
});
