import displaySleepMinutes from "../displaySleep";
import { parseLockHelper, parseSysadminctl } from "./mac";
import { parsePowercfgQuery, parsePowerPolicy, regValues } from "./windows";
import { parseCosmicScreenOff, parseLockers, parseXfconf, parseXsetTimeout } from "./linux";
import { asObject } from "./common";
import { READING_SOURCE } from "../../constants";

// What decided a lock time, for the report's readings: `source` names the
// timer that locks first, `managed` says whether an MDM profile or Group
// Policy sets it (null when the platform can't tell), and `readable` is false
// when an input that could decide the lock time couldn't be read, so a -1 can
// be told apart from "never locks". The lock time itself stays the readers'.

const locks = (seconds) => typeof seconds === "number" && seconds > 0;

// macOS: lock = min(screen saver idle, display sleep) + password delay
export function macLockReading(raw, result) {
  const screen = asObject(raw);
  let prefsReadable = true;
  try {
    const prefs = JSON.parse(String(screen.prefs || ""));
    prefsReadable = Boolean(prefs) && typeof prefs === "object";
  } catch (e) {
    prefsReadable = false;
  }
  const displayReadable = displaySleepMinutes(screen.pmsetCustom, screen.pmset) >= 0;
  // the keybag answers on every Mac; without it the password delay is a guess
  const passwordReadable =
    parseLockHelper(screen.helper).delay !== null ||
    parseSysadminctl(screen.sysadminctl).delay !== null;

  let source = null;
  let managed = null;
  if (locks(result.lockSeconds)) {
    const timer = result.lockSeconds - result.passwordDelay;
    if (locks(result.idleSeconds) && result.idleSeconds === timer) {
      source = READING_SOURCE.SCREEN_SAVER;
      managed = result.idleManaged === true;
    } else {
      source = READING_SOURCE.DISPLAY_SLEEP;
    }
  }
  return { source, managed, readable: prefsReadable && displayReadable && passwordReadable };
}

const hasValue = (value) => value !== undefined && value !== null && value !== "";

// Windows: lock = min(inactivity limit, secure screen saver, sleep with
// sign-in on wake). The inactivity limit is itself a policy value.
export function windowsLockReading(screensaver, collected, result) {
  const user = asObject(screensaver);
  const lock = asObject(asObject(collected).lock);
  const desktopPolicy = regValues(lock.desktopPolicy);
  const powerPolicy = parsePowerPolicy(lock.powerPolicy);
  const consoleLock = parsePowercfgQuery(lock.consoleLock);
  const standbyIdle = parsePowercfgQuery(lock.standbyIdle);

  let source = null;
  let managed = null;
  if (locks(result.lockSeconds)) {
    if (result.inactivitySeconds === result.lockSeconds) {
      source = READING_SOURCE.INACTIVITY_LIMIT;
      managed = true;
    } else if (result.screenSaverSeconds === result.lockSeconds) {
      source = READING_SOURCE.SCREEN_SAVER;
      managed = hasValue(desktopPolicy.screensavetimeout);
    } else {
      source = READING_SOURCE.SLEEP;
      managed = ["standbyIdle", "consoleLock", "videoIdle"].some((name) =>
        ["ac", "dc"].some((power) => hasValue(powerPolicy[name][power]))
      );
    }
  }
  // Win32_Desktop always lists the user's screen saver, and powercfg always
  // answers for the current plan; an empty answer is a failed read
  const readable =
    hasValue(user.screensaverEnabled) && consoleLock.ac !== null && standbyIdle.ac !== null;
  return { source, managed, readable };
}

// Linux: the desktop's own locker decides, so the source is the desktop.
// Whether a setting is locked down by an admin isn't read.
export function linuxLockReading(kind, raw, result) {
  const screen = asObject(raw);
  let readable;
  switch (kind) {
    case "gnome":
    case "cinnamon":
    case "mate":
      // gsettings answers with the schema defaults, so a missing key means
      // gsettings didn't answer
      readable = result.idleDelay !== null && result.lockEnabled !== null;
      break;
    case "kde":
      readable = result.settings !== null && result.settings !== undefined;
      break;
    case "xfce": {
      const lockers = parseLockers(screen.lockers);
      readable =
        (!lockers.xfceScreensaver || parseXfconf(screen.xfconf) !== null) &&
        (!lockers.lightLocker || parseXsetTimeout(screen.xset) !== null);
      break;
    }
    case "cosmic": {
      // the system file is only read when the user has none
      const user = parseCosmicScreenOff(screen.user);
      const used = user === "absent" ? parseCosmicScreenOff(screen.system) : user;
      readable = !result.idleRunning || used !== undefined;
      break;
    }
    default:
      readable = false;
  }
  return {
    source: locks(result.lockSeconds) ? kind : null,
    managed: null,
    readable,
  };
}
