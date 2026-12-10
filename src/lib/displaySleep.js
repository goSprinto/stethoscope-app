// Display sleep timer in minutes for the screen lock check, from
// `pmset -g custom`, which lists every power source. A laptop is judged by
// its weakest source, which also keeps the result stable between scans on
// battery and on AC: "never" (0) on battery or AC means never, otherwise the
// longest timer. A docked laptop set to "never" on AC never locks at the desk.
// UPS Power is ignored because it only applies during an outage. Falls back to
// the active source (`pmset -g`). Returns -1 when no value is available.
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
  if (values.includes(0)) return 0;
  return Math.max(...values);
}
