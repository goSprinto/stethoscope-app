import fs from "fs";
import path from "path";
import execa from "kmd-script/node_modules/execa";
import { compile, run } from "kmd-script/src";
import { windowsScreenLock } from "./windows";

// kmd-script runs every non-shelljs command through its own execa
jest.mock("kmd-script/node_modules/execa", () => jest.fn());

const source = (name) => fs.readFileSync(path.join(__dirname, "../../sources/win32", name), "utf8");
const fixture = (name) =>
  fs.readFileSync(
    path.join(__dirname, "../../__tests__/fixtures/screen-lock/win32", name),
    "utf8"
  );
const missingKey = () => Object.assign(new Error("reg exited 1"), { exitCode: 1 });

// every command screen-lock.sh runs, in order, with its canned output
const READS = [
  ["lock.inactivity", "reg query HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Policies\\System /v InactivityTimeoutSecs", missingKey()],
  ["lock.desktopPolicy", "reg query HKCU\\Software\\Policies\\Microsoft\\Windows\\Control Panel\\Desktop", fixture("reg-desktop-policy-600.txt")],
  ["lock.powerPolicy", "reg query HKLM\\SOFTWARE\\Policies\\Microsoft\\Power\\PowerSettings /s", missingKey()],
  ["lock.videoIdle", "powercfg /query SCHEME_CURRENT SUB_VIDEO VIDEOIDLE", fixture("powercfg-videoidle-600-300.txt")],
  ["lock.standbyIdle", "powercfg /query SCHEME_CURRENT SUB_SLEEP STANDBYIDLE", missingKey()],
  ["lock.consoleLock", "powercfg /qh SCHEME_CURRENT SUB_NONE CONSOLELOCK", fixture("powercfg-consolelock-on.txt")],
  ["lock.sleepStates", "powercfg /a", fixture("powercfg-a-s3.txt")],
  ["lock.userDesktop", "reg query HKCU\\Control Panel\\Desktop", fixture("reg-user-desktop-delay-900.txt")],
  ["lock.battery", "reg query HKLM\\SYSTEM\\CurrentControlSet\\Enum\\ACPI\\PNP0C0A", missingKey()],
];

const mockCommands = (byCommand) => {
  execa.mockImplementation(async (cmd, args) => {
    const key = [cmd, ...args].join(" ");
    const stdout = key in byCommand ? byCommand[key] : byCommand[cmd];
    if (stdout instanceof Error) throw stdout;
    if (stdout === undefined) throw new Error(`unexpected command ${key}`);
    return { stdout };
  });
};
const commandsRun = () => execa.mock.calls.map(([cmd, args]) => [cmd, ...args].join(" "));

beforeEach(() => {
  execa.mockReset();
  jest.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  console.error.mockRestore();
});

describe("win32/screen-lock.sh", () => {
  const collect = () => run(compile(source("screen-lock.sh")));

  it("runs each read once, with its arguments, and saves what came back", async () => {
    mockCommands(Object.fromEntries(READS.map(([, command, output]) => [command, output])));
    const result = await collect();

    expect(commandsRun()).toEqual(READS.map(([, command]) => command));
    const saved = Object.fromEntries(
      READS.filter(([, , output]) => typeof output === "string").map(([key, , output]) => [key.slice(5), output])
    );
    expect(result).toEqual({ lock: saved });
    // the screen saver Group Policy reaches the resolver: 600 s, though the user's is off
    expect(windowsScreenLock({ screensaverEnabled: "False" }, result).lockSeconds).toBe(600);
  });
});

describe("win32/screensaver.sh", () => {
  const collect = (output) => {
    mockCommands({ powershell: output });
    return run(compile(source("screensaver.sh")));
  };
  const desktop = (executable) =>
    [
      "Name                  : PC\\someone",
      "ScreenSaverActive     : True",
      "ScreenSaverSecure     : True",
      "ScreenSaverTimeout    : 1200",
      `ScreenSaverExecutable : ${executable}`,
    ].join("\r\n");

  it("saves the user's screen saver, including the executable", async () => {
    expect(await collect(desktop("C:\\Windows\\system32\\scrnsave.scr"))).toEqual({
      screensaverEnabled: "True",
      screenlockEnabled: "True",
      screenlockDelay: "1200",
      screensaverExecutable: "C:\\Windows\\system32\\scrnsave.scr",
    });
  });

  it("leaves the executable out when none is selected, wherever the line falls", async () => {
    expect((await collect(desktop(""))).screensaverExecutable).toBeUndefined();
    const notLast = `${desktop("")}\r\nOther                 : x`;
    expect((await collect(notLast)).screensaverExecutable).toBeUndefined();
  });
});
