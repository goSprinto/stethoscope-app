import { updateSignInNeeded, getSignInNeeded } from "./signInState";
import { SETTINGS, AUTH_REFUSAL_CODE, CONNECTION_FAILURE_REASON } from "../constants";

const { REJECTED, UNREACHABLE } = CONNECTION_FAILURE_REASON;
const HOUR_MS = 60 * 60 * 1000;
const START = Date.UTC(2026, 11, 10, 9);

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

const refused = (code) => ({ ok: false, reason: REJECTED, status: 401, code });
const ACCEPTED = { ok: true };

describe("updateSignInNeeded", () => {
  describe("a token Sprinto refused (revoked)", () => {
    const revoked = refused(AUTH_REFUSAL_CODE.TOKEN_REVOKED);

    it("starts asking to sign in again: notifies and opens the window", () => {
      const settings = memoryStore();
      expect(updateSignInNeeded(settings, revoked, START)).toEqual({
        signInNeeded: { code: "token_revoked", since: START, notifiedAt: START },
        notify: true,
        openWindow: true,
      });
      expect(settings.data[SETTINGS.SIGN_IN_NEEDED].code).toBe("token_revoked");
    });

    it("stays quiet on the scans that follow the same day", () => {
      const settings = memoryStore();
      updateSignInNeeded(settings, revoked, START);
      expect(updateSignInNeeded(settings, revoked, START + 5 * 60 * 1000)).toBeNull();
      expect(updateSignInNeeded(settings, revoked, START + 23 * HOUR_MS)).toBeNull();
    });

    it("notifies again after a day, without opening the window again", () => {
      const settings = memoryStore();
      updateSignInNeeded(settings, revoked, START);
      expect(updateSignInNeeded(settings, revoked, START + 24 * HOUR_MS)).toEqual({
        signInNeeded: { code: "token_revoked", since: START, notifiedAt: START + 24 * HOUR_MS },
        notify: true,
        openWindow: false,
      });
    });
  });

  describe("a reason only an admin can fix (offboarded)", () => {
    const offboarded = refused(AUTH_REFUSAL_CODE.USER_INACTIVE);

    it("notifies once and doesn't open the window", () => {
      const settings = memoryStore();
      expect(updateSignInNeeded(settings, offboarded, START)).toMatchObject({ notify: true, openWindow: false });
    });

    it("never notifies again for the same reason", () => {
      const settings = memoryStore();
      updateSignInNeeded(settings, offboarded, START);
      expect(updateSignInNeeded(settings, offboarded, START + 30 * 24 * HOUR_MS)).toBeNull();
    });
  });

  it("treats a new refusal code as a new episode", () => {
    const settings = memoryStore();
    updateSignInNeeded(settings, refused(AUTH_REFUSAL_CODE.USER_INACTIVE), START);
    expect(updateSignInNeeded(settings, refused(AUTH_REFUSAL_CODE.TOKEN_REVOKED), START + HOUR_MS)).toEqual({
      signInNeeded: { code: "token_revoked", since: START + HOUR_MS, notifiedAt: START + HOUR_MS },
      notify: true,
      openWindow: true,
    });
  });

  it("asks to sign in again when an older server sends no code", () => {
    const settings = memoryStore();
    expect(updateSignInNeeded(settings, { ok: false, reason: REJECTED, status: 401 }, START)).toEqual({
      signInNeeded: { code: null, since: START, notifiedAt: START },
      notify: true,
      openWindow: true,
    });
  });

  it("clears once Sprinto accepts the token again", () => {
    const settings = memoryStore();
    updateSignInNeeded(settings, refused(AUTH_REFUSAL_CODE.ORG_DEACTIVATED), START);
    expect(updateSignInNeeded(settings, ACCEPTED, START + HOUR_MS)).toEqual({
      signInNeeded: null,
      notify: false,
      openWindow: false,
    });
    expect(getSignInNeeded(settings)).toBeNull();
  });

  it("does nothing when Sprinto accepts a token that was never refused", () => {
    expect(updateSignInNeeded(memoryStore(), ACCEPTED, START)).toBeNull();
  });

  it.each([
    ["a 503 asking to retry", { ok: false, reason: UNREACHABLE, status: 503 }],
    ["a network error", { ok: false, reason: UNREACHABLE }],
    ["a 403 from a proxy in between", { ok: false, reason: REJECTED, status: 403 }],
    ["a missing saved token", { ok: false, reason: REJECTED }],
  ])("ignores %s, keeping any earlier state", (_, outcome) => {
    const settings = memoryStore();
    expect(updateSignInNeeded(settings, outcome, START)).toBeNull();
    expect(getSignInNeeded(settings)).toBeNull();

    updateSignInNeeded(settings, refused(AUTH_REFUSAL_CODE.TOKEN_REVOKED), START);
    expect(updateSignInNeeded(settings, outcome, START + 25 * HOUR_MS)).toBeNull();
    expect(getSignInNeeded(settings).code).toBe("token_revoked");
  });
});
