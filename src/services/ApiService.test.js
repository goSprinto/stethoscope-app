import ApiService from "./ApiService";

const jsonResponse = (status, body) => ({
  ok: status >= 200 && status < 300,
  status,
  statusText: "",
  headers: { get: () => "application/json" },
  json: async () => body,
  text: async () => JSON.stringify(body),
});

describe("ApiService.getAssistAuthorizationCode", () => {
  const request = {
    clientId: "spo_extension",
    codeChallenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
    clientInstanceId: "0f4a5c1e-8b2d-4e6f-a1b3-c5d7e9f0a2b4",
    orgPk: "org-pk",
    extra: "not sent",
  };

  beforeEach(() => {
    global.log = { error: jest.fn(), info: jest.fn() };
    global.fetch = jest.fn();
  });

  afterEach(() => {
    delete global.fetch;
  });

  it("posts the four fields with the device token and returns the code", async () => {
    global.fetch.mockResolvedValue(jsonResponse(200, { success: true, error: "", code: "spo_code_x" }));

    const code = await ApiService.getAssistAuthorizationCode("https://app.sprinto.com", "device-token", request);

    expect(code).toBe("spo_code_x");
    const [url, init] = global.fetch.mock.calls[0];
    expect(url).toBe("https://app.sprinto.com/drsprinto/api/v1/assistAuthorizationCode");
    expect(init.method).toBe("POST");
    expect(init.headers.Authorization).toBe("Bearer device-token");
    expect(JSON.parse(init.body)).toEqual({
      clientId: "spo_extension",
      codeChallenge: request.codeChallenge,
      clientInstanceId: request.clientInstanceId,
      orgPk: "org-pk",
    });
  });

  it("throws Sprinto's refusal with its status and body, and logs neither token nor code", async () => {
    global.fetch.mockResolvedValue(jsonResponse(403, { success: false, error: { code: "disabled" } }));

    const error = await ApiService.getAssistAuthorizationCode("https://app.sprinto.com", "device-token", request).catch((e) => e);

    expect(error.response).toEqual(expect.objectContaining({ status: 403, data: { success: false, error: { code: "disabled" } } }));
    expect(JSON.stringify(global.log.error.mock.calls)).not.toContain("device-token");
  });

  // FAILS WHEN: a retry's back-off outlasts the 3 s Sprinto Assist waits for the whole answer.
  it("never retries", async () => {
    global.fetch.mockRejectedValue(Object.assign(new Error("fetch failed"), { cause: { code: "ECONNREFUSED" } }));

    await expect(ApiService.getAssistAuthorizationCode("https://app.sprinto.com", "t", request)).rejects.toThrow("fetch failed");
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  it("gives up after its own short timeout", async () => {
    jest.useFakeTimers();
    try {
      global.fetch.mockImplementation(
        (url, init) => new Promise((resolve, reject) => init.signal.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" }))))
      );

      const pending = ApiService.getAssistAuthorizationCode("https://app.sprinto.com", "t", request).catch((e) => e);
      jest.advanceTimersByTime(2000);

      expect((await pending).message).toBe("Request timeout");
    } finally {
      jest.useRealTimers();
    }
  });
});

describe("ApiService.makeRequest", () => {
  beforeEach(() => {
    global.fetch = jest.fn();
  });

  afterEach(() => {
    delete global.fetch;
  });

  it("still retries transient failures by default", async () => {
    jest.spyOn(global, "setTimeout").mockImplementation((fn) => {
      fn();
      return 0;
    });
    try {
      global.fetch
        .mockRejectedValueOnce(Object.assign(new Error("fetch failed"), { cause: { code: "ECONNREFUSED" } }))
        .mockResolvedValueOnce(jsonResponse(200, { ok: 1 }));

      expect(await ApiService.makeRequest({ method: "get", url: "https://app.sprinto.com/x" })).toEqual({ ok: 1 });
      expect(global.fetch).toHaveBeenCalledTimes(2);
    } finally {
      global.setTimeout.mockRestore();
    }
  });
});
