import {
  ASSIST_EXTENSION_ORIGIN,
  createAssistSignInHandler,
  createRateLimiter,
  parseAssistRequest,
  requestAssistAuthorizationCode,
} from "./assistSignIn";

const BODY = {
  clientId: "spo_sprinto_assist_extension_Oq_BNVV6YKVDe1BM",
  codeChallenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
  clientInstanceId: "0f4a5c1e-8b2d-4e6f-a1b3-c5d7e9f0a2b4",
  orgPk: "5f0c2d8e-1b7a-4c3e-9f21-0a9b8c7d6e5f",
};

// defaults in the body: babel-preset-minify's name mangler crashes on a parameter default naming a module binding
const buildReq = (options = {}) => {
  const { host, origin, body, remotePort } = { host: "127.0.0.1:37370", origin: ASSIST_EXTENSION_ORIGIN, body: BODY, remotePort: 50123, ...options };
  const headers = { host, origin };
  return { get: (name) => headers[name.toLowerCase()], body, socket: { remotePort } };
};

const buildRes = () => {
  const res = { headers: {} };
  res.status = jest.fn(() => res);
  res.json = jest.fn(() => res);
  res.set = jest.fn((name, value) => {
    res.headers[name] = value;
    return res;
  });
  return res;
};

const setup = ({ caller = { ok: true }, result = { outcome: "issued", code: "spo_code_secret", baseUrl: "https://app.sprinto.com" }, limiter } = {}) => {
  const checkCaller = jest.fn().mockResolvedValue(caller);
  const getAuthorizationCode = jest.fn().mockResolvedValue(result);
  const log = { info: jest.fn(), warn: jest.fn() };
  const handler = createAssistSignInHandler({ port: 37370, checkCaller, getAuthorizationCode, log, ...(limiter ? { limiter } : {}) });
  const call = async (reqOptions) => {
    const res = buildRes();
    await handler(buildReq(reqOptions), res);
    return res;
  };
  return { call, checkCaller, getAuthorizationCode, log };
};

describe("POST /assist/authorization-code", () => {
  it("answers Sprinto's code and base URL to Sprinto Assist", async () => {
    const { call, checkCaller, getAuthorizationCode } = setup();

    const res = await call();

    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith({ code: "spo_code_secret", baseUrl: "https://app.sprinto.com" });
    expect(checkCaller).toHaveBeenCalledWith({ remotePort: 50123, localPort: 37370 });
    expect(getAuthorizationCode).toHaveBeenCalledWith(BODY);
  });

  it("never logs the code", async () => {
    const { call, log } = setup();

    await call();

    expect(JSON.stringify(log.info.mock.calls)).not.toContain("spo_code_secret");
  });

  // FAILS WHEN: a web page, or another extension, can ask for a sign-in code.
  it.each([
    ["another extension", { origin: "chrome-extension://fkhabkneijlgpdhndhipagmgjbemkdfj" }],
    ["a web page", { origin: "https://app.sprinto.com" }],
    ["no origin", { origin: null }],
    ["a rebound DNS name", { host: "evil.example:37370" }],
    ["localhost", { host: "localhost:37370" }],
  ])("refuses %s before anything else", async (_label, reqOptions) => {
    const { call, checkCaller, getAuthorizationCode } = setup();

    const res = await call(reqOptions);

    expect(res.status).toHaveBeenCalledWith(403);
    expect(res.json).toHaveBeenCalledWith({ error: "forbidden" });
    expect(checkCaller).not.toHaveBeenCalled();
    expect(getAuthorizationCode).not.toHaveBeenCalled();
  });

  it("refuses a malformed request without checking the caller", async () => {
    const { call, checkCaller } = setup();

    const res = await call({ body: { ...BODY, codeChallenge: "short" } });

    expect(res.status).toHaveBeenCalledWith(400);
    expect(checkCaller).not.toHaveBeenCalled();
  });

  // FAILS WHEN: curl or a script sending Sprinto Assist's Origin gets the device owner's code.
  it("refuses a caller the check doesn't accept, without asking Sprinto", async () => {
    const { call, getAuthorizationCode } = setup({ caller: { ok: false, reason: "not_signed_browser" } });

    const res = await call();

    expect(res.status).toHaveBeenCalledWith(403);
    expect(res.json).toHaveBeenCalledWith({ error: "forbidden" });
    expect(getAuthorizationCode).not.toHaveBeenCalled();
  });

  it.each([
    [{ outcome: "not_connected" }, 409, { error: "not_connected" }],
    [{ outcome: "refused", reason: "disabled" }, 502, { error: "refused", reason: "disabled" }],
    [{ outcome: "rate_limited" }, 429, { error: "rate_limited" }],
    [{ outcome: "unavailable" }, 503, { error: "unavailable" }],
  ])("answers %j with %i", async (result, status, body) => {
    const { call } = setup({ result });

    const res = await call();

    expect(res.status).toHaveBeenCalledWith(status);
    expect(res.json).toHaveBeenCalledWith(body);
  });

  it("answers 503 when asking Sprinto throws", async () => {
    const { call, getAuthorizationCode } = setup();
    getAuthorizationCode.mockRejectedValue(new Error("boom"));

    expect((await call()).status).toHaveBeenCalledWith(503);
  });

  it("limits requests, before the caller check runs", async () => {
    let now = 0;
    const { call, checkCaller } = setup({ limiter: createRateLimiter({ max: 2, windowMs: 1000, now: () => now }) });

    await call();
    await call();
    const limited = await call();

    expect(limited.status).toHaveBeenCalledWith(429);
    expect(limited.headers["Retry-After"]).toBe("1");
    expect(checkCaller).toHaveBeenCalledTimes(2);

    now = 1000;
    expect((await call()).status).toHaveBeenCalledWith(200);
  });
});

describe("request fields", () => {
  it("keeps the four fields Sprinto needs", () => {
    expect(parseAssistRequest({ ...BODY, extra: "dropped" })).toEqual(BODY);
  });

  it.each([
    ["no body", null],
    ["a missing clientId", { ...BODY, clientId: undefined }],
    ["a long orgPk", { ...BODY, orgPk: "x".repeat(201) }],
    ["a plain verifier as challenge", { ...BODY, codeChallenge: "not-a-challenge" }],
    ["a v1 UUID", { ...BODY, clientInstanceId: "0f4a5c1e-8b2d-1e6f-a1b3-c5d7e9f0a2b4" }],
  ])("refuses %s", (_label, body) => {
    expect(parseAssistRequest(body)).toBe(null);
  });
});

describe("asking Sprinto", () => {
  const ask = (overrides = {}) =>
    requestAssistAuthorizationCode({
      request: BODY,
      isConnected: true,
      readToken: () => "device-token",
      baseUrl: "https://app.sprinto.com",
      fetchCode: jest.fn().mockResolvedValue("spo_code_x"),
      ...overrides,
    });

  it("sends the device token and the request to the connected base URL", async () => {
    const fetchCode = jest.fn().mockResolvedValue("spo_code_x");

    expect(await ask({ fetchCode })).toEqual({ outcome: "issued", code: "spo_code_x", baseUrl: "https://app.sprinto.com" });
    expect(fetchCode).toHaveBeenCalledWith("https://app.sprinto.com", "device-token", BODY);
  });

  it("is not connected without the flag, a base URL or a token", async () => {
    expect(await ask({ isConnected: false })).toEqual({ outcome: "not_connected" });
    expect(await ask({ baseUrl: null })).toEqual({ outcome: "not_connected" });
    expect(await ask({ readToken: () => "" })).toEqual({ outcome: "not_connected" });
    // safeStorage throws when nothing was ever stored
    expect(
      await ask({
        readToken: () => {
          throw new Error("no token");
        },
      })
    ).toEqual({ outcome: "not_connected" });
  });

  it("passes Sprinto's refusal code through", async () => {
    const error = Object.assign(new Error("HTTP error 403"), {
      response: { status: 403, data: { success: false, error: { code: "wrong_org" } } },
    });

    expect(await ask({ fetchCode: jest.fn().mockRejectedValue(error) })).toEqual({ outcome: "refused", reason: "wrong_org" });
  });

  it("tells a rate limit and an outage apart from a refusal", async () => {
    const withStatus = (status) => Object.assign(new Error("x"), { response: { status, data: {} } });

    expect(await ask({ fetchCode: jest.fn().mockRejectedValue(withStatus(429)) })).toEqual({ outcome: "rate_limited" });
    expect(await ask({ fetchCode: jest.fn().mockRejectedValue(withStatus(503)) })).toEqual({ outcome: "unavailable" });
    expect(await ask({ fetchCode: jest.fn().mockRejectedValue(new Error("Request timeout")) })).toEqual({ outcome: "unavailable" });
    expect(await ask({ fetchCode: jest.fn().mockRejectedValue(withStatus(401)) })).toEqual({ outcome: "refused", reason: "401" });
    expect(await ask({ fetchCode: jest.fn().mockResolvedValue(undefined) })).toEqual({ outcome: "unavailable" });
  });
});
