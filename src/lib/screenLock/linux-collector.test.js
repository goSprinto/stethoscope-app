import fs from "fs";
import path from "path";
import execa from "kmd-script/node_modules/execa";
import { compile, run } from "kmd-script/src";
import { linuxScreenLock } from "./linux";

// kmd-script runs every non-shelljs command through its own execa
jest.mock("kmd-script/node_modules/execa", () => jest.fn());

const SCRIPT = path.join(__dirname, "../../sources/linux/screen.sh");
const fixture = (name) =>
  fs.readFileSync(path.join(__dirname, "../../__tests__/fixtures/screen-lock/linux/ubuntu-gnome", name), "utf8");

// the canned output of each command the collector runs
const outputs = () => ({
  "gsettings list-recursively org.gnome.desktop.session": fixture("session.txt"),
  "gsettings list-recursively org.gnome.desktop.screensaver": fixture("screensaver.txt"),
  "gsettings list-recursively org.gnome.desktop.lockdown": fixture("lockdown.txt"),
  "loginctl show-session auto --property=Desktop --value": "ubuntu",
});

const mockCommands = (byCommand) => {
  execa.mockImplementation(async (cmd, args) => {
    const key = [cmd, ...args].join(" ");
    const stdout = byCommand[key];
    if (stdout instanceof Error) throw stdout;
    if (stdout === undefined) throw new Error(`unexpected command ${key}`);
    return { stdout };
  });
};

const collect = () => run(compile(fs.readFileSync(SCRIPT, "utf8")));
const GNOME = { XDG_CURRENT_DESKTOP: "ubuntu:GNOME" };

beforeEach(() => {
  execa.mockReset();
  jest.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  console.error.mockRestore();
});

describe("linux/screen.sh", () => {
  it("compiles", () => {
    expect(() => compile(fs.readFileSync(SCRIPT, "utf8"))).not.toThrow();
  });

  it("saves every read under screen.*", async () => {
    const canned = outputs();
    mockCommands(canned);
    const result = await collect();
    expect(result).toEqual({
      screen: {
        session: canned["gsettings list-recursively org.gnome.desktop.session"],
        screensaver: canned["gsettings list-recursively org.gnome.desktop.screensaver"],
        lockdown: canned["gsettings list-recursively org.gnome.desktop.lockdown"],
        loginctlDesktop: "ubuntu",
      },
    });
    expect(linuxScreenLock(result.screen, GNOME).lockSeconds).toBe(300);
  });

  it("keeps the other reads when one command fails", async () => {
    const canned = outputs();
    mockCommands({ ...canned, "loginctl show-session auto --property=Desktop --value": new Error("no logind") });
    const result = await collect();
    expect(result.screen.loginctlDesktop).toBeUndefined();
    expect(linuxScreenLock(result.screen, GNOME).lockSeconds).toBe(300);
  });

  it("fails without throwing when gsettings is missing", async () => {
    const enoent = Object.assign(new Error("spawn gsettings ENOENT"), { code: "ENOENT" });
    mockCommands({
      "gsettings list-recursively org.gnome.desktop.session": enoent,
      "gsettings list-recursively org.gnome.desktop.screensaver": enoent,
      "gsettings list-recursively org.gnome.desktop.lockdown": enoent,
      "loginctl show-session auto --property=Desktop --value": "ubuntu",
    });
    const result = await collect();
    expect(linuxScreenLock(result && result.screen, GNOME).lockSeconds).toBe(-1);
  });
});
