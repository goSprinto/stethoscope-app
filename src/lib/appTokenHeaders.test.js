import { headersForLocalApi, localApiUrls } from "./appTokenHeaders";
import { APP_TOKEN_HEADER, getAppToken } from "./appToken";

const APP = "drsprinto://main";
const page = { isDestroyed: () => false };
const call = (details, isAppPage = () => true) =>
  headersForLocalApi(details, { appOrigin: APP, isAppPage });

describe("the app's headers on requests to the local API (V8-2582)", () => {
  test("the filter covers the local API only, over http and ws", () => {
    expect(localApiUrls(37370)).toEqual([
      "http://127.0.0.1:37370/*",
      "ws://127.0.0.1:37370/*",
    ]);
  });

  test("the app's own page gets the app Origin and the launch secret", () => {
    const headers = call({ requestHeaders: { Accept: "x" }, webContents: page });
    expect(headers.Origin).toBe(APP);
    expect(headers[APP_TOKEN_HEADER]).toBe(getAppToken());
    expect(headers.Accept).toBe("x");
  });

  test("a page that is not the app's gets no secret", () => {
    const headers = call({ requestHeaders: {}, webContents: page }, () => false);
    expect(headers[APP_TOKEN_HEADER]).toBeUndefined();
  });

  test("a request with no page, or a destroyed one, gets no secret", () => {
    expect(call({ requestHeaders: {} })[APP_TOKEN_HEADER]).toBeUndefined();
    const gone = { isDestroyed: () => true };
    expect(call({ requestHeaders: {}, webContents: gone })[APP_TOKEN_HEADER]).toBeUndefined();
  });

  test("a secret the page sets itself is dropped, in any letter case", () => {
    const headers = call(
      { requestHeaders: { "X-DrSprinto-App-Token": "forged" }, webContents: page },
      () => false
    );
    expect(Object.values(headers)).not.toContain("forged");
  });

  test("the secret the page forges is replaced by the real one", () => {
    const headers = call({
      requestHeaders: { "X-DrSprinto-App-Token": "forged" },
      webContents: page,
    });
    expect(headers[APP_TOKEN_HEADER]).toBe(getAppToken());
    expect(Object.values(headers)).not.toContain("forged");
  });
});
