import verifyConnection, { connectionFailure, isReportRefused } from "./verifyConnection";

const httpError = (status) => Object.assign(new Error(`HTTP error ${status}`), { response: { status } });

describe("verifyConnection", () => {
  it("passes the base URL and token to the policy fetch", async () => {
    const getPolicy = jest.fn(async () => ({}));
    await expect(verifyConnection(getPolicy, "https://app.sprinto.com", "tok")).resolves.toEqual({ ok: true });
    expect(getPolicy).toHaveBeenCalledWith("https://app.sprinto.com", "tok");
  });

  it.each([401, 403])("reports a %s as a rejected token", async (status) => {
    const getPolicy = async () => { throw httpError(status); };
    await expect(verifyConnection(getPolicy, "u", "t")).resolves.toEqual({ ok: false, reason: "rejected", status });
  });

  it.each([
    ["a server error", httpError(500)],
    ["a timeout", new Error("Request timeout")],
    ["a network error", new TypeError("fetch failed")],
  ])("reports %s as unreachable", async (_, err) => {
    const getPolicy = async () => { throw err; };
    const result = await verifyConnection(getPolicy, "u", "t");
    expect(result.ok).toBe(false);
    expect(result.reason).toBe("unreachable");
  });
});

describe("connectionFailure", () => {
  const refusal = (status, body) =>
    Object.assign(new Error(`HTTP error ${status}`), { response: { status, data: body } });

  it("keeps the refusal code Sprinto sends with a 401", () => {
    const err = refusal(401, { success: false, error: { message: "Invalid request for unknown device", code: "token_revoked" } });
    expect(connectionFailure(err)).toEqual({ ok: false, reason: "rejected", status: 401, code: "token_revoked" });
  });

  it("has no code when an older server sends only a message", () => {
    const err = refusal(401, { success: false, error: { message: "Invalid request for unknown device" } });
    expect(connectionFailure(err)).toEqual({ ok: false, reason: "rejected", status: 401 });
  });

  it.each([
    ["a 503 asking to retry", refusal(503, { success: false, error: { message: "Try again shortly" } })],
    ["a body that isn't JSON", refusal(502, "<html>Bad gateway</html>")],
    ["a network error", new TypeError("fetch failed")],
    ["no error at all", undefined],
  ])("reports %s as unreachable", (_, err) => {
    const failure = connectionFailure(err);
    expect(failure.reason).toBe("unreachable");
    expect(failure.code).toBeUndefined();
  });
});

describe("isReportRefused", () => {
  it.each([400, 403, 413, 422])("is true for a %i, which another try can't fix", (status) => {
    expect(isReportRefused(httpError(status))).toBe(true);
  });

  it.each([401, 408, 429, 500, 503])("is false for a %i", (status) => {
    expect(isReportRefused(httpError(status))).toBe(false);
  });

  it("is false when there was no answer", () => {
    expect(isReportRefused(new TypeError("fetch failed"))).toBe(false);
  });
});
