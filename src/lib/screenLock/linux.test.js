import fs from "fs";
import path from "path";
import { isGnome, linuxScreenLock, parseGsettings, sessionDesktop } from "./linux";

const FIXTURES = path.join(__dirname, "../../__tests__/fixtures/screen-lock/linux");

// raw output of a real gsettings run (Ubuntu 24.04 / Debian 12 containers);
// a file that is absent is a read that returned nothing
const read = (dir, name) => {
  const file = path.join(FIXTURES, dir, name);
  return fs.existsSync(file) ? fs.readFileSync(file, "utf8") : undefined;
};
const device = (dir) => ({
  screen: {
    session: read(dir, "session.txt"),
    screensaver: read(dir, "screensaver.txt"),
    lockdown: read(dir, "lockdown.txt"),
  },
  env: JSON.parse(read(dir, "env.json")),
});
const lockOf = (dir) => {
  const { screen, env } = device(dir);
  return linuxScreenLock(screen, env);
};

describe("parseGsettings", () => {
  it("reads typed numbers, booleans and strings of one schema", () => {
    const values = parseGsettings(read("ubuntu-gnome", "screensaver.txt"), "org.gnome.desktop.screensaver");
    expect(values["lock-delay"]).toBe(0);
    expect(values["lock-enabled"]).toBe(true);
    expect(values["logout-delay"]).toBe(7200);
    expect(values["picture-options"]).toBe("'zoom'");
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
  it("prefers XDG_CURRENT_DESKTOP, then the session name, then logind", () => {
    expect(sessionDesktop({ XDG_CURRENT_DESKTOP: "ubuntu:GNOME", DESKTOP_SESSION: "x" })).toBe("ubuntu:GNOME");
    expect(sessionDesktop({ XDG_CURRENT_DESKTOP: " ", XDG_SESSION_DESKTOP: "gnome" })).toBe("gnome");
    expect(sessionDesktop({ DESKTOP_SESSION: "plasma" }, "ubuntu")).toBe("plasma");
    expect(sessionDesktop({}, "ubuntu\n")).toBe("ubuntu");
    expect(sessionDesktop(undefined, "")).toBeNull();
  });
});

describe("isGnome", () => {
  it.each([
    "ubuntu:GNOME",
    "GNOME",
    "gnome",
    "GNOME-Classic:GNOME",
    "gnome-xorg",
    "ubuntu",
    "ubuntu-wayland",
  ])("%s is GNOME", (desktop) => {
    expect(isGnome(desktop)).toBe(true);
  });

  it.each(["KDE", "XFCE", "X-Cinnamon", "MATE", "LXQt", "plasma", "Unity", "gnomeish", "", null])(
    "%s is not GNOME",
    (desktop) => {
      expect(isGnome(desktop)).toBe(false);
    }
  );
});

describe("linuxScreenLock", () => {
  it("Ubuntu GNOME: idle-delay + lock-delay", () => {
    expect(lockOf("ubuntu-gnome")).toEqual({
      lockSeconds: 300,
      desktop: "ubuntu:GNOME",
      gnome: true,
      idleDelay: 300,
      lockDelay: 0,
      lockEnabled: true,
      lockScreenDisabled: false,
    });
  });

  it("Debian GNOME, which has no ubuntu-lock-on-suspend", () => {
    expect(read("debian-gnome", "screensaver.txt")).not.toContain("ubuntu-lock-on-suspend");
    expect(lockOf("debian-gnome").lockSeconds).toBe(630);
  });

  it("idle set to never does not lock, whatever lock-delay is", () => {
    const lock = lockOf("gnome-idle-never");
    expect(lock.idleDelay).toBe(0);
    expect(lock.lockDelay).toBe(30);
    expect(lock.lockSeconds).toBe(-1);
  });

  it("automatic lock off does not lock", () => {
    expect(lockOf("gnome-lock-off").lockSeconds).toBe(-1);
  });

  it("a lock screen disabled by lockdown does not lock", () => {
    expect(lockOf("gnome-lock-screen-disabled").lockSeconds).toBe(-1);
  });

  it("KDE does not pass on GNOME's defaults", () => {
    const lock = lockOf("kde-gnome-defaults");
    expect(lock).toMatchObject({ lockSeconds: -1, desktop: "KDE", gnome: false });
    expect(lock.idleDelay).toBeNull();
  });

  it("XFCE does not pass on GNOME's defaults", () => {
    expect(lockOf("xfce")).toMatchObject({ lockSeconds: -1, desktop: "XFCE", gnome: false });
  });

  it("GNOME without gsettings fails", () => {
    expect(lockOf("gsettings-missing")).toMatchObject({ lockSeconds: -1, gnome: true, idleDelay: null });
  });

  it("an unknown desktop fails, even with GNOME settings", () => {
    const { screen } = device("ubuntu-gnome");
    expect(linuxScreenLock(screen, {}).lockSeconds).toBe(-1);
  });

  it("falls back to logind's desktop when the environment has none", () => {
    const { screen } = device("ubuntu-gnome");
    expect(linuxScreenLock({ ...screen, loginctlDesktop: "ubuntu\n" }, {}).lockSeconds).toBe(300);
    expect(linuxScreenLock({ ...screen, loginctlDesktop: "plasma" }, {}).lockSeconds).toBe(-1);
  });

  it("fails when one of the values is missing or garbled", () => {
    const { screen, env } = device("ubuntu-gnome");
    const without = (key, text) => text.split("\n").filter((l) => !l.includes(` ${key} `)).join("\n");
    expect(linuxScreenLock({ ...screen, screensaver: without("lock-delay", screen.screensaver) }, env).lockSeconds).toBe(-1);
    expect(linuxScreenLock({ ...screen, screensaver: without("lock-enabled", screen.screensaver) }, env).lockSeconds).toBe(-1);
    expect(linuxScreenLock({ ...screen, lockdown: "" }, env).lockSeconds).toBe(-1);
    expect(
      linuxScreenLock({ ...screen, session: "org.gnome.desktop.session idle-delay 'soon'" }, env).lockSeconds
    ).toBe(-1);
  });

  it("never throws on what kmd hands back", () => {
    const env = { XDG_CURRENT_DESKTOP: "GNOME" };
    [undefined, null, true, "", {}, { session: 5 }].forEach((raw) => {
      expect(linuxScreenLock(raw, env).lockSeconds).toBe(-1);
    });
    expect(linuxScreenLock(undefined, undefined).lockSeconds).toBe(-1);
  });
});
