import { NOT_LOCKED, asObject } from "./common";

// Each desktop has its own locker and settings; a reader per desktop turns the
// raw output of sources/linux/screen-lock/<desktop>.sh into the seconds of
// idle until the screen is locked. Every reader returns NOT_LOCKED when the
// locker is off, idle is "never", or a value can't be read: gsettings answers
// with GNOME's defaults (300 s, lock on) on any desktop, so a value is only
// trusted from the desktop that uses it.

// `gsettings list-recursively <schema>` prints one "schema key value" line per
// key, child schemas included. Numbers carry a GVariant type prefix
// ("uint32 300"), booleans and strings are bare. Returns the keys of `schema`
// only; a missing or unreadable key is absent.
export function parseGsettings(output, schema) {
  const values = {};
  String(output || "")
    .split(/\r?\n/)
    .forEach((line) => {
      const match = /^\s*(\S+)\s+(\S+)\s+(.*?)\s*$/.exec(line);
      if (!match || match[1] !== schema) return;
      const [, , key, raw] = match;
      const number = /^(?:(?:u?int(?:16|32|64)|byte|double)\s+)?(-?\d+(?:\.\d+)?)$/.exec(raw);
      if (raw === "true" || raw === "false") values[key] = raw === "true";
      else if (number) values[key] = Number(number[1]);
      else values[key] = raw;
    });
  return values;
}

const seconds = (value) => (typeof value === "number" && value >= 0 ? Math.round(value) : null);
const bool = (value) => (typeof value === "boolean" ? value : null);

// ---- which desktop ------------------------------------------------------

// XDG_CURRENT_DESKTOP lists desktop names, most specific first
// ("ubuntu:GNOME", "Budgie:GNOME", "X-Cinnamon"). A name of another desktop
// wins over GNOME, which desktops built on GNOME add at the end. Budgie and
// Unity lock with GNOME's keys and rule ("Unity:Unity7:ubuntu" lists no
// GNOME). A Map, so that a value like "constructor" finds nothing.
const DESKTOP_NAMES = new Map(Object.entries({
  budgie: "gnome",
  unity: "gnome",
  kde: "kde",
  "x-cinnamon": "cinnamon",
  cinnamon: "cinnamon",
  mate: "mate",
  xfce: "xfce",
  cosmic: "cosmic",
}));

// XDG_SESSION_DESKTOP, DESKTOP_SESSION and logind name the session file
// instead: "ubuntu", "gnome-xorg", "plasmawayland", "cinnamon2d", "xubuntu"
const SESSION_NAMES = [
  [/^(gnome|ubuntu)([-_].*)?$|^(pop|zorin|unity)$|^budgie(-desktop)?$/, "gnome"],
  [/^(plasma|kde).*$/, "kde"],
  [/^cinnamon.*$/, "cinnamon"],
  [/^mate$/, "mate"],
  [/^(xfce4?|xubuntu)$/, "xfce"],
  [/^cosmic$/, "cosmic"],
];

const kindFromList = (value) => {
  const names = value.split(":").map((name) => name.trim().toLowerCase());
  const other = names.map((name) => DESKTOP_NAMES.get(name)).find(Boolean);
  if (other) return other;
  return names.some((name) => /^gnome(-[\w-]+)?$/.test(name)) ? "gnome" : null;
};

const kindFromSession = (value) => {
  const name = value.trim().toLowerCase();
  const match = SESSION_NAMES.find(([pattern]) => pattern.test(name));
  return match ? match[1] : null;
};

// The desktop of the session the agent runs in: the first variable that is
// set decides, and an unknown desktop stays unknown rather than falling back
// to a session name that looks like GNOME's.
// loginctlDesktop is logind's value, for when the environment has none.
export function sessionDesktop(env, loginctlDesktop) {
  const vars = asObject(env);
  const sources = [
    [vars.XDG_CURRENT_DESKTOP, kindFromList],
    [vars.XDG_SESSION_DESKTOP, kindFromSession],
    [vars.DESKTOP_SESSION, kindFromSession],
    [loginctlDesktop, kindFromSession],
  ];
  for (const [raw, kindOf] of sources) {
    const value = String(raw || "").trim();
    if (value) return { desktop: value, kind: kindOf(value) };
  }
  return { desktop: null, kind: null };
}

// ---- GNOME, Budgie and Unity (same keys and rule) ------------------------

// gnome-shell blanks after idle-delay and locks lock-delay later, unless the
// lock or the lock screen is turned off. Unity 7 does the same: it blanks when
// gnome-session reports the session idle (idle-delay), locks lock-delay later
// when lock-enabled is on, and skips the lock when disable-lock-screen is set
// (lockscreen/LockScreenController.cpp, UnityCore/GnomeSessionManager.cpp)
export function gnomeLock(raw) {
  const screen = asObject(raw);
  const session = parseGsettings(screen.session, "org.gnome.desktop.session");
  const saver = parseGsettings(screen.screensaver, "org.gnome.desktop.screensaver");
  const lockdown = parseGsettings(screen.lockdown, "org.gnome.desktop.lockdown");
  const result = {
    idleDelay: seconds(session["idle-delay"]),
    lockDelay: seconds(saver["lock-delay"]),
    lockEnabled: bool(saver["lock-enabled"]),
    lockScreenDisabled: bool(lockdown["disable-lock-screen"]),
  };
  const locks =
    result.idleDelay > 0 &&
    result.lockDelay !== null &&
    result.lockEnabled === true &&
    result.lockScreenDisabled === false;
  return { ...result, lockSeconds: locks ? result.idleDelay + result.lockDelay : NOT_LOCKED };
}

// ---- Cinnamon ----------------------------------------------------------

// cinnamon-screensaver starts when the session goes idle and locks
// lock-delay seconds later when lock-enabled is on. It doesn't read
// idle-activation-enabled or the lockdown schema.
export function cinnamonLock(raw) {
  const screen = asObject(raw);
  const session = parseGsettings(screen.session, "org.cinnamon.desktop.session");
  const saver = parseGsettings(screen.screensaver, "org.cinnamon.desktop.screensaver");
  const result = {
    idleDelay: seconds(session["idle-delay"]),
    lockDelay: seconds(saver["lock-delay"]),
    lockEnabled: bool(saver["lock-enabled"]),
  };
  const locks = result.idleDelay > 0 && result.lockDelay !== null && result.lockEnabled === true;
  return { ...result, lockSeconds: locks ? result.idleDelay + result.lockDelay : NOT_LOCKED };
}

// ---- MATE --------------------------------------------------------------

// mate-screensaver starts after idle-delay when idle-activation-enabled is
// on, and locks lock-delay later when lock-enabled is on and the lockdown
// schema allows it. Both delays are in minutes.
export function mateLock(raw) {
  const screen = asObject(raw);
  const session = parseGsettings(screen.session, "org.mate.session");
  const saver = parseGsettings(screen.screensaver, "org.mate.screensaver");
  const lockdown = parseGsettings(screen.lockdown, "org.mate.lockdown");
  const minutes = (value) => (seconds(value) === null ? null : seconds(value) * 60);
  const result = {
    idleDelay: minutes(session["idle-delay"]),
    lockDelay: minutes(saver["lock-delay"]),
    idleActivationEnabled: bool(saver["idle-activation-enabled"]),
    lockEnabled: bool(saver["lock-enabled"]),
    lockScreenDisabled: bool(lockdown["disable-lock-screen"]),
  };
  const locks =
    result.idleDelay > 0 &&
    result.lockDelay !== null &&
    result.idleActivationEnabled === true &&
    result.lockEnabled === true &&
    result.lockScreenDisabled === false;
  return { ...result, lockSeconds: locks ? result.idleDelay + result.lockDelay : NOT_LOCKED };
}

// ---- KDE Plasma 5 and 6 -------------------------------------------------

// kscreenlocker's defaults (settings/kscreenlockersettings.kcfg), used for a
// key that kscreenlockerrc doesn't set
const KDE_DEFAULTS = {
  Autolock: true,
  Timeout: 5,
  Lock: true,
  LockGrace: 5,
  RequirePassword: true,
};

// "Key=value" lines from kde.sh; null when the tool didn't run
export function parseKreadconfig(output) {
  const values = {};
  String(output || "")
    .split(/\r?\n/)
    .forEach((line) => {
      const match = /^(\w+)=(.*)$/.exec(line.trim());
      if (match) values[match[1]] = match[2].trim();
    });
  const keys = Object.keys(KDE_DEFAULTS);
  return keys.every((key) => values[key]) ? values : null;
}

const kdeValue = (key, value) => {
  if (value === "unset") return KDE_DEFAULTS[key];
  if (typeof KDE_DEFAULTS[key] === "boolean") {
    // KConfig reads these words as booleans
    if (/^(true|on|yes|1)$/i.test(value)) return true;
    if (/^(false|off|no|0)$/i.test(value)) return false;
    return null;
  }
  // KConfig reads a number that isn't a whole one as the default, which we
  // can't tell apart from a bad read
  return /^-?\d+$/.test(value) ? Number(value) : null;
};

// kscreenlocker locks Timeout minutes after the last input when Autolock is
// on; LockGrace seconds after that, a key press still unlocks without a
// password. Lock or RequirePassword off starts it without a lock
// (--nolock).
export function kdeLock(raw) {
  const screen = asObject(raw);
  const values = parseKreadconfig(screen.kreadconfig6) || parseKreadconfig(screen.kreadconfig5);
  if (!values) return { lockSeconds: NOT_LOCKED, settings: null };
  const settings = {};
  Object.keys(KDE_DEFAULTS).forEach((key) => {
    settings[key] = kdeValue(key, values[key]);
  });
  const timeout = seconds(settings.Timeout === null ? null : settings.Timeout * 60);
  const grace = seconds(settings.LockGrace);
  const locks =
    settings.Autolock === true &&
    settings.Lock === true &&
    settings.RequirePassword === true &&
    timeout > 0 &&
    grace !== null;
  return { lockSeconds: locks ? timeout + grace : NOT_LOCKED, settings };
}

// ---- XFCE --------------------------------------------------------------

// xfce4-screensaver's defaults (src/gs-prefs.h), used for a property that
// xfconf doesn't hold
const XFCE_SCREENSAVER_DEFAULTS = {
  "/saver/enabled": true,
  "/saver/idle-activation/enabled": true,
  "/saver/idle-activation/delay": 5,
  "/lock/enabled": true,
  "/lock/saver-activation/enabled": true,
  "/lock/saver-activation/delay": 0,
};

// which lockers `pgrep -a` found: "1234 /usr/bin/xfce4-screensaver --no-daemon"
export function parseLockers(output) {
  const names = String(output || "")
    .split(/\r?\n/)
    .map((line) => /^\s*\d+\s+(\S+)/.exec(line))
    .filter(Boolean)
    .map((match) => match[1].split("/").pop());
  return {
    xfceScreensaver: names.includes("xfce4-screensaver"),
    lightLocker: names.includes("light-locker"),
  };
}

// `xfconf-query -c xfce4-screensaver -lv` followed by "exit=<code>": one
// "property value" line per set property, none when every value is the
// default. Returns null when the channel couldn't be read (exit not 0).
export function parseXfconf(output) {
  const text = String(output || "");
  const exit = /(?:^|\n)exit=(\d+)\s*$/.exec(text);
  if (!exit || exit[1] !== "0") return null;
  const values = {};
  text.split(/\r?\n/).forEach((line) => {
    const match = /^(\/\S+)\s+(.*?)\s*$/.exec(line);
    if (!match) return;
    const [, property, raw] = match;
    if (raw === "true" || raw === "false") values[property] = raw === "true";
    else if (/^-?\d+$/.test(raw)) values[property] = Number(raw);
    else values[property] = raw;
  });
  return values;
}

// xfce4-screensaver starts after the idle delay (minutes; below 1 it uses
// 10, above 480 it uses 480) and locks the lock delay (minutes, up to 480)
// later, when the saver, its idle activation, the lock and locking with the
// saver are all on
export function xfceScreensaverLock(xfconfOutput) {
  const values = parseXfconf(xfconfOutput);
  if (!values) return NOT_LOCKED;
  const get = (property) =>
    values[property] === undefined ? XFCE_SCREENSAVER_DEFAULTS[property] : values[property];
  const on = (property) => get(property) === true;
  const idle = get("/saver/idle-activation/delay");
  const lock = get("/lock/saver-activation/delay");
  if (typeof idle !== "number" || typeof lock !== "number") return NOT_LOCKED;
  const locks =
    on("/saver/enabled") &&
    on("/saver/idle-activation/enabled") &&
    on("/lock/enabled") &&
    on("/lock/saver-activation/enabled");
  if (!locks) return NOT_LOCKED;
  const idleMinutes = idle < 1 ? 10 : Math.min(idle, 480);
  const lockMinutes = Math.min(Math.max(lock, 0), 480);
  return (idleMinutes + lockMinutes) * 60;
}

// `xset q`: the X screen saver timeout in seconds, 0 when it never starts
export function parseXsetTimeout(output) {
  const match = /Screen Saver:[\s\S]*?timeout:\s*(\d+)/.exec(String(output || ""));
  return match ? parseInt(match[1], 10) : null;
}

// light-locker locks lock-after-screensaver seconds after the X screen saver
// starts (0 turns that off). With late-locking the lock lands when the saver
// ends instead, which is still before anyone gets back to the session.
export function lightLockerLock(gsettingsOutput, xsetOutput) {
  const settings = parseGsettings(gsettingsOutput, "apps.light-locker");
  const lockAfter = seconds(settings["lock-after-screensaver"]);
  const saverTimeout = parseXsetTimeout(xsetOutput);
  return saverTimeout > 0 && lockAfter > 0 ? saverTimeout + lockAfter : NOT_LOCKED;
}

export function xfceLock(raw) {
  const screen = asObject(raw);
  const lockers = parseLockers(screen.lockers);
  const xfceScreensaver = lockers.xfceScreensaver ? xfceScreensaverLock(screen.xfconf) : NOT_LOCKED;
  const lightLocker = lockers.lightLocker ? lightLockerLock(screen.lightLocker, screen.xset) : NOT_LOCKED;
  // both running: whichever locks first
  const times = [xfceScreensaver, lightLocker].filter((v) => v > 0);
  return {
    lockSeconds: times.length ? Math.min(...times) : NOT_LOCKED,
    lockers,
    xfceScreensaver,
    lightLocker,
  };
}

// ---- COSMIC ------------------------------------------------------------

// cosmic-idle's built-in screen_off_time (cosmic-idle-config), in ms
const COSMIC_DEFAULT_SCREEN_OFF_MS = 15 * 60 * 1000;

// a RON Option<u32>: "Some(900000)", "None"; "absent" from cosmic.sh when
// there's no file; undefined when it can't be read
export function parseCosmicScreenOff(output) {
  const text = String(output || "").trim();
  if (text === "absent") return "absent";
  if (/^None$/.test(text)) return null;
  const some = /^Some\(\s*(\d+)\s*\)$/.exec(text);
  return some ? Number(some[1]) : undefined;
}

// cosmic-idle locks right after it turns the screen off, so the lock time is
// the screen-off time: the user's, else the system default, else built-in.
// The 5.5 s fade before the lock isn't counted, as GNOME's fade isn't: every
// reader reports the configured timers. Only a running cosmic-idle locks:
// a session that just names COSMIC has nothing that does.
export function cosmicLock(raw) {
  const screen = asObject(raw);
  // `pgrep -a`: "1234 /usr/bin/cosmic-idle"
  const idleRunning = /^\s*\d+\s+\S/m.test(String(screen.idle || ""));
  if (!idleRunning) return { lockSeconds: NOT_LOCKED, idleRunning, screenOffMs: null };
  const user = parseCosmicScreenOff(screen.user);
  const system = user === "absent" ? parseCosmicScreenOff(screen.system) : user;
  const screenOffMs = system === "absent" ? COSMIC_DEFAULT_SCREEN_OFF_MS : system;
  const lockSeconds =
    typeof screenOffMs === "number" && screenOffMs > 0
      ? Math.ceil(screenOffMs / 1000)
      : NOT_LOCKED;
  return { lockSeconds, idleRunning, screenOffMs: screenOffMs === undefined ? null : screenOffMs };
}

// ---- dispatch -----------------------------------------------------------

export const READERS = {
  gnome: gnomeLock,
  kde: kdeLock,
  cinnamon: cinnamonLock,
  mate: mateLock,
  xfce: xfceLock,
  cosmic: cosmicLock,
};

// lock time for a desktop kind from sessionDesktop and the output of
// sources/linux/screen-lock/<kind>.sh
export function linuxScreenLock(kind, raw) {
  const reader = READERS[kind];
  if (!reader) return { lockSeconds: NOT_LOCKED, kind: kind || null };
  return { ...reader(raw), kind };
}
