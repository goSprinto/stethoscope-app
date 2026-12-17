const pkg = require("../package.json");

// these fuses are flipped at build time. A removed or flipped one would let a
// local program run the signed app as plain Node or attach the inspector
describe("Electron fuses", () => {
  test("the hardening fuses are set", () => {
    expect(pkg.build.electronFuses).toMatchObject({
      runAsNode: false,
      enableNodeOptionsEnvironmentVariable: false,
      enableNodeCliInspectArguments: false,
      enableCookieEncryption: true,
      enableEmbeddedAsarIntegrityValidation: true,
      onlyLoadAppFromAsar: true,
    });
  });
});
