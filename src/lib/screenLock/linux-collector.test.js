import fs from "fs";
import path from "path";
import execa from "kmd-script/node_modules/execa";
import { compile, run } from "kmd-script/src";

// kmd-script runs every non-shelljs command through its own execa
jest.mock("kmd-script/node_modules/execa", () => jest.fn());

const SOURCES = path.join(__dirname, "../../sources/linux");
const collect = (script) => run(compile(fs.readFileSync(path.join(SOURCES, script), "utf8")));

// the keys each reader in linux.js expects under `screen`
const SAVES = {
  "screen-lock/gnome.sh": ["lockdown", "screensaver", "session"],
  "screen-lock/cinnamon.sh": ["screensaver", "session"],
  "screen-lock/mate.sh": ["lockdown", "screensaver", "session"],
  "screen-lock/kde.sh": ["kreadconfig5", "kreadconfig6"],
  "screen-lock/xfce.sh": ["lightLocker", "lockers", "xfconf", "xset"],
  "screen-lock/cosmic.sh": ["system", "user"],
};

beforeEach(() => execa.mockReset());

it("every script compiles and saves the keys its reader expects", async () => {
  // kmd JSON-parses each line, so one unescaped quote breaks a script
  const scripts = fs.readdirSync(path.join(SOURCES, "screen-lock")).map((f) => `screen-lock/${f}`);
  expect(scripts.sort()).toEqual(Object.keys(SAVES).sort());

  execa.mockResolvedValue({ stdout: "output" });
  for (const script of scripts) {
    const result = await collect(script);
    expect([script, Object.keys(result.screen).sort()]).toEqual([script, SAVES[script]]);
  }
  expect(await collect("session-desktop.sh")).toEqual({ session: { desktop: "output" } });
});

it("a failed command leaves the other reads intact", async () => {
  execa.mockImplementation(async (cmd, args) => {
    if (args.includes("org.gnome.desktop.lockdown")) throw new Error("exit 1");
    return { stdout: "output" };
  });
  const result = await collect("screen-lock/gnome.sh");
  expect(Object.keys(result.screen).sort()).toEqual(["screensaver", "session"]);
});
