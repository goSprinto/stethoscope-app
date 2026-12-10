import fs from "fs";
import path from "path";
import {
  macScreenLock,
  parseLockHelper,
  parseScreensaverPrefs,
  parseSysadminctl,
  passwordDelaySeconds,
} from "./mac";

const fixture = (name) =>
  fs.readFileSync(
    path.join(__dirname, "../../__tests__/fixtures/screen-lock/darwin", name),
    "utf8"
  );

// the live reading of a Mac on macOS 27.2.1: MDM forces idleTime 300 (the
// user picked 600), display sleep 120 min, password "immediately"
const liveMac = () => ({
  helper: fixture("helper-immediate.txt"),
  sysadminctl: fixture("sysadminctl-immediate.txt"),
  prefs: fixture("cfprefs-mdm-300.json"),
  pmset: fixture("pmset-g.txt"),
  pmsetCustom: fixture("pmset-custom-laptop-120.txt"),
});

const prefs = (values) =>
  JSON.stringify(
    Object.fromEntries(Object.entries(values).map(([key, [value, forced]]) => [key, { value, forced }]))
  );

describe("parseLockHelper", () => {
  it("reads an immediate (0 s) password as locked", () => {
    expect(parseLockHelper(fixture("helper-immediate.txt"))).toEqual({ delay: 0 });
  });

  it("reads a grace period", () => {
    expect(parseLockHelper(fixture("helper-delay-5.txt"))).toEqual({ delay: 5 });
  });

  it("reads the password being off", () => {
    expect(parseLockHelper(fixture("helper-off.txt"))).toEqual({ delay: -1 });
  });

  it("reads the password being off even with a delay listed", () => {
    expect(parseLockHelper("Screenlock enabled: 0\nScreenlock starts after: 5 secs")).toEqual({ delay: -1 });
  });

  it("returns null when the helper printed nothing", () => {
    expect(parseLockHelper("")).toEqual({ delay: null });
    expect(parseLockHelper(undefined)).toEqual({ delay: null });
  });
});

describe("parseSysadminctl", () => {
  it("reads immediate, seconds and off", () => {
    expect(parseSysadminctl(fixture("sysadminctl-immediate.txt"))).toEqual({ delay: 0 });
    expect(parseSysadminctl(fixture("sysadminctl-300.txt"))).toEqual({ delay: 300 });
    expect(parseSysadminctl(fixture("sysadminctl-off.txt"))).toEqual({ delay: -1 });
  });

  it("returns null for anything else", () => {
    expect(parseSysadminctl("sysadminctl: unknown option")).toEqual({ delay: null });
  });
});

describe("parseScreensaverPrefs", () => {
  it("reads values forced by a profile (live reading)", () => {
    expect(parseScreensaverPrefs(fixture("cfprefs-mdm-300.json"))).toEqual({
      idleTime: { value: 300, forced: true },
      askForPassword: { value: 1, forced: true },
      askForPasswordDelay: { value: undefined, forced: false },
    });
  });

  it("reads the user's own values", () => {
    expect(parseScreensaverPrefs(fixture("cfprefs-user-600.json")).idleTime).toEqual({ value: 600, forced: false });
  });

  it("returns undefined values when osascript failed or printed something else", () => {
    const empty = {
      idleTime: { value: undefined, forced: false },
      askForPassword: { value: undefined, forced: false },
      askForPasswordDelay: { value: undefined, forced: false },
    };
    expect(parseScreensaverPrefs("")).toEqual(empty);
    expect(parseScreensaverPrefs("execution error: -2700")).toEqual(empty);
    expect(parseScreensaverPrefs("null")).toEqual(empty);
  });
});

describe("passwordDelaySeconds", () => {
  const none = { delay: null };

  it("prefers the helper, then sysadminctl", () => {
    expect(passwordDelaySeconds({ helper: { delay: 5 }, sysadminctl: { delay: 300 }, managed: {} })).toBe(5);
    expect(passwordDelaySeconds({ helper: none, sysadminctl: { delay: 300 }, managed: {} })).toBe(300);
  });

  it("takes the longer of the profile's and the live delay", () => {
    expect(passwordDelaySeconds({ helper: { delay: 5 }, sysadminctl: none, managed: { askForPasswordDelay: 60 } })).toBe(60);
    expect(passwordDelaySeconds({ helper: { delay: 3600 }, sysadminctl: none, managed: { askForPasswordDelay: 5 } })).toBe(3600);
    expect(passwordDelaySeconds({ helper: none, sysadminctl: none, managed: { askForPasswordDelay: 60 } })).toBe(60);
  });

  it("is -1 when the profile or the live state turns the password off", () => {
    expect(passwordDelaySeconds({ helper: { delay: 5 }, sysadminctl: none, managed: { askForPassword: 0 } })).toBe(-1);
    expect(passwordDelaySeconds({ helper: { delay: -1 }, sysadminctl: none, managed: { askForPasswordDelay: 5 } })).toBe(-1);
    expect(passwordDelaySeconds({ helper: none, sysadminctl: { delay: -1 }, managed: { askForPasswordDelay: 5 } })).toBe(-1);
  });

  it("is -1 when nothing could be read", () => {
    expect(passwordDelaySeconds({ helper: none, sysadminctl: none, managed: {} })).toBe(-1);
  });
});

describe("macScreenLock", () => {
  it("uses the idle time the MDM profile forces (live reading)", () => {
    expect(macScreenLock(liveMac())).toEqual({
      lockSeconds: 300,
      passwordDelay: 0,
      idleSeconds: 300,
      idleManaged: true,
      displaySleepSeconds: 7200,
    });
  });

  it("uses the user's idle time when no profile sets one", () => {
    const result = macScreenLock({ ...liveMac(), prefs: fixture("cfprefs-user-600.json") });
    expect(result.lockSeconds).toBe(600);
    expect(result.idleManaged).toBe(false);
  });

  it("locks on display sleep when it is shorter than the screen saver", () => {
    const pmsetCustom = "Battery Power:\n displaysleep         2\nAC Power:\n displaysleep         2\n";
    const screen = { ...liveMac(), prefs: fixture("cfprefs-user-600.json"), pmsetCustom };
    expect(macScreenLock(screen).lockSeconds).toBe(120);
  });

  it("ignores a laptop's battery display sleep when AC is never", () => {
    const screen = { ...liveMac(), prefs: fixture("cfprefs-user-600.json"), pmsetCustom: fixture("pmset-custom-laptop-ac-never.txt") };
    expect(macScreenLock(screen).lockSeconds).toBe(600);
  });

  it("does not lock a laptop that is never on AC and has no screen saver", () => {
    const screen = { ...liveMac(), prefs: fixture("cfprefs-never.json"), pmsetCustom: fixture("pmset-custom-laptop-ac-never.txt") };
    expect(macScreenLock(screen).lockSeconds).toBe(-1);
  });

  it("rounds a real-valued idle time to whole seconds", () => {
    const screen = { ...liveMac(), prefs: prefs({ idleTime: [300.6, true], askForPassword: [true, true] }) };
    expect(macScreenLock(screen)).toMatchObject({ lockSeconds: 301, idleSeconds: 301 });
  });

  it("locks on display sleep when the screen saver is never", () => {
    const screen = {
      helper: fixture("helper-delay-5.txt"),
      prefs: fixture("cfprefs-never.json"),
      pmsetCustom: fixture("pmset-custom-laptop-120.txt"),
    };
    expect(macScreenLock(screen).lockSeconds).toBe(7200 + 5);
  });

  it("adds the profile's password delay when it is longer than the live one", () => {
    const screen = { ...liveMac(), prefs: fixture("cfprefs-managed-delay-60.json") };
    expect(macScreenLock(screen).lockSeconds).toBe(600 + 60);
  });

  it("ignores the user's own askForPasswordDelay, which macOS no longer enforces", () => {
    const screen = {
      ...liveMac(),
      prefs: prefs({ idleTime: [600, false], askForPassword: [false, false], askForPasswordDelay: [3600, false] }),
    };
    expect(macScreenLock(screen).lockSeconds).toBe(600);
  });

  it("does not lock when a profile turns the password off", () => {
    const screen = { ...liveMac(), prefs: prefs({ idleTime: [300, true], askForPassword: [false, true] }) };
    expect(macScreenLock(screen).lockSeconds).toBe(-1);
  });

  it("falls back to sysadminctl when the helper fails", () => {
    const screen = { ...liveMac(), helper: "", sysadminctl: fixture("sysadminctl-300.txt") };
    expect(macScreenLock(screen).lockSeconds).toBe(300 + 300);
  });

  it("does not lock when the password is off", () => {
    expect(macScreenLock({ ...liveMac(), helper: fixture("helper-off.txt") }).lockSeconds).toBe(-1);
  });

  it("does not lock when no timer fires", () => {
    const screen = {
      helper: fixture("helper-immediate.txt"),
      prefs: fixture("cfprefs-never.json"),
      pmsetCustom: fixture("pmset-custom-desktop-ups.txt"),
    };
    expect(macScreenLock(screen).lockSeconds).toBe(-1);
  });

  it("still uses display sleep when the preferences could not be read", () => {
    expect(macScreenLock({ ...liveMac(), prefs: "" }).lockSeconds).toBe(7200);
  });

  it("is -1 when nothing could be read", () => {
    expect(macScreenLock({}).lockSeconds).toBe(-1);
    expect(macScreenLock(undefined).lockSeconds).toBe(-1);
    expect(macScreenLock(true).lockSeconds).toBe(-1);
  });
});
