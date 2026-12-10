import displaySleepMinutes from "../displaySleep";
import { NOT_LOCKED, asObject, firstDefined, shortestTimer, toNumber } from "./common";

// Output of mac-screenlock-check, which reads the password grace period from
// MobileKeyBag. delay: seconds, NOT_LOCKED when the password is off, null when
// the output could not be read.
export function parseLockHelper(output) {
  const text = String(output || "");
  const enabled = /Screenlock enabled:\s*(\d)/.exec(text);
  const after = /Screenlock starts after:\s*(-?\d+)\s*secs/.exec(text);
  if (!enabled) return { delay: null };
  if (enabled[1] !== "1") return { delay: NOT_LOCKED };
  const delay = after ? parseInt(after[1], 10) : null;
  return { delay: delay !== null && delay < 0 ? NOT_LOCKED : delay };
}

// `sysadminctl -screenLock status` (logged on STDERR, prefixed with a
// timestamp): "screenLock delay is immediate", "... is 300 seconds" or
// "screenLock is off"
export function parseSysadminctl(output) {
  const text = String(output || "");
  if (/screenLock delay is immediate/i.test(text)) return { delay: 0 };
  const seconds = /screenLock delay is (\d+) seconds?/i.exec(text);
  if (seconds) return { delay: parseInt(seconds[1], 10) };
  if (/screenLock is (off|disabled)/i.test(text)) return { delay: NOT_LOCKED };
  return { delay: null };
}

// JSON from the CFPreferences read in screen-lock.sh: per key, the effective
// value and whether a configuration profile forces it. Booleans become 0/1;
// a missing or unreadable value stays undefined.
export function parseScreensaverPrefs(output) {
  let prefs;
  try {
    prefs = asObject(JSON.parse(String(output || "")));
  } catch (e) {
    prefs = {};
  }
  const read = (key) => {
    const pref = asObject(prefs[key]);
    const value = toNumber(pref.value);
    return { value: value === null ? undefined : value, forced: pref.forced === true };
  };
  return {
    idleTime: read("idleTime"),
    askForPassword: read("askForPassword"),
    askForPasswordDelay: read("askForPasswordDelay"),
  };
}

// Seconds between the screen saver or display sleep starting and the password
// being required. The keybag (helper, then sysadminctl) is what macOS checks
// on unlock; a profile's values are what the admin asked for. When they
// disagree the weaker lock counts: a forced "password off" or a live "off"
// means not locked, otherwise the longer of the two delays.
export function passwordDelaySeconds({ helper, sysadminctl, managed }) {
  if (managed.askForPassword === 0) return NOT_LOCKED;
  const observed = firstDefined(helper.delay, sysadminctl.delay);
  if (observed === NOT_LOCKED) return NOT_LOCKED;
  const forced =
    typeof managed.askForPasswordDelay === "number" && managed.askForPasswordDelay >= 0
      ? Math.round(managed.askForPasswordDelay)
      : undefined;
  const known = [observed, forced].filter((v) => typeof v === "number");
  return known.length ? Math.max(...known) : NOT_LOCKED;
}

// Lock time = min(screen saver idle, display sleep) + password delay, in
// seconds; NOT_LOCKED when the screen never locks or nothing could be read.
export function macScreenLock(raw) {
  const screen = asObject(raw);
  const prefs = parseScreensaverPrefs(screen.prefs);
  // the user's own askForPasswordDelay is stale since the keybag took over;
  // only a profile's value is enforced
  const forced = (pref) => (pref.forced ? pref.value : undefined);

  const delay = passwordDelaySeconds({
    helper: parseLockHelper(screen.helper),
    sysadminctl: parseSysadminctl(screen.sysadminctl),
    managed: {
      askForPassword: forced(prefs.askForPassword),
      askForPasswordDelay: forced(prefs.askForPasswordDelay),
    },
  });

  // payload fields are Int; a real-valued idleTime must not reject the scan
  const idleSeconds =
    prefs.idleTime.value === undefined ? undefined : Math.round(prefs.idleTime.value);
  const displayMinutes = displaySleepMinutes(screen.pmsetCustom, screen.pmset);
  const timer = shortestTimer([
    idleSeconds,
    displayMinutes > 0 ? displayMinutes * 60 : null,
  ]);

  const lockSeconds = timer > 0 && delay >= 0 ? timer + delay : NOT_LOCKED;
  return {
    lockSeconds,
    passwordDelay: delay,
    idleSeconds: idleSeconds === undefined ? null : idleSeconds,
    idleManaged: prefs.idleTime.forced,
    displaySleepSeconds: displayMinutes > 0 ? displayMinutes * 60 : displayMinutes,
  };
}
