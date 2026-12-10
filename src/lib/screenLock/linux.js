import { NOT_LOCKED, asObject } from "./common";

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

// The desktop of the session the agent runs in. XDG_CURRENT_DESKTOP is a
// colon-separated list ("ubuntu:GNOME"); the others name the session file
// ("ubuntu", "gnome-xorg"). loginctl's Desktop is the same value as
// XDG_SESSION_DESKTOP, read from logind for when the agent was started
// without the session's environment.
export function sessionDesktop(env, loginctlDesktop) {
  const vars = asObject(env);
  const desktop = [
    vars.XDG_CURRENT_DESKTOP,
    vars.XDG_SESSION_DESKTOP,
    vars.DESKTOP_SESSION,
    loginctlDesktop,
  ]
    .map((value) => String(value || "").trim())
    .find(Boolean);
  return desktop || null;
}

// "ubuntu" is GNOME Shell with Ubuntu's defaults since 17.10, and both it and
// GNOME's own variants (gnome-xorg, GNOME-Classic, GNOME-Flashback) lock with
// the org.gnome.desktop.* keys read here
export function isGnome(desktop) {
  if (!desktop) return false;
  return desktop
    .split(":")
    .some((name) => /^(gnome|ubuntu)(-[\w-]+)?$/i.test(name.trim()));
}

// Lock time in seconds on GNOME: the session goes idle after idle-delay, the
// screen blanks, and it locks lock-delay later. NOT_LOCKED when it never
// locks, on any other desktop, or when a value could not be read: there
// gsettings still answers with GNOME's defaults (300 s, lock on), which
// nothing on that desktop uses.
export function linuxScreenLock(raw, env) {
  const screen = asObject(raw);
  const desktop = sessionDesktop(env, screen.loginctlDesktop);
  const result = {
    lockSeconds: NOT_LOCKED,
    desktop,
    gnome: isGnome(desktop),
    idleDelay: null,
    lockDelay: null,
    lockEnabled: null,
    lockScreenDisabled: null,
  };
  if (!result.gnome) return result;

  const session = parseGsettings(screen.session, "org.gnome.desktop.session");
  const saver = parseGsettings(screen.screensaver, "org.gnome.desktop.screensaver");
  const lockdown = parseGsettings(screen.lockdown, "org.gnome.desktop.lockdown");
  const number = (value) => (typeof value === "number" && value >= 0 ? Math.round(value) : null);
  const bool = (value) => (typeof value === "boolean" ? value : null);

  result.idleDelay = number(session["idle-delay"]);
  result.lockDelay = number(saver["lock-delay"]);
  result.lockEnabled = bool(saver["lock-enabled"]);
  result.lockScreenDisabled = bool(lockdown["disable-lock-screen"]);

  const locks =
    result.idleDelay > 0 &&
    result.lockDelay !== null &&
    result.lockEnabled === true &&
    result.lockScreenDisabled === false;
  if (locks) result.lockSeconds = result.idleDelay + result.lockDelay;
  return result;
}
