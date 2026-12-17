import fs from "fs";
import path from "path";

// every IPC channel the page can call must check the frame it came from
// (V8-2481). This reads start.js, so a new handler without the check fails here
const src = fs.readFileSync(path.join(__dirname, "start.js"), "utf8");

// channels that only return a constant the app already shows
const EXEMPT = ["get:app:name"];

describe("ipcMain handlers", () => {
  const re = /ipcMain\.(?:on|handle)\(\s*"([^"]+)"/g;
  const channels = [];
  let m;
  while ((m = re.exec(src))) channels.push({ name: m[1], at: m.index });

  test("there are handlers to check", () => {
    expect(channels.length).toBeGreaterThan(10);
  });

  test.each(channels.map((c, i) => [c.name, i]))("%s checks the sender", (name, i) => {
    if (EXEMPT.includes(name)) return;
    const end = i + 1 < channels.length ? channels[i + 1].at : src.length;
    const body = src.slice(channels[i].at, end);
    expect(body).toMatch(/fromAppPage\(event\)/);
  });
});
