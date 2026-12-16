import pkg from "../package.json";
import { readFileSync } from "fs";
import path from "path";
import yaml from "js-yaml";

// electron-updater fetches latest*.yml, and the sha512 it checks the download
// against, from these URLs; over http a network attacker controls both (V8-2209)
describe("update feed", () => {
  it("publishes every update feed over https", () => {
    const urls = pkg.build.publish.map(({ url }) => url);
    expect(urls.length).toBeGreaterThan(0);
    urls.forEach((url) => expect(url).toMatch(/^https:\/\//));
  });

  it("uses https for the dev update feed", () => {
    const devFeed = yaml.load(
      readFileSync(path.join(__dirname, "../dev-app-update.yml"), "utf8")
    );
    expect(devFeed.url).toMatch(/^https:\/\//);
  });

  // electron-updater checks a downloaded Windows installer's Authenticode
  // signer only if app-update.yml carries publisherName. electron-builder
  // writes it from build.win.signtoolOptions.publisherName; with the custom
  // sign hook it cannot read the name from the certificate, so it must be set
  // (V8-2596, V8-2295)
  describe("Windows update signature check", () => {
    const win = pkg.build.win;

    it("names the publisher whose signature an update must carry", () => {
      expect(win.signtoolOptions.publisherName).toEqual([
        "Sprinto Technologies Private Limited",
      ]);
    });

    it("does not turn the signature check off", () => {
      expect(win.verifyUpdateCodeSignature).not.toBe(false);
    });

    // electron-builder reads the name from azureSignOptions when it is set and
    // ignores signtoolOptions, so moving there would silently drop the name
    it("signs with signtool, not Azure, so the name above is the one used", () => {
      expect(win.azureSignOptions).toBeUndefined();
    });

    it("sets no publisherName on a publish entry, which would override it", () => {
      pkg.build.publish.forEach((entry) =>
        expect(entry.publisherName).toBeUndefined()
      );
    });
  });
});
