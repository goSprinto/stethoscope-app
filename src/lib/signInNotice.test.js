import createSignInNotice from "./signInNotice";
import { SETTINGS, AUTH_REFUSAL_CODE } from "../constants";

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

const httpError = (status, data) =>
  Object.assign(new Error(`Request failed with status code ${status}`), {
    response: { status, data },
  });

const refusedWith = (code) =>
  httpError(401, { success: false, error: { message: "Invalid request for unknown device", code } });

const setup = (initial) => {
  const settings = memoryStore(initial);
  const effects = {
    settings,
    log: { warn: jest.fn(), error: jest.fn() },
    showState: jest.fn(),
    openWindow: jest.fn(),
    showNotification: jest.fn(),
  };
  return { ...effects, notice: createSignInNotice(effects) };
};

describe("createSignInNotice", () => {
  describe("watch", () => {
    it("returns what the call returns and clears an earlier refusal", async () => {
      const { notice, settings, showState } = setup({
        [SETTINGS.SIGN_IN_NEEDED]: { code: AUTH_REFUSAL_CODE.TOKEN_REVOKED, since: 1, notifiedAt: 1 },
      });

      await expect(notice.watch(async () => "policy")).resolves.toBe("policy");

      expect(settings.data[SETTINGS.SIGN_IN_NEEDED]).toBeUndefined();
      expect(showState).toHaveBeenCalledWith(null);
    });

    it("on a 401 shows the panel, opens the window, notifies, logs the code, and rethrows", async () => {
      const { notice, settings, showState, openWindow, showNotification, log } = setup();
      const err = refusedWith(AUTH_REFUSAL_CODE.TOKEN_REVOKED);

      await expect(notice.watch(() => Promise.reject(err))).rejects.toBe(err);

      const saved = settings.data[SETTINGS.SIGN_IN_NEEDED];
      expect(saved.code).toBe(AUTH_REFUSAL_CODE.TOKEN_REVOKED);
      expect(showState).toHaveBeenCalledWith(saved);
      expect(openWindow).toHaveBeenCalledTimes(1);
      expect(showNotification).toHaveBeenCalledWith(
        "This device is no longer connected to Sprinto. Sign in again to resume reporting."
      );
      expect(log.warn).toHaveBeenCalledWith("Sprinto refused the saved token (token_revoked)");
    });

    it("stays quiet when the same refusal comes again", async () => {
      const { notice, showState, openWindow, showNotification } = setup();
      const call = () => Promise.reject(refusedWith(AUTH_REFUSAL_CODE.TOKEN_REVOKED));
      await notice.watch(call).catch(() => {});
      jest.clearAllMocks();

      await notice.watch(call).catch(() => {});

      expect(showState).not.toHaveBeenCalled();
      expect(openWindow).not.toHaveBeenCalled();
      expect(showNotification).not.toHaveBeenCalled();
    });

    it("an admin-only reason notifies without opening the window", async () => {
      const { notice, openWindow, showNotification } = setup();

      await notice.watch(() => Promise.reject(refusedWith(AUTH_REFUSAL_CODE.USER_INACTIVE))).catch(() => {});

      expect(openWindow).not.toHaveBeenCalled();
      expect(showNotification).toHaveBeenCalledTimes(1);
    });

    it("leaves the state alone when Sprinto can't be reached", async () => {
      const { notice, settings, showState, showNotification } = setup();
      const offline = Object.assign(new Error("getaddrinfo ENOTFOUND"), { code: "ENOTFOUND" });

      await expect(notice.watch(() => Promise.reject(offline))).rejects.toBe(offline);
      await notice.watch(() => Promise.reject(httpError(503, "Service Unavailable"))).catch(() => {});

      expect(settings.data[SETTINGS.SIGN_IN_NEEDED]).toBeUndefined();
      expect(showState).not.toHaveBeenCalled();
      expect(showNotification).not.toHaveBeenCalled();
    });
  });

  describe("forget", () => {
    it("clears a saved refusal and updates the panel", () => {
      const { notice, settings, showState } = setup({
        [SETTINGS.SIGN_IN_NEEDED]: { code: AUTH_REFUSAL_CODE.TOKEN_REVOKED, since: 1, notifiedAt: 1 },
      });

      notice.forget();

      expect(settings.data[SETTINGS.SIGN_IN_NEEDED]).toBeUndefined();
      expect(showState).toHaveBeenCalledWith(null);
    });

    it("does nothing when nothing is saved", () => {
      const { notice, showState } = setup();

      notice.forget();

      expect(showState).not.toHaveBeenCalled();
    });
  });

  it("never throws: a broken store is logged", () => {
    const log = { warn: jest.fn(), error: jest.fn() };
    const broken = createSignInNotice({
      settings: {
        get: () => {
          throw new Error("store unreadable");
        },
      },
      log,
      showState: jest.fn(),
      openWindow: jest.fn(),
      showNotification: jest.fn(),
    });

    expect(() => broken.note({ ok: false, status: 401, code: "token_revoked" })).not.toThrow();
    expect(() => broken.forget()).not.toThrow();
    expect(log.error).toHaveBeenCalledWith("sign-in state: store unreadable");
  });
});
