import ApiService from "./ApiService";

describe("ApiService.disconnect", () => {
  beforeEach(() => {
    global.log = { error: jest.fn() };
    global.fetch = jest.fn();
  });

  test("posts to the disconnect route with the device token, once", async () => {
    fetch.mockResolvedValue({ ok: true, headers: { get: () => "" }, text: async () => "" });
    expect(await ApiService.disconnect("https://app.sprinto.com", "tok")).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, opts] = fetch.mock.calls[0];
    expect(url).toBe("https://app.sprinto.com/drsprinto/api/v1/disconnect");
    expect(opts.method).toBe("POST");
    expect(opts.headers.Authorization).toBe("Bearer tok");
  });

  test("a failure is reported as false, not thrown, and is not retried", async () => {
    fetch.mockRejectedValue(new Error("getaddrinfo ENOTFOUND app.sprinto.com"));
    expect(await ApiService.disconnect("https://app.sprinto.com", "tok")).toBe(false);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  test("an HTTP error is reported as false", async () => {
    fetch.mockResolvedValue({ ok: false, status: 401, statusText: "x", text: async () => "" });
    expect(await ApiService.disconnect("https://app.sprinto.com", "tok")).toBe(false);
  });
});
