import fs from "fs";
import path from "path";
import {
  parsePowerPolicy,
  parsePowercfgQuery,
  parseRegQuery,
  parseSleepStates,
  powerLockSeconds,
  regValues,
  screenSaverSeconds,
  windowsScreenLock,
} from "./windows";

const fixture = (name) =>
  fs.readFileSync(
    path.join(__dirname, "../../__tests__/fixtures/screen-lock/win32", name),
    "utf8"
  );

// screensaver.sh / the win32 batch, for a user whose screen saver is off
const screenSaverOff = { screensaverEnabled: "False", screenlockEnabled: "False", screenlockDelay: "600" };
const screenSaverOn = {
  screensaverEnabled: "True",
  screenlockEnabled: "True",
  screenlockDelay: "1200",
  screensaverExecutable: "C:\\Windows\\system32\\scrnsave.scr",
};

describe("parseRegQuery", () => {
  it("reads DWORDs as numbers and value names case-insensitively", () => {
    expect(regValues(fixture("reg-inactivity-900.txt"))).toEqual({ inactivitytimeoutsecs: 900 });
    expect(regValues(fixture("reg-desktop-policy-600.txt"))).toEqual({
      screensaveactive: "1",
      screensaverissecure: "1",
      screensavetimeout: "600",
      "scrnsave.exe": "scrnsave.scr",
    });
  });

  it("keeps the subkeys of a /s query apart", () => {
    expect(Object.keys(parseRegQuery(fixture("reg-power-policy.txt")))).toHaveLength(3);
  });

  it("returns nothing for a missing key", () => {
    expect(regValues("")).toEqual({});
  });
});

describe("parsePowercfgQuery", () => {
  it("reads the AC and DC indexes", () => {
    expect(parsePowercfgQuery(fixture("powercfg-videoidle-600-300.txt"))).toEqual({ ac: 600, dc: 300 });
    expect(parsePowercfgQuery(fixture("powercfg-consolelock-on.txt"))).toEqual({ ac: 1, dc: 1 });
    expect(parsePowercfgQuery(fixture("powercfg-standbyidle-never.txt"))).toEqual({ ac: 0, dc: 0 });
  });

  it("does not depend on the display language", () => {
    expect(parsePowercfgQuery(fixture("powercfg-videoidle-600-300.de.txt"))).toEqual({ ac: 600, dc: 300 });
  });

  it("returns nulls when powercfg failed", () => {
    expect(parsePowercfgQuery("")).toEqual({ ac: null, dc: null });
  });

  it("returns nulls rather than the range when the current indexes are missing", () => {
    const cut = fixture("powercfg-videoidle-600-300.txt")
      .split(/\r?\n/)
      .filter((line) => !/Current/.test(line))
      .join("\r\n");
    expect(parsePowercfgQuery(cut)).toEqual({ ac: null, dc: null });
    const stopped = cut.replace(/\s*Possible Settings units.*$/s, "");
    expect(parsePowercfgQuery(stopped)).toEqual({ ac: null, dc: null });
  });
});

describe("parsePowerPolicy", () => {
  it("reads Group Policy power settings by GUID", () => {
    expect(parsePowerPolicy(fixture("reg-power-policy.txt"))).toEqual({
      videoIdle: { ac: undefined, dc: undefined },
      standbyIdle: { ac: 1200, dc: 600 },
      consoleLock: { ac: 1, dc: 1 },
    });
  });
});

describe("parseSleepStates", () => {
  it("looks only at the available sleep states", () => {
    expect(parseSleepStates(fixture("powercfg-a-modern-standby.txt"))).toEqual({ canSleep: true, modernStandby: true });
    expect(parseSleepStates(fixture("powercfg-a-s3.txt"))).toEqual({ canSleep: true, modernStandby: false });
  });

  it("finds no sleep state when only the unavailable list is printed", () => {
    // from a Windows VM: the list names "Standby (S0 Low Power Idle)" as unavailable
    expect(parseSleepStates(fixture("powercfg-a-none.txt"))).toEqual({ canSleep: false, modernStandby: false });
  });

  it("finds no sleep state when nothing was read", () => {
    expect(parseSleepStates("")).toEqual({ canSleep: false, modernStandby: false });
  });
});

describe("screenSaverSeconds", () => {
  it("uses the user's secure screen saver", () => {
    expect(screenSaverSeconds(screenSaverOn, {})).toBe(1200);
    expect(screenSaverSeconds(screenSaverOff, {})).toBe(-1);
    expect(screenSaverSeconds({ ...screenSaverOn, screenlockEnabled: "False" }, {})).toBe(-1);
  });

  it("lets Group Policy win, including the ScreenSaveTimeOut spelling", () => {
    const policy = regValues(fixture("reg-desktop-policy-600.txt"));
    expect(screenSaverSeconds(screenSaverOff, policy)).toBe(600);
    expect(screenSaverSeconds(screenSaverOn, { screensaverissecure: "0" })).toBe(-1);
  });

  it("does not lock when no screen saver is selected", () => {
    const none = { ...screenSaverOn, screensaverExecutable: undefined };
    expect(screenSaverSeconds(none, {})).toBe(-1);
    expect(screenSaverSeconds(none, { "scrnsave.exe": "scrnsave.scr" })).toBe(1200);
    expect(screenSaverSeconds(none, regValues(fixture("reg-desktop-policy-600.txt")))).toBe(600);
  });

  it("is -1 when nothing was read", () => {
    expect(screenSaverSeconds({}, {})).toBe(-1);
    expect(screenSaverSeconds({ screenlockDelay: "-1" }, {})).toBe(-1);
  });
});

describe("powerLockSeconds", () => {
  const powercfg = (overrides = {}) => ({
    videoIdle: parsePowercfgQuery(fixture("powercfg-videoidle-600-300.txt")),
    standbyIdle: parsePowercfgQuery(fixture("powercfg-standbyidle-1800-900.txt")),
    consoleLock: parsePowercfgQuery(fixture("powercfg-consolelock-on.txt")),
    ...overrides,
  });
  const noPolicy = parsePowerPolicy("");

  it("counts sleep on a desktop only on AC", () => {
    expect(powerLockSeconds({ powercfg: powercfg(), policy: noPolicy, hasBattery: false, canSleep: true, modernStandby: false })).toBe(1800);
  });

  it("takes the shortest source on a laptop", () => {
    expect(powerLockSeconds({ powercfg: powercfg(), policy: noPolicy, hasBattery: true, canSleep: true, modernStandby: false })).toBe(900);
  });

  it("counts display-off only with Modern Standby", () => {
    expect(powerLockSeconds({ powercfg: powercfg(), policy: noPolicy, hasBattery: true, canSleep: true, modernStandby: true })).toBe(300);
  });

  it("does not lock when sign-in on wake is off", () => {
    const off = powercfg({ consoleLock: parsePowercfgQuery(fixture("powercfg-consolelock-off.txt")) });
    expect(powerLockSeconds({ powercfg: off, policy: noPolicy, hasBattery: true, canSleep: true, modernStandby: true })).toBe(-1);
  });

  it("does not lock when sign-in on wake could not be read", () => {
    const unread = powercfg({ consoleLock: parsePowercfgQuery("") });
    expect(powerLockSeconds({ powercfg: unread, policy: noPolicy, hasBattery: true, canSleep: true, modernStandby: true })).toBe(-1);
  });

  it("does not lock a PC that can't sleep, whatever the timers say", () => {
    const policy = parsePowerPolicy(fixture("reg-power-policy.txt"));
    expect(powerLockSeconds({ powercfg: powercfg(), policy, hasBattery: true, canSleep: false, modernStandby: false })).toBe(-1);
  });

  it("lets Group Policy win over the power plan", () => {
    const never = powercfg({
      standbyIdle: parsePowercfgQuery(fixture("powercfg-standbyidle-never.txt")),
      consoleLock: parsePowercfgQuery(fixture("powercfg-consolelock-off.txt")),
    });
    const policy = parsePowerPolicy(fixture("reg-power-policy.txt"));
    expect(powerLockSeconds({ powercfg: never, policy, hasBattery: false, canSleep: true, modernStandby: false })).toBe(1200);
  });
});

describe("windowsScreenLock", () => {
  const collected = (overrides = {}) => ({
    lock: {
      videoIdle: fixture("powercfg-videoidle-600-300.txt"),
      standbyIdle: fixture("powercfg-standbyidle-never.txt"),
      consoleLock: fixture("powercfg-consolelock-on.txt"),
      sleepStates: fixture("powercfg-a-s3.txt"),
      ...overrides,
    },
  });

  it("passes an Intune/GPO inactivity limit on its own", () => {
    const result = windowsScreenLock(screenSaverOff, collected({ inactivity: fixture("reg-inactivity-900.txt") }));
    expect(result).toEqual({ lockSeconds: 900, inactivitySeconds: 900, screenSaverSeconds: -1, powerSeconds: -1 });
  });

  it("takes the shortest of inactivity, screen saver and power", () => {
    const result = windowsScreenLock(
      screenSaverOn,
      collected({
        inactivity: fixture("reg-inactivity-900.txt"),
        battery: fixture("reg-battery.txt"),
        sleepStates: fixture("powercfg-a-modern-standby.txt"),
      })
    );
    expect(result.lockSeconds).toBe(300);
  });

  it("reads the screen saver policy", () => {
    const result = windowsScreenLock(screenSaverOff, collected({ desktopPolicy: fixture("reg-desktop-policy-600.txt") }));
    expect(result.lockSeconds).toBe(600);
  });

  it("reads sign-in on wake from /qh, which shows the hidden setting", () => {
    // from a Windows VM: /query prints only the scheme for CONSOLELOCK
    expect(parsePowercfgQuery(fixture("powercfg-consolelock-query-hidden.txt"))).toEqual({ ac: null, dc: null });
    const result = windowsScreenLock(
      screenSaverOff,
      collected({
        standbyIdle: fixture("powercfg-standbyidle-1800-900.txt"),
        consoleLock: fixture("powercfg-consolelock-qh.txt"),
      })
    );
    expect(result.lockSeconds).toBe(1800);
  });

  it("does not pass a Group Policy sleep timer on a PC that can't sleep", () => {
    const result = windowsScreenLock(
      screenSaverOff,
      collected({ powerPolicy: fixture("reg-power-policy.txt"), sleepStates: fixture("powercfg-a-none.txt") })
    );
    expect(result.powerSeconds).toBe(-1);
    expect(result.lockSeconds).toBe(-1);
  });

  it("does not lock an S3 desktop on display-off alone", () => {
    expect(windowsScreenLock(screenSaverOff, collected()).lockSeconds).toBe(-1);
  });

  it("is -1 when nothing could be read", () => {
    expect(windowsScreenLock(undefined, undefined).lockSeconds).toBe(-1);
    expect(windowsScreenLock(true, true).lockSeconds).toBe(-1);
    expect(windowsScreenLock({ screenlockDelay: "-1" }, { lock: {} }).lockSeconds).toBe(-1);
  });
});
