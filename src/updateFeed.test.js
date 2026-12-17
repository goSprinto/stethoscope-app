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
});

describe("linux .deb dependencies", () => {
  const depends = pkg.build.deb.depends;

  // Electron cannot start without these. Plain libasound2 must not come first:
  // on Ubuntu 24.04 apt can then satisfy it with liboss4-salsa-asound2, which
  // lacks symbols Electron needs, and the app crashes at launch
  it("lists the sound and graphics libraries the app needs to start", () => {
    expect(depends).toContain("libasound2t64 | libasound2");
    expect(depends).toContain("libgbm1");
  });

  it("lists the packages that provide the commands the Linux readers run", () => {
    expect(depends).toEqual(expect.arrayContaining(["util-linux", "procps"]));
  });
});
