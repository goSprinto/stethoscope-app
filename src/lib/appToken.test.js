import { APP_TOKEN_HEADER, callerName, getAppToken, isAppRequest } from "./appToken";
import { APP_ORIGIN } from "./originCheck";

describe("appToken", () => {
  test("is random, long, and the same for the life of the process", () => {
    expect(getAppToken()).toMatch(/^[0-9a-f]{64}$/);
    expect(getAppToken()).toBe(getAppToken());
  });

  test("a request is the app only with its Origin and the secret together", () => {
    const secret = getAppToken();
    expect(isAppRequest({ origin: APP_ORIGIN, [APP_TOKEN_HEADER]: secret })).toBe(true);
    expect(isAppRequest({ origin: APP_ORIGIN })).toBe(false);
    expect(isAppRequest({ [APP_TOKEN_HEADER]: secret })).toBe(false);
    expect(isAppRequest({ origin: "https://app.sprinto.com", [APP_TOKEN_HEADER]: secret })).toBe(false);
    expect(isAppRequest({ origin: APP_ORIGIN, [APP_TOKEN_HEADER]: secret.slice(0, -1) })).toBe(false);
    expect(isAppRequest({ origin: APP_ORIGIN, [APP_TOKEN_HEADER]: [secret, secret] })).toBe(false);
    expect(isAppRequest()).toBe(false);
  });

  test("names a caller without letting a spoof look like the app", () => {
    expect(callerName({ origin: APP_ORIGIN, [APP_TOKEN_HEADER]: getAppToken() })).toBe("DrSprinto");
    expect(callerName({ origin: APP_ORIGIN })).toMatch(/claiming/);
    expect(callerName({ origin: "https://app.sprinto.com" })).toBe("https://app.sprinto.com");
    expect(callerName({})).toBe("an unknown caller");
  });
});
