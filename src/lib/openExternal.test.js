import { canOpenExternal } from "./openExternal";

describe("canOpenExternal", () => {
  test("opens https links on a Sprinto host", () => {
    expect(canOpenExternal("https://app.sprinto.com/connect")).toBe(true);
    expect(canOpenExternal("https://eu.sprinto.com/")).toBe(true);
  });

  test.each([
    ["a foreign host", "https://example.com/"],
    ["a lookalike host", "https://app.sprinto.com.evil.tld/"],
    ["a host with the Sprinto name as a prefix", "https://app.sprinto.com@evil.tld/"],
    ["plain http on a Sprinto host", "http://app.sprinto.com/"],
    ["a file: URL", "file:///etc/passwd"],
    ["a javascript: URL", "javascript:alert(1)"],
    ["not a URL", "nonsense"],
  ])("refuses %s", (_name, url) => {
    expect(canOpenExternal(url)).toBe(false);
    expect(canOpenExternal(url, { isDev: false })).toBe(false);
  });

  test("the local web app over http is for development builds only", () => {
    expect(canOpenExternal("http://localhost:5000/x")).toBe(false);
    expect(canOpenExternal("http://localhost:5000/x", { isDev: true })).toBe(true);
    expect(canOpenExternal("http://localhost:5001/x", { isDev: true })).toBe(false);
    expect(canOpenExternal("http://localhost.evil.tld:5000/x", { isDev: true })).toBe(false);
  });
});
