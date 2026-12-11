import fs from "fs";
import os from "os";
import path from "path";
import execa from "kmd-script/node_modules/execa";
import { compile, run } from "kmd-script/src";

// kmd-script runs every non-shelljs command through its own execa
jest.mock("kmd-script/node_modules/execa", () => jest.fn());
const realExeca = jest.requireActual("kmd-script/node_modules/execa");

const SOURCES = path.join(__dirname, "../../sources/linux");
const collect = (script) => run(compile(fs.readFileSync(path.join(SOURCES, script), "utf8")));

// each key a reader in linux.js expects under `screen`, and a part of the
// command that must produce it
const READS = {
  "screen-lock/gnome.sh": {
    lockdown: "gsettings list-recursively org.gnome.desktop.lockdown",
    screensaver: "gsettings list-recursively org.gnome.desktop.screensaver",
    session: "gsettings list-recursively org.gnome.desktop.session",
  },
  "screen-lock/cinnamon.sh": {
    screensaver: "gsettings list-recursively org.cinnamon.desktop.screensaver",
    session: "gsettings list-recursively org.cinnamon.desktop.session",
  },
  "screen-lock/mate.sh": {
    lockdown: "gsettings list-recursively org.mate.lockdown",
    screensaver: "gsettings list-recursively org.mate.screensaver",
    session: "gsettings list-recursively org.mate.session",
  },
  "screen-lock/kde.sh": {
    kreadconfig5: "kreadconfig5 --file kscreenlockerrc --group Daemon",
    kreadconfig6: "kreadconfig6 --file kscreenlockerrc --group Daemon",
  },
  "screen-lock/xfce.sh": {
    lightLocker: "gsettings list-recursively apps.light-locker",
    lockers: "(xfce4-screensaver|light-locker)",
    xfconf: "xfconf-query -c xfce4-screensaver -lv",
    xset: "xset q",
  },
  "screen-lock/cosmic.sh": {
    idle: "cosmic-idle",
    system: "XDG_DATA_DIRS",
    user: "XDG_CONFIG_HOME",
  },
};

beforeEach(() => execa.mockReset());

it("every script reads each key with the command its reader expects", async () => {
  // kmd JSON-parses each line, so one unescaped quote breaks a script
  const scripts = fs.readdirSync(path.join(SOURCES, "screen-lock")).map((f) => `screen-lock/${f}`);
  expect(scripts.sort()).toEqual(Object.keys(READS).sort());

  // every command answers with itself, so each saved key shows what ran
  execa.mockImplementation(async (cmd, args) => ({ stdout: [cmd, ...args].join(" ") }));
  for (const script of scripts) {
    const { screen } = await collect(script);
    expect([script, Object.keys(screen).sort()]).toEqual([script, Object.keys(READS[script]).sort()]);
    Object.entries(READS[script]).forEach(([key, command]) => {
      expect([script, key, screen[key]]).toEqual([script, key, expect.stringContaining(command)]);
    });
  }
  expect(await collect("session-desktop.sh")).toEqual({
    session: { desktop: "loginctl show-session auto --property=Desktop --value" },
  });
});

it("a failed command leaves the other reads intact", async () => {
  execa.mockImplementation(async (cmd, args) => {
    if (args.includes("org.gnome.desktop.lockdown")) throw new Error("exit 1");
    return { stdout: "output" };
  });
  const result = await collect("screen-lock/gnome.sh");
  expect(Object.keys(result.screen).sort()).toEqual(["screensaver", "session"]);
});

// the sh -c bodies, run by a real shell after kmd's unescaping: the mocks
// above never run them
const describeShell = process.platform === "win32" ? describe.skip : describe;
describeShell("scripts in a real shell", () => {
  const ENV = ["HOME", "PATH", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_DATA_DIRS"];
  const saved = {};
  let tmp;
  const write = (file, text, mode) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text, { mode });
  };
  // a stand-in for a tool, first on PATH
  const tool = (name, body) => write(path.join(tmp, "bin", name), `#!/bin/sh\n${body}\n`, 0o755);

  beforeEach(() => {
    execa.mockImplementation(realExeca);
    // tryExec logs each tool that isn't here
    jest.spyOn(console, "error").mockImplementation(() => {});
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "screen-lock-"));
    ENV.forEach((name) => {
      saved[name] = process.env[name];
      delete process.env[name];
    });
    process.env.HOME = path.join(tmp, "home");
    process.env.PATH = `${path.join(tmp, "bin")}:${saved.PATH}`;
    // dash, Debian's and Ubuntu's sh, splits words as POSIX says; macOS's
    // bash 3.2 also splits on a literal IFS character and hides such bugs
    const dash = ["/bin/dash", "/usr/bin/dash"].find((file) => fs.existsSync(file));
    if (dash) {
      fs.mkdirSync(path.join(tmp, "bin"), { recursive: true });
      fs.symlinkSync(dash, path.join(tmp, "bin", "sh"));
    }
  });
  afterEach(() => {
    ENV.forEach((name) => {
      if (saved[name] === undefined) delete process.env[name];
      else process.env[name] = saved[name];
    });
    fs.rmSync(tmp, { recursive: true, force: true });
    console.error.mockRestore();
  });

  const COSMIC_FILE = "cosmic/com.system76.CosmicIdle/v1/screen_off_time";

  it("COSMIC reads the first system default along XDG_DATA_DIRS", async () => {
    process.env.XDG_DATA_DIRS = `${tmp}/local:${tmp}/usr`;
    write(`${tmp}/local/${COSMIC_FILE}`, "Some(600000)");
    write(`${tmp}/usr/${COSMIC_FILE}`, "Some(900000)");
    expect((await collect("screen-lock/cosmic.sh")).screen).toMatchObject({
      user: "absent",
      system: "Some(600000)",
    });

    // the user's data dir comes first, and the user's config before all
    write(`${tmp}/home/.local/share/${COSMIC_FILE}`, "Some(300000)");
    write(`${tmp}/home/.config/${COSMIC_FILE}`, "None");
    expect((await collect("screen-lock/cosmic.sh")).screen).toMatchObject({
      user: "None",
      system: "Some(300000)",
    });
  });

  it("COSMIC marks files that aren't there", async () => {
    process.env.XDG_DATA_DIRS = `${tmp}/none`;
    expect((await collect("screen-lock/cosmic.sh")).screen).toMatchObject({
      user: "absent",
      system: "absent",
    });
  });

  it("KDE prints one Key=value line per key", async () => {
    tool("kreadconfig6", 'while [ $# -gt 0 ]; do [ "$1" = --key ] && k="$2"; shift; done; echo "v-$k"');
    expect((await collect("screen-lock/kde.sh")).screen.kreadconfig6).toBe(
      "Autolock=v-Autolock\nTimeout=v-Timeout\nLock=v-Lock\nLockGrace=v-LockGrace\nRequirePassword=v-RequirePassword"
    );
  });

  it("XFCE ends xfconf's output with its exit code", async () => {
    tool("xfconf-query", 'echo "/lock/enabled  false"');
    expect((await collect("screen-lock/xfce.sh")).screen.xfconf).toBe("/lock/enabled  false\nexit=0");
    tool("xfconf-query", 'echo "Failed to init libxfconf" >&2; exit 1');
    expect((await collect("screen-lock/xfce.sh")).screen.xfconf).toBe("Failed to init libxfconf\nexit=1");
  });
});
