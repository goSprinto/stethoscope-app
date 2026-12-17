import fs from "fs";
import path from "path";
import {
  parsePowerPolicy,
  parsePowercfgQuery,
  parseSleepStates,
  powerLock,
  regValues,
  screenSaverSeconds,
  signInDelaySeconds,
  windowsScreenLock,
} from "./windows";

const fixture = (name) =>
  fs.readFileSync(
    path.join(__dirname, "../../__tests__/fixtures/screen-lock/win32", name),
    "utf8"
  );

// screensaver.sh / the win32 batch
const screenSaverOff = { screensaverEnabled: "False", screenlockEnabled: "False", screenlockDelay: "600" };
const screenSaverOn = {
  screensaverEnabled: "True",
  screenlockEnabled: "True",
  screenlockDelay: "1200",
  screensaverExecutable: "C:\\Windows\\system32\\scrnsave.scr",
};

describe("parsers", () => {
  it("reads reg values as numbers or strings, names case-insensitively", () => {
    expect(regValues(fixture("reg-inactivity-900.txt"))).toEqual({ inactivitytimeoutsecs: 900 });
    expect(regValues(fixture("reg-desktop-policy-600.txt"))).toEqual({
      screensaveactive: "1",
      screensaverissecure: "1",
      screensavetimeout: "600",
      "scrnsave.exe": "scrnsave.scr",
    });
  });

  it("reads Group Policy power settings by GUID from a /s query", () => {
    expect(parsePowerPolicy(fixture("reg-power-policy.txt"))).toEqual({
      videoIdle: { ac: undefined, dc: undefined },
      standbyIdle: { ac: 1200, dc: 600 },
      consoleLock: { ac: 1, dc: 1 },
    });
  });

  it("reads the powercfg AC and DC indexes, never the range", () => {
    const query = fixture("powercfg-videoidle-600-300.txt");
    expect(parsePowercfgQuery(query)).toEqual({ ac: 600, dc: 300 });
    expect(parsePowercfgQuery(fixture("powercfg-videoidle-600-300.de.txt"))).toEqual({ ac: 600, dc: 300 });
    const noCurrent = query.split(/\r?\n/).filter((line) => !/Current/.test(line)).join("\r\n");
    expect(parsePowercfgQuery(noCurrent)).toEqual({ ac: null, dc: null });
    // cut off inside the range block: "Maximum 0xffffffff, increment 0x1" isn't a timer
    const cutOff = noCurrent.replace(/\s*Possible Settings units.*$/s, "");
    expect(parsePowercfgQuery(cutOff)).toEqual({ ac: null, dc: null });
  });

  it("finds the sleep states the PC has", () => {
    expect(parseSleepStates(fixture("powercfg-a-modern-standby.txt"))).toEqual({ canSleep: true, modernStandby: true });
    expect(parseSleepStates(fixture("powercfg-a-s3.txt"))).toEqual({ canSleep: true, modernStandby: false });
    // from a Windows VM: only the unavailable list, which names S0 too
    expect(parseSleepStates(fixture("powercfg-a-none.txt"))).toEqual({ canSleep: false, modernStandby: false });
    expect(parseSleepStates("")).toEqual({ canSleep: false, modernStandby: false });
  });

  it("reads the sign-in delay: 0 when it isn't set, null when the key couldn't be read", () => {
    const desktop = fixture("reg-user-desktop-delay-900.txt");
    expect(signInDelaySeconds(desktop)).toBe(900);
    expect(signInDelaySeconds(desktop.replace(/^.*DelayLockInterval.*$/m, ""))).toBe(0);
    expect(signInDelaySeconds("")).toBeNull();
  });
});

describe("screenSaverSeconds", () => {
  it("counts only a selected, password-protected screen saver", () => {
    expect(screenSaverSeconds(screenSaverOn, {})).toBe(1200);
    expect(screenSaverSeconds({ ...screenSaverOn, screenlockEnabled: "False" }, {})).toBe(-1);
    // "(None)" leaves the active and password flags on
    expect(screenSaverSeconds({ ...screenSaverOn, screensaverExecutable: undefined }, {})).toBe(-1);
  });

  it("lets Group Policy win, including its executable and ScreenSaveTimeOut spelling", () => {
    expect(screenSaverSeconds(screenSaverOff, regValues(fixture("reg-desktop-policy-600.txt")))).toBe(600);
    expect(screenSaverSeconds(screenSaverOn, { screensaverissecure: "0" })).toBe(-1);
  });
});

describe("powerLock", () => {
  const noPolicy = parsePowerPolicy("");
  const plan = (consoleLock = { ac: 1, dc: 1 }) => ({
    videoIdle: { ac: 600, dc: 300 },
    standbyIdle: { ac: 1800, dc: 900 },
    consoleLock,
  });
  const power = (options) =>
    powerLock({
      powercfg: plan(),
      policy: noPolicy,
      hasBattery: false,
      canSleep: true,
      modernStandby: false,
      signInDelay: 0,
      ...options,
    });
  const lock = (options) => power(options).seconds;

  it("uses AC on a desktop, the weakest source on a laptop, display-off only with Modern Standby", () => {
    expect(lock({})).toBe(1800);
    expect(lock({ hasBattery: true })).toBe(1800);
    expect(lock({ hasBattery: true, modernStandby: true })).toBe(600);
    // never sleeps on AC: never locks at the desk
    expect(lock({ hasBattery: true, powercfg: { ...plan(), standbyIdle: { ac: 0, dc: 900 } } })).toBe(-1);
  });

  it("adds the sign-in delay with Modern Standby, and doesn't pass when it couldn't be read", () => {
    expect(lock({ modernStandby: true, signInDelay: 900 })).toBe(1500);
    expect(lock({ modernStandby: true, signInDelay: null })).toBe(-1);
    expect(lock({ signInDelay: null })).toBe(1800);
  });

  it("does not lock without sign-in on wake, or on a PC that can't sleep", () => {
    expect(lock({ powercfg: plan({ ac: 0, dc: 0 }) })).toBe(-1);
    expect(lock({ powercfg: plan({ ac: null, dc: null }) })).toBe(-1);
    expect(lock({ policy: parsePowerPolicy(fixture("reg-power-policy.txt")), canSleep: false })).toBe(-1);
  });

  it("lets Group Policy win over the power plan", () => {
    const never = { ...plan({ ac: 0, dc: 0 }), standbyIdle: { ac: 0, dc: 0 } };
    expect(lock({ powercfg: never, policy: parsePowerPolicy(fixture("reg-power-policy.txt")) })).toBe(1200);
    expect(lock({ policy: { ...noPolicy, consoleLock: { ac: 0, dc: 0 } } })).toBe(-1);
  });

  it("is managed only when Group Policy sets the timer that decides", () => {
    const laptop = { hasBattery: true, modernStandby: true };
    const videoPolicy = (videoIdle) => ({ ...laptop, policy: { ...noPolicy, videoIdle } });
    // display-off on AC (600 s) decides on this laptop
    expect(power(videoPolicy({ ac: 600 }))).toEqual({ seconds: 600, managed: true });
    expect(power(videoPolicy({ dc: 300 }))).toEqual({ seconds: 600, managed: false });
    // a tie: the user can still raise the AC timer
    expect(power(videoPolicy({ dc: 600 }))).toEqual({ seconds: 600, managed: false });
  });
});

describe("windowsScreenLock", () => {
  const collected = (overrides = {}) => ({
    lock: {
      videoIdle: fixture("powercfg-videoidle-600-300.txt"),
      consoleLock: fixture("powercfg-consolelock-on.txt"),
      sleepStates: fixture("powercfg-a-s3.txt"),
      ...overrides,
    },
  });

  it("passes an Intune/GPO inactivity limit on its own", () => {
    const result = windowsScreenLock(screenSaverOff, collected({ inactivity: fixture("reg-inactivity-900.txt") }));
    expect(result).toEqual({ lockSeconds: 900, inactivitySeconds: 900, screenSaverSeconds: -1, powerSeconds: -1, powerManaged: false });
  });

  it("takes the shortest of inactivity, screen saver and power", () => {
    const result = windowsScreenLock(
      screenSaverOn,
      collected({
        inactivity: fixture("reg-inactivity-900.txt"),
        battery: "HKEY_LOCAL_MACHINE\\SYSTEM\\CurrentControlSet\\Enum\\ACPI\\PNP0C0A\\1\r\n",
        sleepStates: fixture("powercfg-a-modern-standby.txt"),
        userDesktop: "HKEY_CURRENT_USER\\Control Panel\\Desktop\r\n    ScreenSaveActive    REG_SZ    1\r\n",
      })
    );
    expect(result.lockSeconds).toBe(600);
  });

  it("does not pass a Group Policy sleep timer on a PC that can't sleep", () => {
    const result = windowsScreenLock(
      screenSaverOff,
      collected({ powerPolicy: fixture("reg-power-policy.txt"), sleepStates: fixture("powercfg-a-none.txt") })
    );
    expect(result.lockSeconds).toBe(-1);
  });

  it("is -1 when nothing could be read", () => {
    expect(windowsScreenLock(undefined, undefined).lockSeconds).toBe(-1);
    expect(windowsScreenLock(true, true).lockSeconds).toBe(-1);
    expect(windowsScreenLock({ screenlockDelay: "-1" }, { lock: {} }).lockSeconds).toBe(-1);
  });
});
