import fs from "fs";
import path from "path";
import {
  READERS,
  cosmicLock,
  gnomeLock,
  kdeLock,
  linuxScreenLock,
  mateLock,
  cinnamonLock,
  parseCosmicScreenOff,
  parseGsettings,
  parseKreadconfig,
  parseLockers,
  parseXfconf,
  parseXsetTimeout,
  sessionDesktop,
  xfceLock,
} from "./linux";

// Raw output the real sources/linux/screen-lock/<desktop>.sh scripts
// collected in containers: Ubuntu 24.04 (GNOME 46, Plasma 5.27, Cinnamon
// 6.0, MATE 1.26, light-locker), Debian 12 (GNOME 43) and Kali rolling
// (Plasma 6, Cinnamon 6.6, MATE 1.28, xfconf 4.20), with each setting changed
// through gsettings, kwriteconfig, xfconf-query or the config file. One file
// per screen.* key; a missing file is a read that returned nothing.
const FIXTURES = path.join(__dirname, "../../__tests__/fixtures/screen-lock/linux");
const scan = (kind, name) => {
  const dir = path.join(FIXTURES, kind, name);
  const screen = {};
  fs.readdirSync(dir).forEach((file) => {
    screen[path.basename(file, ".txt")] = fs.readFileSync(path.join(dir, file), "utf8");
  });
  return screen;
};
const lockOf = (kind, name) => READERS[kind](scan(kind, name)).lockSeconds;

describe("parseGsettings", () => {
  it("reads typed numbers, bare int32, booleans and strings of one schema", () => {
    const gnome = parseGsettings(scan("gnome", "ubuntu-24.04").screensaver, "org.gnome.desktop.screensaver");
    expect(gnome["lock-delay"]).toBe(0);
    expect(gnome["lock-enabled"]).toBe(true);
    expect(gnome["picture-options"]).toBe("'zoom'");
    // MATE's keys are int32, which gsettings prints without a type
    expect(parseGsettings(scan("mate", "1.28-defaults").session, "org.mate.session")["idle-delay"]).toBe(5);
  });

  it("ignores lines of other schemas and junk", () => {
    const output = [
      "org.gnome.desktop.session idle-delay uint32 120",
      "org.gnome.desktop.session.child idle-delay uint32 5",
      "No such schema “org.gnome.desktop.session”",
      "",
    ].join("\n");
    expect(parseGsettings(output, "org.gnome.desktop.session")).toEqual({ "idle-delay": 120 });
    expect(parseGsettings(undefined, "org.gnome.desktop.session")).toEqual({});
  });
});

describe("sessionDesktop", () => {
  it.each([
    [{ XDG_CURRENT_DESKTOP: "ubuntu:GNOME" }, "gnome"],
    [{ XDG_CURRENT_DESKTOP: "GNOME" }, "gnome"],
    [{ XDG_CURRENT_DESKTOP: "pop:GNOME" }, "gnome"],
    [{ XDG_CURRENT_DESKTOP: "zorin:GNOME" }, "gnome"],
    [{ XDG_CURRENT_DESKTOP: "GNOME-Classic:GNOME" }, "gnome"],
    [{ XDG_CURRENT_DESKTOP: "Budgie:GNOME" }, "gnome"],
    [{ XDG_CURRENT_DESKTOP: "KDE" }, "kde"],
    [{ XDG_CURRENT_DESKTOP: "X-Cinnamon" }, "cinnamon"],
    [{ XDG_CURRENT_DESKTOP: "MATE" }, "mate"],
    [{ XDG_CURRENT_DESKTOP: "XFCE" }, "xfce"],
    [{ XDG_CURRENT_DESKTOP: "COSMIC" }, "cosmic"],
    [{ XDG_CURRENT_DESKTOP: "Unity:Unity7:ubuntu", DESKTOP_SESSION: "ubuntu" }, null],
    [{ XDG_CURRENT_DESKTOP: "LXQt" }, null],
    [{ XDG_CURRENT_DESKTOP: "gnomeish" }, null],
    [{ XDG_SESSION_DESKTOP: "ubuntu" }, "gnome"],
    [{ XDG_SESSION_DESKTOP: "gnome-xorg" }, "gnome"],
    [{ DESKTOP_SESSION: "plasmawayland" }, "kde"],
    [{ DESKTOP_SESSION: "cinnamon2d" }, "cinnamon"],
    [{ DESKTOP_SESSION: "xubuntu" }, "xfce"],
    [{ DESKTOP_SESSION: "lightdm-xsession" }, null],
  ])("%j is %s", (env, kind) => {
    expect(sessionDesktop(env).kind).toBe(kind);
  });

  it("lets the first variable that is set decide", () => {
    expect(sessionDesktop({ XDG_CURRENT_DESKTOP: "KDE", DESKTOP_SESSION: "gnome" })).toEqual({
      desktop: "KDE",
      kind: "kde",
    });
    expect(sessionDesktop({ XDG_CURRENT_DESKTOP: " ", XDG_SESSION_DESKTOP: "mate" }).kind).toBe("mate");
  });

  it("uses logind's desktop only when the environment has none", () => {
    expect(sessionDesktop({}, "ubuntu\n").kind).toBe("gnome");
    expect(sessionDesktop({ XDG_CURRENT_DESKTOP: "XFCE" }, "ubuntu").kind).toBe("xfce");
    expect(sessionDesktop(undefined, "")).toEqual({ desktop: null, kind: null });
  });
});

describe("GNOME (and Budgie)", () => {
  it.each([
    ["ubuntu-24.04", 300],
    // Debian's schema has no ubuntu-lock-on-suspend; it isn't needed
    ["debian-12-idle-600-delay-30", 630],
    // never idle: not locked, whatever lock-delay is
    ["idle-never", -1],
    ["lock-off", -1],
    ["lock-screen-disabled", -1],
  ])("%s locks after %i s", (name, seconds) => {
    expect(lockOf("gnome", name)).toBe(seconds);
  });

  it("fails when gsettings returned nothing or a value is garbled", () => {
    expect(gnomeLock({}).lockSeconds).toBe(-1);
    const screen = scan("gnome", "ubuntu-24.04");
    const without = (key, text) => text.split("\n").filter((l) => !l.includes(` ${key} `)).join("\n");
    expect(gnomeLock({ ...screen, screensaver: without("lock-delay", screen.screensaver) }).lockSeconds).toBe(-1);
    expect(gnomeLock({ ...screen, lockdown: "" }).lockSeconds).toBe(-1);
    expect(gnomeLock({ ...screen, session: "org.gnome.desktop.session idle-delay 'soon'" }).lockSeconds).toBe(-1);
  });
});

describe("KDE Plasma", () => {
  it.each([
    // nothing set: kscreenlocker's defaults, 5 min + 5 s grace
    ["plasma5-defaults", 305],
    ["plasma6-defaults", 305],
    ["plasma5-timeout-10-grace-30", 630],
    ["plasma6-timeout-10-grace-30", 630],
    ["plasma5-autolock-off", -1],
    ["plasma6-autolock-off", -1],
    ["plasma5-lock-off", -1],
    ["plasma6-lock-off", -1],
    // RequirePassword is a Plasma 6 key; Plasma 5's kscreenlocker ignores it
    ["plasma6-require-password-off", -1],
    ["tools-missing", -1],
  ])("%s locks after %i s", (name, seconds) => {
    expect(lockOf("kde", name)).toBe(seconds);
  });

  it("prefers kreadconfig6 and falls back to kreadconfig5", () => {
    const plasma6 = scan("kde", "plasma6-timeout-10-grace-30");
    const plasma5 = scan("kde", "plasma5-defaults");
    expect(kdeLock({ kreadconfig6: plasma6.kreadconfig6, kreadconfig5: plasma5.kreadconfig5 }).lockSeconds).toBe(630);
    expect(kdeLock({ kreadconfig6: "", kreadconfig5: plasma5.kreadconfig5 }).lockSeconds).toBe(305);
  });

  it("reads KConfig booleans and fractional minutes", () => {
    const config = (values) =>
      Object.entries({ Autolock: "unset", Timeout: "unset", Lock: "unset", LockGrace: "unset", RequirePassword: "unset", ...values })
        .map(([k, v]) => `${k}=${v}`)
        .join("\n");
    expect(kdeLock({ kreadconfig6: config({ Autolock: "yes", Timeout: "2.5", LockGrace: "0" }) }).lockSeconds).toBe(150);
    expect(kdeLock({ kreadconfig6: config({ Autolock: "off" }) }).lockSeconds).toBe(-1);
    expect(kdeLock({ kreadconfig6: config({ Timeout: "0" }) }).lockSeconds).toBe(-1);
    expect(kdeLock({ kreadconfig6: config({ Lock: "maybe" }) }).lockSeconds).toBe(-1);
    expect(parseKreadconfig("Autolock=true\nTimeout=")).toBeNull();
  });
});

describe("Cinnamon", () => {
  it.each([
    // Cinnamon's own default idle is 15 min
    ["6.0-defaults", 900],
    ["6.6-defaults", 900],
    ["idle-600-delay-30", 630],
    ["idle-never", -1],
    ["lock-off", -1],
  ])("%s locks after %i s", (name, seconds) => {
    expect(lockOf("cinnamon", name)).toBe(seconds);
  });

  it("ignores GNOME's keys and fails without its own", () => {
    expect(cinnamonLock(scan("gnome", "ubuntu-24.04")).lockSeconds).toBe(-1);
  });
});

describe("MATE", () => {
  it.each([
    ["1.26-defaults", 300],
    ["1.28-defaults", 300],
    // both delays are minutes: 10 min + 2 min
    ["idle-10-delay-2", 720],
    ["idle-activation-off", -1],
    ["lock-screen-disabled", -1],
  ])("%s locks after %i s", (name, seconds) => {
    expect(lockOf("mate", name)).toBe(seconds);
  });

  it("fails without the lockdown schema", () => {
    const screen = scan("mate", "1.28-defaults");
    expect(mateLock({ ...screen, lockdown: "" }).lockSeconds).toBe(-1);
  });
});

describe("XFCE", () => {
  it.each([
    // xfce4-screensaver (Xubuntu, Kali): empty channel = its defaults, 5 + 0 min
    ["xfce4-screensaver-defaults", 300],
    ["xfce4-screensaver-10-1", 660],
    ["xfce4-screensaver-lock-off", -1],
    // xfconf unreachable is not "all defaults"
    ["xfce4-screensaver-no-session-bus", -1],
    // light-locker (Debian): X screen saver timeout + lock-after-screensaver
    ["light-locker-300", 305],
    ["light-locker-late-locking", 305],
    ["light-locker-lock-after-off", -1],
    ["light-locker-saver-off", -1],
    ["no-locker", -1],
  ])("%s locks after %i s", (name, seconds) => {
    expect(lockOf("xfce", name)).toBe(seconds);
  });

  it("reads only the locker that runs", () => {
    // xfconf says 10 + 1 min, but nothing runs to apply it
    const screen = scan("xfce", "xfce4-screensaver-10-1");
    expect(xfceLock({ ...screen, lockers: "" }).lockSeconds).toBe(-1);
    // both running: the first to lock
    const both = { ...scan("xfce", "light-locker-300"), xfconf: screen.xfconf };
    both.lockers = "10 /usr/bin/xfce4-screensaver\n11 /usr/bin/light-locker";
    expect(xfceLock(both).lockSeconds).toBe(305);
  });

  it("parses the raw outputs", () => {
    expect(parseLockers("42 /usr/bin/xfce4-screensaver --no-daemon\n")).toEqual({
      xfceScreensaver: true,
      lightLocker: false,
    });
    expect(parseXfconf("exit=0")).toEqual({});
    expect(parseXfconf('Channel "xfce4-screensaver" contains no properties\nexit=1')).toEqual({});
    expect(parseXfconf("Failed to init libxfconf\nexit=1")).toBeNull();
    expect(parseXfconf("")).toBeNull();
    expect(parseXsetTimeout(scan("xfce", "light-locker-saver-off").xset)).toBe(0);
    expect(parseXsetTimeout("")).toBeNull();
  });

  it("uses xfce4-screensaver's clamps on the idle delay", () => {
    const run = (idle) =>
      xfceLock({
        lockers: "1 xfce4-screensaver",
        xfconf: `/saver/idle-activation/delay  ${idle}\nexit=0`,
      }).lockSeconds;
    expect(run(0)).toBe(600);
    expect(run(999)).toBe(480 * 60);
  });
});

describe("COSMIC", () => {
  it.each([
    // cosmic-idle's built-in 15 min
    ["defaults", 900],
    ["user-5min", 300],
    ["user-never", -1],
    ["system-10min", 600],
    // the user's file can't be read: not the system default
    ["user-unreadable", -1],
  ])("%s locks after %i s", (name, seconds) => {
    expect(lockOf("cosmic", name)).toBe(seconds);
  });

  it("parses RON options", () => {
    expect(parseCosmicScreenOff("Some(900000)\n")).toBe(900000);
    expect(parseCosmicScreenOff("None")).toBeNull();
    expect(parseCosmicScreenOff("absent")).toBe("absent");
    expect(parseCosmicScreenOff("Some(soon)")).toBeUndefined();
    expect(cosmicLock({ user: "Some(soon)", system: "Some(60000)" }).lockSeconds).toBe(-1);
  });
});

describe("linuxScreenLock", () => {
  it("dispatches to the desktop's reader", () => {
    expect(linuxScreenLock("kde", scan("kde", "plasma6-defaults"))).toMatchObject({ kind: "kde", lockSeconds: 305 });
  });

  it("never reads GNOME's keys for another desktop", () => {
    // gsettings answers with GNOME's defaults on KDE too; the KDE reader
    // doesn't look at them
    const gnomeDefaults = scan("gnome", "ubuntu-24.04");
    ["kde", "xfce", "cosmic"].forEach((kind) => {
      expect(linuxScreenLock(kind, gnomeDefaults).lockSeconds).toBe(-1);
    });
  });

  it("fails an unknown desktop and never throws on what kmd hands back", () => {
    expect(linuxScreenLock(null, {}).lockSeconds).toBe(-1);
    expect(linuxScreenLock("unity", {}).lockSeconds).toBe(-1);
    Object.keys(READERS).forEach((kind) => {
      [undefined, null, true, "", {}, { session: 5, lockers: 7 }].forEach((raw) => {
        expect(linuxScreenLock(kind, raw).lockSeconds).toBe(-1);
      });
    });
  });
});
