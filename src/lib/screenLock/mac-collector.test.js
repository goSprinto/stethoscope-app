import fs from "fs";
import path from "path";
import execa from "kmd-script/node_modules/execa";
import { compile, run, setKmdEnv } from "kmd-script/src";
import { macScreenLock } from "./mac";

// kmd-script runs every non-shelljs command through its own execa
jest.mock("kmd-script/node_modules/execa", () => jest.fn());

const SCRIPT = path.join(__dirname, "../../sources/darwin/screen-lock.sh");
const fixture = (name) =>
  fs.readFileSync(
    path.join(__dirname, "../../__tests__/fixtures/screen-lock/darwin", name),
    "utf8"
  );

// the canned output of each command the collector runs, keyed by executable
const outputs = () => ({
  "/app/mac-screenlock-check/screenlock-check": fixture("helper-immediate.txt"),
  "/usr/bin/perl": fixture("sysadminctl-immediate.txt"),
  osascript: fixture("cfprefs-mdm-300.json"),
  "pmset -g": fixture("pmset-g.txt"),
  "pmset -g custom": fixture("pmset-custom-laptop-120.txt"),
});

const mockCommands = (byCommand) => {
  execa.mockImplementation(async (cmd, args) => {
    const key = cmd === "pmset" ? [cmd, ...args].join(" ") : cmd;
    const stdout = byCommand[key];
    if (stdout instanceof Error) throw stdout;
    if (stdout === undefined) throw new Error(`unexpected command ${key}`);
    return { stdout };
  });
};

const collect = () => run(compile(fs.readFileSync(SCRIPT, "utf8")));

beforeAll(() => {
  setKmdEnv({ FILE_BASE_PATH: "/app" });
});

beforeEach(() => {
  execa.mockReset();
  jest.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  console.error.mockRestore();
});

describe("darwin/screen-lock.sh", () => {
  it("compiles", () => {
    expect(() => compile(fs.readFileSync(SCRIPT, "utf8"))).not.toThrow();
  });

  it("saves every read under screen.*", async () => {
    const canned = outputs();
    mockCommands(canned);
    const result = await collect();
    expect(result).toEqual({
      screen: {
        helper: canned["/app/mac-screenlock-check/screenlock-check"],
        sysadminctl: canned["/usr/bin/perl"],
        prefs: canned.osascript,
        pmset: canned["pmset -g"],
        pmsetCustom: canned["pmset -g custom"],
      },
    });
    expect(macScreenLock(result.screen).lockSeconds).toBe(300);
  });

  it("passes the commands their arguments unquoted", async () => {
    mockCommands(outputs());
    await collect();
    const call = (cmd) => execa.mock.calls.find(([c]) => c === cmd)[1];

    expect(call("/usr/bin/perl")).toEqual([
      "-e",
      "alarm 5; exec @ARGV",
      "sh",
      "-c",
      "exec sysadminctl -screenLock status 2>&1 </dev/null",
    ]);
    const [lang, js, flag, script] = call("osascript");
    expect([lang, js, flag]).toEqual(["-l", "JavaScript", "-e"]);
    expect(script).toContain('$("com.apple.screensaver")');
    expect(script).not.toContain("\\");
  });

  it("keeps the other reads when one command fails", async () => {
    const canned = outputs();
    mockCommands({ ...canned, "/app/mac-screenlock-check/screenlock-check": new Error("ENOENT") });
    const result = await collect();
    expect(result.screen.helper).toBeUndefined();
    expect(result.screen.prefs).toBe(canned.osascript);
    expect(result.screen.pmsetCustom).toBe(canned["pmset -g custom"]);
    expect(macScreenLock(result.screen).lockSeconds).toBe(300);
  });
});
