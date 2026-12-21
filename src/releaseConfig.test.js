import fs from "fs";
import path from "path";
import pkg from "../package.json";

const root = path.join(__dirname, "..");

describe("release configuration (V8-2296)", () => {
  test("every bitlocker file listed in extraResources exists", () => {
    const files = pkg.build.win.extraResources.filter((f) => f.startsWith("bitlocker-status/"));
    expect(files.length).toBeGreaterThan(0);
    files.forEach((f) => expect(fs.existsSync(path.join(root, f))).toBe(true));
  });

  test("CI runs on a Node version Electron 44 can install on", () => {
    const wf = fs.readFileSync(path.join(root, ".github/workflows/validate-push.yml"), "utf8");
    const major = Number(wf.match(/node-version:\s*'?(\d+)/)[1]);
    expect(major).toBeGreaterThanOrEqual(22);
  });

  test("notarization with an API key passes the key id", () => {
    const src = fs.readFileSync(path.join(root, "scripts/maybeNotarize.js"), "utf8");
    expect(src).toContain("appleApiKeyId");
  });

  test("the auto launcher has no platform check that cannot be true", () => {
    const src = fs.readFileSync(path.join(root, "src/AutoLauncher.js"), "utf8");
    expect(src).not.toMatch(/=== "windows"/);
  });
});
