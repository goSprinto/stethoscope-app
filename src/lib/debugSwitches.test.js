import { blockedDebugSwitch } from "./debugSwitches";

const has = (...names) => (n) => names.includes(n);

describe("blockedDebugSwitch", () => {
  test("a packaged app with a debugging port is stopped", () => {
    expect(blockedDebugSwitch(has("remote-debugging-port"), { isPackaged: true })).toBe("remote-debugging-port");
    expect(blockedDebugSwitch(has("remote-debugging-pipe"), { isPackaged: true })).toBe("remote-debugging-pipe");
  });
  test("a normal start is not", () => {
    expect(blockedDebugSwitch(has(), { isPackaged: true })).toBeNull();
  });
  test("running from source (not packaged) is not stopped", () => {
    expect(blockedDebugSwitch(has("remote-debugging-port"), { isPackaged: false })).toBeNull();
  });
  test("the build's smoke test can allow it", () => {
    expect(blockedDebugSwitch(has("remote-debugging-port"), { isPackaged: true, allow: true })).toBeNull();
  });
});
