// Display sleep timer in minutes for the screen lock check, from
// `pmset -g custom`, which lists every power source. A laptop is judged by
// its shortest finite timer: "never" on AC is the common setup for a docked
// laptop and must not fail it when battery sleeps the display. UPS Power is
// ignored because it only applies during an outage. Falls back to the active
// source (`pmset -g`). Returns 0 when every source is "never", -1 when no
// value is available.
export function parsePmsetCustom(custom) {
  const sources = {};
  let current = null;
  String(custom || "")
    .split(/\r?\n/)
    .forEach((line) => {
      const header = /^(\S.*?)\s*:\s*$/.exec(line);
      if (header) {
        current = header[1].toLowerCase();
        sources[current] = sources[current] || {};
        return;
      }
      const setting = /^\s+(\w+)\s+(\d+)/.exec(line);
      if (current && setting) {
        sources[current][setting[1]] = parseInt(setting[2], 10);
      }
    });
  return sources;
}

const APPLICABLE_SOURCES = ["battery power", "ac power"];

export default function displaySleepMinutes(custom, active) {
  const sources = parsePmsetCustom(custom);
  const values = APPLICABLE_SOURCES.map(
    (name) => sources[name] && sources[name].displaysleep
  ).filter((v) => typeof v === "number");

  if (!values.length) {
    const match = /displaysleep\s+(\d+)/.exec(String(active || ""));
    const fallback = parseInt(match ? match[1] : active, 10);
    return Number.isNaN(fallback) ? -1 : fallback;
  }
  const finite = values.filter((v) => v > 0);
  return finite.length ? Math.min(...finite) : 0;
}
