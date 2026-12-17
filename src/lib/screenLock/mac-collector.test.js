import fs from "fs";
import path from "path";
import vm from "vm";
import execa from "kmd-script/node_modules/execa";
import { compile, run } from "kmd-script/src";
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

// the app's own kmd commands; the install folder is read once, as they load
beforeAll(() => {
  delete process.env.STETHOSCOPE_ENV;
  process.resourcesPath = "/app";
  require("../scripts");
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

  it("reads idleTime from the profile only when forced, otherwise from this Mac's own setting", async () => {
    mockCommands(outputs());
    await collect();
    const script = execa.mock.calls.find(([c]) => c === "osascript")[1][3];

    // run the JXA against a fake CFPreferences: the profile layer says 1800,
    // any user layer 60, and only this Mac's own (ByHost) setting 600
    const CURRENT_USER = {};
    const CURRENT_HOST = {};
    const evaluate = (forced) => {
      const reads = [];
      const $ = (s) => s;
      $.kCFPreferencesCurrentUser = CURRENT_USER;
      $.kCFPreferencesCurrentHost = CURRENT_HOST;
      $.CFPreferencesAppValueIsForced = (key) => forced.includes(key);
      $.CFPreferencesCopyAppValue = (key) => {
        reads.push(["app", key]);
        return forced.includes(key) ? 1800 : 60;
      };
      $.CFPreferencesCopyValue = (key, domain, user, host) => {
        reads.push(["host", key]);
        return user === CURRENT_USER && host === CURRENT_HOST ? 600 : null;
      };
      const ObjC = {
        import: () => {},
        castRefToObject: (v) => ({ isNil: () => v === null || v === undefined, v }),
        deepUnwrap: (o) => o.v,
      };
      return { out: JSON.parse(vm.runInNewContext(script, { $, ObjC })), reads };
    };

    const forced = evaluate(["idleTime"]);
    expect(forced.out.idleTime).toEqual({ value: 1800, forced: true });
    expect(forced.reads).toContainEqual(["app", "idleTime"]);
    expect(forced.reads).not.toContainEqual(["host", "idleTime"]);

    const own = evaluate([]);
    expect(own.out.idleTime).toEqual({ value: 600, forced: false });
    expect(own.reads).toContainEqual(["host", "idleTime"]);
    expect(own.reads).not.toContainEqual(["app", "idleTime"]);
  });

  it("loses only the sysadminctl fallback when perl fails", async () => {
    const canned = outputs();
    mockCommands({ ...canned, "/usr/bin/perl": new Error("ENOENT") });
    const result = await collect();
    expect(result.screen.sysadminctl).toBeUndefined();
    expect(result.screen.helper).toBe(canned["/app/mac-screenlock-check/screenlock-check"]);
    expect(result.screen.prefs).toBe(canned.osascript);
    expect(result.screen.pmsetCustom).toBe(canned["pmset -g custom"]);
    expect(macScreenLock(result.screen).lockSeconds).toBe(300);
  });

  it("fails rather than passes when the helper and perl both fail", async () => {
    mockCommands({
      ...outputs(),
      "/app/mac-screenlock-check/screenlock-check": new Error("ENOENT"),
      "/usr/bin/perl": new Error("ENOENT"),
    });
    const result = await collect();
    expect(macScreenLock(result.screen).lockSeconds).toBe(-1);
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
