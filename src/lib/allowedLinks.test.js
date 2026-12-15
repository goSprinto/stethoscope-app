import { readFileSync } from "fs";
import path from "path";
import { allowedPowershellTarget } from "./allowedLinks";

describe("allowedPowershellTarget", () => {
  test.each(["wf.msc", "services.msc", "gpedit.msc", "SystemPropertiesRemote", "WF.MSC", " services.msc "])(
    "allows %p",
    (text) => expect(allowedPowershellTarget(text)).not.toBeNull()
  );

  test.each([
    "Stop-Computer -Force",
    "Remove-Item -Recurse C",
    "wf.msc; calc",
    "wf.msc calc",
    "calc.exe",
    "",
    undefined,
    null,
  ])("refuses %p", (text) => expect(allowedPowershellTarget(text)).toBeNull());

  // the instructions must keep working
  test("allows every ps:// link in the instructions", () => {
    const yaml = readFileSync(path.join(__dirname, "../practices/instructions.en.yaml"), "utf8");
    const targets = [...yaml.matchAll(/\(ps:\/\/([^)]+)\)/g)].map((m) => m[1]);
    expect(targets.length).toBeGreaterThan(0);
    targets.forEach((target) => expect(allowedPowershellTarget(target)).not.toBeNull());
  });
});
