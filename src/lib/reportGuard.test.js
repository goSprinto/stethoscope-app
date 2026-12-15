import { reportProblem, createReportLimiter, MAX_REPORT_BYTES } from "./reportGuard";

describe("reportProblem", () => {
  test("accepts an ordinary report", () => {
    expect(reportProblem({ status: "PASS", osVersion: "PASS" }, { serialNumber: "X1" })).toBeNull();
    expect(reportProblem({ status: "FAIL" }, undefined)).toBeNull();
  });

  test.each([[null], [undefined], ["PASS"], [[1, 2]], [42]])("refuses a result of %p", (result) => {
    expect(reportProblem(result, {})).not.toBeNull();
  });

  test.each([["x"], [[1]], [7]])("refuses a device of %p", (device) => {
    expect(reportProblem({}, device)).not.toBeNull();
  });

  test("refuses an oversized report", () => {
    expect(reportProblem({ apps: "x".repeat(MAX_REPORT_BYTES) }, {})).toMatch(/bytes/);
  });

  test("refuses a report that cannot be serialised", () => {
    const loop = {};
    loop.self = loop;
    expect(reportProblem(loop, {})).toMatch(/serialised/);
  });
});

describe("createReportLimiter", () => {
  test("allows one report per interval", () => {
    const limiter = createReportLimiter(30000);
    expect(limiter.allow(1000)).toBe(true);
    expect(limiter.allow(20000)).toBe(false);
    expect(limiter.allow(31000)).toBe(true);
    expect(limiter.allow(32000)).toBe(false);
  });
});
