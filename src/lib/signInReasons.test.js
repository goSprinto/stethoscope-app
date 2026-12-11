import describeSignInReason from "./signInReasons";
import { AUTH_REFUSAL_CODE } from "../constants";

describe("describeSignInReason", () => {
  it.each([
    AUTH_REFUSAL_CODE.TOKEN_MISSING,
    AUTH_REFUSAL_CODE.UNKNOWN_DEVICE,
    AUTH_REFUSAL_CODE.TOKEN_REVOKED,
    AUTH_REFUSAL_CODE.TOKEN_REPLACED,
    AUTH_REFUSAL_CODE.TOKEN_SUPERSEDED,
    AUTH_REFUSAL_CODE.TOKEN_EXPIRED,
    AUTH_REFUSAL_CODE.SERIAL_MISMATCH,
  ])("offers to sign in again for %s", (code) => {
    const { message, canSignIn } = describeSignInReason(code);
    expect(canSignIn).toBe(true);
    expect(message).toMatch(/sign in again/i);
    expect(message).not.toMatch(/admin/);
  });

  it.each([
    AUTH_REFUSAL_CODE.USER_INACTIVE,
    AUTH_REFUSAL_CODE.USER_OUT_OF_SCOPE,
    AUTH_REFUSAL_CODE.ORG_DEACTIVATED,
  ])("points to the admin, not to signing in, for %s", (code) => {
    const { message, canSignIn } = describeSignInReason(code);
    expect(canSignIn).toBe(false);
    expect(message).toMatch(/contact your admin/i);
    expect(message).not.toMatch(/sign in/i);
  });

  it.each([
    ["no code (an older server)", null],
    ["a code this version doesn't know", "token_from_the_future"],
    ["an inherited object key", "toString"],
  ])("offers to sign in again, and the admin as a fallback, for %s", (_, code) => {
    const { message, canSignIn } = describeSignInReason(code);
    expect(canSignIn).toBe(true);
    expect(message).toMatch(/sign in again/i);
    expect(message).toMatch(/contact your admin/i);
  });
});
