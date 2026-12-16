/**
 * @jest-environment node
 */
import fs from "fs";
import os from "os";
import path from "path";

let mockUserData;
jest.mock("electron", () => ({ app: { getPath: () => mockUserData } }));

const DAY = 24 * 60 * 60 * 1000;
const settle = () => new Promise((resolve) => setTimeout(resolve, 100));

// each call is one launch of the packaged app, with the real file rotation
function launch() {
  jest.resetModules();
  delete global.log;
  delete process.env.STETHOSCOPE_ENV;
  return require("./logger").default;
}

async function quit(log) {
  await settle();
  log.close();
  await settle();
}

describe("logger", () => {
  const env = process.env.STETHOSCOPE_ENV;
  let root;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "logger-"));
    mockUserData = root;
    jest.spyOn(console._stdout, "write").mockReturnValue(true);
  });

  afterEach(() => {
    jest.restoreAllMocks();
    delete global.log;
    process.env.STETHOSCOPE_ENV = env;
    fs.rmSync(root, { recursive: true, force: true });
  });

  it.each(["Name(Co", "Name)", "x[1", "Name (Co)", "Name"])(
    "starts on the first and later launches when the profile folder is %s",
    async (profile) => {
      mockUserData = path.join(root, profile, "DrSprinto");
      let log;
      for (const message of ["first launch", "second launch"]) {
        log = launch();
        log.error(message);
        await quit(log);
      }

      const written = fs.readFileSync(log.getLogFile(), "utf8");
      expect(written).toContain("first launch");
      expect(written).toContain("second launch");
    }
  );

  it("writes a file a day, zips it, and removes it after 3 days", async () => {
    const start = Date.now();
    const now = jest.spyOn(Date, "now");
    const log = launch();
    const files = [];
    for (let day = 0; day < 5; day++) {
      now.mockReturnValue(start + day * DAY);
      log.error(`day ${day}`);
      files.push(path.basename(log.getLogFile()));
      await settle();
    }
    await quit(log);

    const left = fs.readdirSync(root).filter((name) => !name.startsWith("."));
    expect(left.sort()).toEqual([
      `${files[2]}.gz`,
      `${files[3]}.gz`,
      files[4],
    ]);
  });

  it("removes logs over 3 days old that an earlier version left", async () => {
    const day = (ago) => new Date(Date.now() - ago * DAY).toLocaleDateString("sv");
    const old = [`application-${day(5)}.log`, `application-${day(5)}.log.1`, `application-${day(9)}.log.gz`];
    const kept = [`application-${day(1)}.log.gz`, "application-notes.log", "settings.json"];
    [...old, ...kept].forEach((name) => fs.writeFileSync(path.join(root, name), ""));
    const stuck = `application-${day(20)}.log`; // can't be removed like a file
    fs.mkdirSync(path.join(root, stuck));

    const log = launch();
    log.error("still logging");
    await quit(log);

    const left = fs.readdirSync(root).filter((name) => !name.startsWith("."));
    expect(left.sort()).toEqual([...kept, stuck, path.basename(log.getLogFile())].sort());
    expect(fs.readFileSync(log.getLogFile(), "utf8")).toContain("still logging");
  });

  // Windows reports a bad log file only on the first write, so log twice
  async function expectConsoleLogs(log) {
    log.error("first");
    await settle();
    log.error("still logging");
    await settle();
    expect(console._stdout.write).toHaveBeenCalledWith(
      expect.stringContaining("still logging")
    );
  }

  it("keeps the app running on console logs when the log folder can't be used", async () => {
    mockUserData = path.join(root, "not-a-folder");
    fs.writeFileSync(mockUserData, "");

    await expectConsoleLogs(launch());
  });

  it("keeps the app running on console logs when the log file can't be opened", async () => {
    const log = launch();
    const file = log.getLogFile();
    await quit(log);
    fs.rmSync(file, { force: true });
    fs.mkdirSync(file);

    await expectConsoleLogs(launch());
  });
});
