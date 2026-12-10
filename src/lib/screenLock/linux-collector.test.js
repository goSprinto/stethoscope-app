import fs from "fs";
import path from "path";
import execa from "kmd-script/node_modules/execa";
import { compile, run } from "kmd-script/src";
import { linuxScreenLock } from "./linux";

// kmd-script runs every non-shelljs command through its own execa
jest.mock("kmd-script/node_modules/execa", () => jest.fn());

const SOURCES = path.join(__dirname, "../../sources/linux");
const FIXTURES = path.join(__dirname, "../../__tests__/fixtures/screen-lock/linux");
const fixture = (kind, name, key) => fs.readFileSync(path.join(FIXTURES, kind, name, `${key}.txt`), "utf8");
const collect = (script) => run(compile(fs.readFileSync(path.join(SOURCES, script), "utf8")));

// canned stdout per command: a key is matched against "cmd arg1 arg2 ..."
// (for `sh -c`, the script text), an Error is thrown as the command failing
const mockCommands = (byCommand) => {
  execa.mockImplementation(async (cmd, args) => {
    const line = [cmd, ...args].join(" ");
    const key = Object.keys(byCommand).find((k) => line.includes(k));
    if (!key) throw new Error(`unexpected command ${line}`);
    const stdout = byCommand[key];
    if (stdout instanceof Error) throw stdout;
    return { stdout: stdout.replace(/\n$/, "") };
  });
};
const commandLines = () => execa.mock.calls.map(([cmd, args]) => [cmd, ...args]);

beforeEach(() => {
  execa.mockReset();
  jest.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  console.error.mockRestore();
});

describe("linux screen-lock scripts", () => {
  it("all compile", () => {
    const scripts = fs.readdirSync(path.join(SOURCES, "screen-lock")).map((f) => `screen-lock/${f}`);
    expect(scripts.sort()).toEqual(
      ["cinnamon", "cosmic", "gnome", "kde", "mate", "xfce"].map((k) => `screen-lock/${k}.sh`)
    );
    [...scripts, "session-desktop.sh"].forEach((script) => {
      expect(() => compile(fs.readFileSync(path.join(SOURCES, script), "utf8"))).not.toThrow();
    });
  });
});

describe("screen-lock/gnome.sh", () => {
  const canned = () => ({
    "org.gnome.desktop.session": fixture("gnome", "ubuntu-24.04", "session"),
    "org.gnome.desktop.screensaver": fixture("gnome", "ubuntu-24.04", "screensaver"),
    "org.gnome.desktop.lockdown": fixture("gnome", "ubuntu-24.04", "lockdown"),
  });

  it("saves every read under screen.*", async () => {
    mockCommands(canned());
    const result = await collect("screen-lock/gnome.sh");
    expect(Object.keys(result.screen).sort()).toEqual(["lockdown", "screensaver", "session"]);
    expect(linuxScreenLock("gnome", result.screen).lockSeconds).toBe(300);
    expect(commandLines()[0]).toEqual(["gsettings", "list-recursively", "org.gnome.desktop.session"]);
  });

  it("fails without throwing when gsettings is missing", async () => {
    const enoent = Object.assign(new Error("spawn gsettings ENOENT"), { code: "ENOENT" });
    mockCommands({ gsettings: enoent });
    const result = await collect("screen-lock/gnome.sh");
    expect(linuxScreenLock("gnome", result && result.screen).lockSeconds).toBe(-1);
  });
});

describe("screen-lock/cinnamon.sh and mate.sh", () => {
  it("read their own schemas", async () => {
    mockCommands({
      "org.cinnamon.desktop.session": fixture("cinnamon", "idle-600-delay-30", "session"),
      "org.cinnamon.desktop.screensaver": fixture("cinnamon", "idle-600-delay-30", "screensaver"),
    });
    expect(linuxScreenLock("cinnamon", (await collect("screen-lock/cinnamon.sh")).screen).lockSeconds).toBe(630);

    mockCommands({
      "org.mate.session": fixture("mate", "idle-10-delay-2", "session"),
      "org.mate.screensaver": fixture("mate", "idle-10-delay-2", "screensaver"),
      "org.mate.lockdown": fixture("mate", "idle-10-delay-2", "lockdown"),
    });
    expect(linuxScreenLock("mate", (await collect("screen-lock/mate.sh")).screen).lockSeconds).toBe(720);
  });
});

describe("screen-lock/kde.sh", () => {
  it("runs kreadconfig6 and kreadconfig5 through one sh each, unquoted", async () => {
    mockCommands({
      kreadconfig6: fixture("kde", "plasma6-timeout-10-grace-30", "kreadconfig6"),
      kreadconfig5: new Error("exit 127"),
    });
    const result = await collect("screen-lock/kde.sh");
    expect(result.screen.kreadconfig5).toBeUndefined();
    expect(linuxScreenLock("kde", result.screen).lockSeconds).toBe(630);

    const [sh, flag, script] = commandLines()[0];
    expect([sh, flag]).toEqual(["sh", "-c"]);
    expect(script).toBe(
      'for k in Autolock Timeout Lock LockGrace RequirePassword; do printf "%s=%s\\n" "$k" ' +
        '"$(kreadconfig6 --file kscreenlockerrc --group Daemon --key "$k" --default unset)"; done'
    );
  });
});

describe("screen-lock/xfce.sh", () => {
  it("collects the lockers, xfconf, light-locker and xset", async () => {
    mockCommands({
      pgrep: fixture("xfce", "light-locker-300", "lockers"),
      "xfconf-query": fixture("xfce", "light-locker-300", "xfconf"),
      "apps.light-locker": fixture("xfce", "light-locker-300", "lightLocker"),
      xset: fixture("xfce", "light-locker-300", "xset"),
    });
    const result = await collect("screen-lock/xfce.sh");
    expect(Object.keys(result.screen).sort()).toEqual(["lightLocker", "lockers", "xfconf", "xset"]);
    expect(linuxScreenLock("xfce", result.screen).lockSeconds).toBe(305);

    const pgrep = commandLines()[0][2];
    expect(pgrep).toBe(
      'pgrep -a -u "$(id -u)" -f "^([^ ]*/)?(xfce4-screensaver|light-locker)( |$)"'
    );
  });

  it("fails when no locker runs (pgrep exits 1)", async () => {
    mockCommands({
      pgrep: new Error("exit 1"),
      "xfconf-query": "exit=0",
      "apps.light-locker": fixture("xfce", "light-locker-300", "lightLocker"),
      xset: fixture("xfce", "light-locker-300", "xset"),
    });
    expect(linuxScreenLock("xfce", (await collect("screen-lock/xfce.sh")).screen).lockSeconds).toBe(-1);
  });
});

describe("screen-lock/cosmic.sh", () => {
  it("reads the user's file, then the system default", async () => {
    mockCommands({ XDG_CONFIG_HOME: "absent", XDG_DATA_DIRS: "Some(600000)" });
    const result = await collect("screen-lock/cosmic.sh");
    expect(result.screen).toEqual({ user: "absent", system: "Some(600000)" });
    expect(linuxScreenLock("cosmic", result.screen).lockSeconds).toBe(600);
  });
});

describe("session-desktop.sh", () => {
  it("saves logind's desktop", async () => {
    mockCommands({ loginctl: "ubuntu" });
    expect(await collect("session-desktop.sh")).toEqual({ session: { desktop: "ubuntu" } });
    expect(commandLines()[0]).toEqual(["loginctl", "show-session", "auto", "--property=Desktop", "--value"]);
  });
});
