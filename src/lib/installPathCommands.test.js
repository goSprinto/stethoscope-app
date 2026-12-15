/**
 * @jest-environment node
 */
import { readFileSync } from "fs";
import path from "path";

// kmd-script runs every non-shelljs command through its own execa
jest.mock("kmd-script/node_modules/execa", () => jest.fn());

describe("commands run from the install folder, inside the user's profile", () => {
  const { resourcesPath } = process;
  const env = process.env.STETHOSCOPE_ENV;
  afterAll(() => {
    process.resourcesPath = resourcesPath;
    process.env.STETHOSCOPE_ENV = env;
  });

  describe.each(["O'Brien", "Name (Co)", "Name(Co", "x[1", "R&D $1"])("for %s", (profile) => {
    let execa;
    let collect;
    const exe = (file) => path.resolve(process.resourcesPath + path.sep + file);
    const commands = () => execa.mock.calls.map(([cmd, args]) => [cmd, ...args]);

    // the install folder is read once, when the modules load
    beforeEach(() => {
      delete process.env.STETHOSCOPE_ENV;
      process.resourcesPath = `C:\\Users\\${profile}\\AppData\\Local\\Programs\\DrSprinto\\resources`;
      jest.resetModules();
      execa = require("kmd-script/node_modules/execa");
      execa.mockImplementation(async (cmd) => ({ stdout: cmd.endsWith("status.exe") ? "ON" : "other" }));
      require("./scripts");
      const { compile, run } = require("kmd-script/src");
      collect = (name) =>
        run(compile(readFileSync(path.join(__dirname, `../sources/win32/${name}.sh`), "utf8")));
    });

    it("reads BitLocker", async () => {
      expect(await collect("bitlocker")).toEqual({ bitlockerStatus: "ON" });
      expect(commands()).toEqual([[exe("\\bitlocker-status\\bitlocker-status.exe")]]);
    });

    it("runs both encryption tools for the debug info", async () => {
      const { debug } = await collect("debug");
      expect(Object.keys(debug)).toEqual(["avProducts", "bitlocker", "os", "screensaver", "verastatus"]);
      expect(commands()).toContainEqual([exe("\\bitlocker-status\\bitlocker-status.exe")]);
      expect(commands()).toContainEqual([exe("\\verastatus\\VeraStatus.exe")]);
    });
  });

  it("names a command that failed without its path", () => {
    const { commandName } = require("./scripts");
    expect(commandName("'C:\\Users\\O'\\''Brien\\app\\bitlocker-status.exe' -v")).toBe("bitlocker-status.exe");
    expect(commandName("'C:\\Program Files\\app\\tool.exe' 'an arg'")).toBe("tool.exe");
    expect(commandName("reg query 'HKCU\\Desktop'")).toBe("reg");
  });
});
