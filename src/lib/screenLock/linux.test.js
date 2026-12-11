import { READERS, linuxScreenLock, sessionDesktop } from "./linux";
import { linuxFixture as fixture } from "../../__tests__/fixtures/screen-lock/linux";

const lockOf = (kind, screen) => linuxScreenLock(kind, screen).lockSeconds;

describe("sessionDesktop", () => {
  it.each([
    [{ XDG_CURRENT_DESKTOP: "ubuntu:GNOME" }, "gnome"],
    // desktops built on GNOME list it last; Budgie uses GNOME's keys
    [{ XDG_CURRENT_DESKTOP: "Budgie:GNOME" }, "gnome"],
    [{ XDG_CURRENT_DESKTOP: "Budgie" }, "gnome"],
    [{ XDG_CURRENT_DESKTOP: "X-Cinnamon" }, "cinnamon"],
    [{ XDG_CURRENT_DESKTOP: "MATE" }, "mate"],
    [{ XDG_CURRENT_DESKTOP: "XFCE" }, "xfce"],
    [{ XDG_CURRENT_DESKTOP: "COSMIC" }, "cosmic"],
    // a variable named like an Object property is still an unknown desktop
    [{ XDG_CURRENT_DESKTOP: "constructor" }, null],
    // Unity locks with GNOME's keys, though it doesn't list GNOME
    [{ XDG_CURRENT_DESKTOP: "Unity:Unity7:ubuntu" }, "gnome"],
    // an unknown desktop doesn't fall back to a session name like GNOME's
    [{ XDG_CURRENT_DESKTOP: "Pantheon", DESKTOP_SESSION: "ubuntu" }, null],
  ])("%j is %s", (env, kind) => {
    expect(sessionDesktop(env).kind).toBe(kind);
  });

  it("falls back to the session name, then logind", () => {
    expect(sessionDesktop({ DESKTOP_SESSION: "plasmawayland" }).kind).toBe("kde");
    expect(sessionDesktop({ DESKTOP_SESSION: "budgie-desktop" }).kind).toBe("gnome");
    expect(sessionDesktop({ DESKTOP_SESSION: "unity" }).kind).toBe("gnome");
    expect(sessionDesktop({}, "xubuntu\n").kind).toBe("xfce");
    expect(sessionDesktop({ XDG_CURRENT_DESKTOP: "KDE" }, "ubuntu").kind).toBe("kde");
  });
});

describe.each([
  [
    "gnome",
    [
      ["ubuntu-24.04", 300],
      ["debian-12-idle-600-delay-30", 630],
      ["idle-never", -1],
      ["lock-off", -1],
      ["lock-screen-disabled", -1],
    ],
  ],
  [
    "kde",
    [
      // nothing set, only kreadconfig5: kscreenlocker's defaults, 5 min + 5 s
      ["plasma5-defaults", 305],
      ["plasma6-timeout-10-grace-30", 630],
      ["plasma6-autolock-off", -1],
      ["plasma6-timeout-0", -1],
      ["plasma6-lock-off", -1],
      ["plasma6-require-password-off", -1],
    ],
  ],
  [
    "cinnamon",
    [
      // Cinnamon's own default idle is 15 min
      ["6.6-defaults", 900],
      ["idle-600-delay-30", 630],
      ["idle-never", -1],
      ["lock-off", -1],
    ],
  ],
  [
    "mate",
    [
      ["1.28-defaults", 300],
      // both delays are minutes
      ["idle-10-delay-2", 720],
      ["idle-activation-off", -1],
      ["lock-off", -1],
      ["lock-screen-disabled", -1],
    ],
  ],
  [
    "xfce",
    [
      // xfce4-screensaver: an empty xfconf channel means its defaults, 5 + 0 min
      ["xfce4-screensaver-defaults", 300],
      ["xfce4-screensaver-10-1", 660],
      // idle below 1 min counts as 10, and each delay stops at 480 min
      ["xfce4-screensaver-idle-0-lock-600", (10 + 480) * 60],
      // each of the four switches turns locking off on its own
      ["xfce4-screensaver-saver-off", -1],
      ["xfce4-screensaver-idle-activation-off", -1],
      ["xfce4-screensaver-lock-off", -1],
      ["xfce4-screensaver-lock-with-saver-off", -1],
      // xfconf unreachable is not "all defaults"
      ["xfce4-screensaver-no-session-bus", -1],
      // light-locker: X screen saver timeout + lock-after-screensaver
      ["light-locker-300", 305],
      ["light-locker-lock-after-off", -1],
      ["light-locker-saver-off", -1],
    ],
  ],
])("%s", (kind, cases) => {
  it.each(cases)("%s locks after %i s", (name, seconds) => {
    expect(lockOf(kind, fixture(kind, name))).toBe(seconds);
  });
});

it("XFCE reads only a locker that runs", () => {
  const screen = fixture("xfce", "xfce4-screensaver-10-1");
  expect(lockOf("xfce", { ...screen, lockers: "" })).toBe(-1);
});

it("COSMIC reads the user's screen_off_time, then the system default, then 15 min", () => {
  const idle = "2210 /usr/bin/cosmic-idle";
  expect(lockOf("cosmic", { idle, user: "absent", system: "absent" })).toBe(900);
  expect(lockOf("cosmic", { idle, user: "Some(300000)", system: "Some(600000)" })).toBe(300);
  expect(lockOf("cosmic", { idle, user: "absent", system: "Some(600000)" })).toBe(600);
  expect(lockOf("cosmic", { idle, user: "None", system: "absent" })).toBe(-1);
  // the user's file couldn't be read: cosmic-idle falls back, we don't guess
  expect(lockOf("cosmic", { idle, system: "Some(600000)" })).toBe(-1);
  // nothing locks without cosmic-idle, whatever the files say
  expect(lockOf("cosmic", { user: "absent", system: "absent" })).toBe(-1);
});

describe("linuxScreenLock", () => {
  it("never reads GNOME's keys for another desktop", () => {
    // gsettings answers with GNOME's defaults on any desktop
    const gnomeDefaults = fixture("gnome", "ubuntu-24.04");
    Object.keys(READERS)
      .filter((kind) => kind !== "gnome")
      .forEach((kind) => expect(lockOf(kind, gnomeDefaults)).toBe(-1));
  });

  it("fails a device when a key it needs wasn't read", () => {
    // a missing switch must not count as "lock allowed"
    expect(lockOf("gnome", { ...fixture("gnome", "ubuntu-24.04"), lockdown: "" })).toBe(-1);
    expect(lockOf("mate", { ...fixture("mate", "1.28-defaults"), lockdown: "" })).toBe(-1);
  });

  it("fails an unknown desktop or nothing read, without throwing", () => {
    expect(lockOf(null, {})).toBe(-1);
    Object.keys(READERS).forEach((kind) => {
      [undefined, true, {}].forEach((raw) => expect(lockOf(kind, raw)).toBe(-1));
    });
  });
});
