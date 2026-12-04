import fs from "fs";
import path from "path";
import displaySleepMinutes, { parsePmsetCustom } from "./displaySleep";

const fixture = (name) =>
  fs.readFileSync(
    path.join(__dirname, "../__tests__/fixtures/screen-lock/darwin", name),
    "utf8"
  );

const custom = (battery, ac) => `Battery Power:
 Sleep On Power Button 1
 standby              1
 displaysleep         ${battery}
 sleep                1
AC Power:
 Sleep On Power Button 1
 displaysleep         ${ac}
 disksleep            10`;

describe("parsePmsetCustom", () => {
  it("reads every power source", () => {
    const sources = parsePmsetCustom(fixture("pmset-custom-laptop-120.txt"));
    expect(Object.keys(sources)).toEqual(["battery power", "ac power"]);
    expect(sources["battery power"].displaysleep).toBe(120);
    expect(sources["ac power"].displaysleep).toBe(120);
  });
});

describe("displaySleepMinutes", () => {
  it("takes the shortest finite timer across power sources", () => {
    expect(displaySleepMinutes(custom(2, 10), "2")).toBe(2);
    expect(displaySleepMinutes(custom(10, 2), "2")).toBe(2);
  });

  it("does not let never (0) on AC fail a laptop", () => {
    expect(displaySleepMinutes(custom(2, 0), "0")).toBe(2);
    expect(displaySleepMinutes(fixture("pmset-custom-laptop-ac-never.txt"))).toBe(2);
  });

  it("is never (0) when every source is never", () => {
    expect(displaySleepMinutes(custom(0, 0), "0")).toBe(0);
  });

  it("handles a desktop Mac with only AC power", () => {
    expect(displaySleepMinutes("AC Power:\n displaysleep         5\n", "5")).toBe(5);
  });

  it("ignores UPS power, which only applies during an outage", () => {
    expect(displaySleepMinutes(fixture("pmset-custom-desktop-ups.txt"))).toBe(0);
  });

  it("falls back to the active value (number or raw pmset -g), then -1", () => {
    expect(displaySleepMinutes(undefined, "7")).toBe(7);
    expect(displaySleepMinutes("", fixture("pmset-g.txt"))).toBe(120);
    expect(displaySleepMinutes("", "-1")).toBe(-1);
    expect(displaySleepMinutes(undefined, undefined)).toBe(-1);
  });
});
