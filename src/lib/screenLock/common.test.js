import { lockSecondsWithin } from "./common";

describe("lockSecondsWithin", () => {
  it("checks the lock time against the policy range", () => {
    expect(lockSecondsWithin(300, "<=300")).toBe(true);
    expect(lockSecondsWithin(301, "<=300")).toBe(false);
  });

  it("is false without a lock time or a range", () => {
    expect(lockSecondsWithin(-1, "<=300")).toBe(false);
    expect(lockSecondsWithin(0, "<=300")).toBe(false);
    expect(lockSecondsWithin(300, undefined)).toBe(false);
    expect(lockSecondsWithin(300, "")).toBe(false);
  });
});
