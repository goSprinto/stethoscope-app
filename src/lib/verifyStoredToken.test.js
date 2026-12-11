import verifyStoredToken from "./verifyStoredToken";
import { CONNECTION_FAILURE_REASON } from "../constants";

const { REJECTED, UNREACHABLE } = CONNECTION_FAILURE_REASON;
const API_BASE_URL = "https://app.sprinto.com";
const STORED_TOKEN = "stored-token";

const httpError = (status) =>
  Object.assign(new Error(`HTTP error ${status}`), { response: { status } });

const deps = (overrides = {}) => ({
  apiBaseUrl: API_BASE_URL,
  hasToken: () => true,
  readToken: jest.fn(() => STORED_TOKEN),
  getPolicy: jest.fn(async () => ({})),
  log: { error: jest.fn() },
  ...overrides,
});

describe("verifyStoredToken", () => {
  it("checks the saved token against the Sprinto base URL", async () => {
    const d = deps();
    await expect(verifyStoredToken(d)).resolves.toEqual({ ok: true });
    expect(d.getPolicy).toHaveBeenCalledWith(API_BASE_URL, STORED_TOKEN);
  });

  it("reports a 401 from Sprinto as rejected", async () => {
    const d = deps({ getPolicy: async () => { throw httpError(401); } });
    await expect(verifyStoredToken(d)).resolves.toEqual({
      ok: false,
      reason: REJECTED,
      status: 401,
    });
  });

  it("disconnects when there is no saved token, without calling Sprinto", async () => {
    const d = deps({ hasToken: () => false });
    await expect(verifyStoredToken(d)).resolves.toEqual({ ok: false, reason: REJECTED });
    expect(d.readToken).not.toHaveBeenCalled();
    expect(d.getPolicy).not.toHaveBeenCalled();
  });

  it("treats a 403 as unreachable, since Sprinto itself never sends one", async () => {
    const d = deps({ getPolicy: async () => { throw httpError(403); } });
    const result = await verifyStoredToken(d);
    expect(result.ok).toBe(false);
    expect(result.reason).toBe(UNREACHABLE);
    expect(result.status).toBe(403);
  });

  it.each([
    ["a server error", httpError(500)],
    ["a network error", new TypeError("fetch failed")],
  ])("treats %s as unreachable", async (_, err) => {
    const d = deps({ getPolicy: async () => { throw err; } });
    const result = await verifyStoredToken(d);
    expect(result.reason).toBe(UNREACHABLE);
  });

  it("treats a saved token that can't be decrypted as unreachable", async () => {
    const d = deps({
      readToken: jest.fn(() => {
        throw new Error("Error while decrypting the ciphertext provided to safeStorage.decryptString.");
      }),
    });
    await expect(verifyStoredToken(d)).resolves.toEqual({ ok: false, reason: UNREACHABLE });
    expect(d.getPolicy).not.toHaveBeenCalled();
    expect(d.log.error).toHaveBeenCalled();
  });

  it("treats a refused base URL as unreachable without reading the token", async () => {
    const d = deps({ apiBaseUrl: null });
    await expect(verifyStoredToken(d)).resolves.toEqual({ ok: false, reason: UNREACHABLE });
    expect(d.readToken).not.toHaveBeenCalled();
    expect(d.getPolicy).not.toHaveBeenCalled();
  });
});
