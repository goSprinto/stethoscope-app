import { NOT_LOCKED, asObject, firstDefined, shortestTimer, toNumber } from "./common";

// power setting GUIDs, as used by powercfg and by the Group Policy keys under
// HKLM\SOFTWARE\Policies\Microsoft\Power\PowerSettings
export const POWER_SETTINGS = {
  videoIdle: "3c0bc021-c8a8-4e07-a973-6b14cbcb2b7e",
  standbyIdle: "29f6c1db-86da-48c5-9fdb-f2b67b1f44da",
  consoleLock: "0e796bdb-100d-47d6-a2d5-f7d2daa51f51",
};

const regValue = (type, data) => {
  if (/^REG_(DWORD|QWORD)$/i.test(type)) return toNumber(parseInt(data, 16));
  return data.trim();
};

// `reg query` output, optionally with /s. Returns { keyPath: { name: value } },
// key paths and value names lowercased: the registry ignores case and Group
// Policy writes e.g. ScreenSaveTimeOut.
export function parseRegQuery(output) {
  const keys = {};
  let current = null;
  String(output || "")
    .split(/\r?\n/)
    .forEach((line) => {
      if (/^HKEY_/i.test(line)) {
        current = line.trim().toLowerCase();
        keys[current] = keys[current] || {};
        return;
      }
      const value = /^\s+(\S+)\s+(REG_\w+)\s*(.*)$/.exec(line);
      if (current && value) {
        keys[current][value[1].toLowerCase()] = regValue(value[2], value[3]);
      }
    });
  return keys;
}

// all values of a single-key `reg query`
export function regValues(output) {
  return Object.assign({}, ...Object.values(parseRegQuery(output)));
}

// `powercfg /query <scheme> <subgroup> <setting>`. The labels are localized,
// but the AC and DC indexes are always the last two lines, each ending in a
// hex number. The line before them never does: if it did, the output stopped
// inside the Minimum/Maximum/increment block, and taking those would read
// e.g. "increment 0x1" as a 1-second timer.
const HEX_AT_END = /\b0x([0-9a-f]+)\s*$/i;

export function parsePowercfgQuery(output) {
  const lines = String(output || "")
    .split(/\r?\n/)
    .filter((line) => line.trim());
  const [before, acLine, dcLine] = lines.slice(-3);
  const ac = HEX_AT_END.exec(acLine || "");
  const dc = HEX_AT_END.exec(dcLine || "");
  if (lines.length < 3 || !ac || !dc || HEX_AT_END.test(before)) return { ac: null, dc: null };
  return { ac: parseInt(ac[1], 16), dc: parseInt(dc[1], 16) };
}

// Group Policy power settings (`reg query ...\PowerSettings /s`), per GUID
export function parsePowerPolicy(output) {
  const keys = parseRegQuery(output);
  const policy = {};
  Object.entries(POWER_SETTINGS).forEach(([name, guid]) => {
    const key = Object.keys(keys).find((path) => path.endsWith(`\\${guid}`));
    const values = key ? keys[key] : {};
    policy[name] = { ac: values.acsettingindex, dc: values.dcsettingindex };
  });
  return policy;
}

// `powercfg /a` lists the sleep states the PC has, then the ones it doesn't,
// each of those followed by deeper-indented reasons. A PC with no sleep state
// (VMs, VDI, sleep disabled in firmware) prints only the second list, so the
// first block is the available list only when all its lines share one
// indent: the labels are localized, the layout isn't. With Modern Standby
// (S0) the PC sleeps when the display turns off, so the display timer locks
// it too; on S3 machines turning the display off only blanks it.
const indentWidth = (line) => /^\s*/.exec(line.replace(/\t/g, "        "))[0].length;

export function parseSleepStates(output) {
  const [first = ""] = String(output || "").split(/\r?\n(?=\S)/);
  const entries = first.split(/\r?\n/).slice(1).filter((line) => line.trim());
  const available = new Set(entries.map(indentWidth)).size === 1 ? entries.join("\n") : "";
  return {
    canSleep: /\bS[0-3]\b/.test(available),
    modernStandby: /\bS0\b/.test(available),
  };
}

const isOn = (value) => /^(1|true)$/i.test(String(value));

// secure screen saver: policy values (HKCU\Software\Policies\...\Desktop)
// win over the user's own (Win32_Desktop). A screen saver only runs when one
// is selected: picking "(None)" leaves ScreenSaveActive and
// ScreenSaverIsSecure on, so without an executable they say nothing.
export function screenSaverSeconds(user, policy) {
  const pick = (policyValue, userValue) =>
    policyValue !== undefined && policyValue !== null && policyValue !== "" ? policyValue : userValue;
  const active = pick(policy.screensaveactive, user.screensaverEnabled);
  const secure = pick(policy.screensaverissecure, user.screenlockEnabled);
  const timeout = toNumber(pick(policy.screensavetimeout, user.screenlockDelay));
  const executable = String(pick(policy["scrnsave.exe"], user.screensaverExecutable) || "").trim();
  if (!isOn(active) || !isOn(secure) || !executable) return NOT_LOCKED;
  return timeout > 0 ? timeout : NOT_LOCKED;
}

const NO_POWER_LOCK = { seconds: NOT_LOCKED, managed: false };

// sleep (and display-off with Modern Standby) locks only when "require
// sign-in on wake" is on for that power source. A laptop is judged by its
// weakest source, as on macOS: "never" on battery or AC means never,
// otherwise the longest timer, so a laptop that never sleeps on AC doesn't
// pass at the desk. A desktop only by AC. A sleep timer means nothing on a PC
// that can't sleep, and an unread `powercfg /a` counts as such, so it never
// passes on what couldn't be read. With Modern Standby, Windows asks for
// sign-in only after the "If you've been away" delay (DelayLockInterval,
// seconds); null when the user's Desktop key couldn't be read.
//
// `managed`: Group Policy sets the timer that decides. With equal timers, the
// shorter of sleep and display-off holds if policy sets either, but AC and
// battery both have to be set: raising the other one lengthens the lock.
export function powerLock({ powercfg, policy, hasBattery, canSleep, modernStandby, signInDelay }) {
  if (!canSleep) return NO_POWER_LOCK;
  if (modernStandby && !(typeof signInDelay === "number" && signInDelay >= 0)) return NO_POWER_LOCK;
  const sources = hasBattery ? ["ac", "dc"] : ["ac"];
  const value = (name, source) =>
    firstDefined(policy[name][source], powercfg[name][source]);

  const timers = sources.map((source) => {
    if (value("consoleLock", source) !== 1) return NO_POWER_LOCK;
    const names = modernStandby ? ["standbyIdle", "videoIdle"] : ["standbyIdle"];
    const timer = shortestTimer(names.map((name) => value(name, source)));
    return {
      seconds: modernStandby && timer > 0 ? timer + signInDelay : timer,
      managed: names.some((name) => policy[name][source] === timer),
    };
  });
  if (!timers.every(({ seconds }) => seconds > 0)) return NO_POWER_LOCK;
  const seconds = Math.max(...timers.map((timer) => timer.seconds));
  return {
    seconds,
    managed: timers.filter((timer) => timer.seconds === seconds).every((timer) => timer.managed),
  };
}

// The "If you've been away" delay from `reg query "HKCU\Control Panel\Desktop"`.
// That key always exists, so empty output means it couldn't be read (null);
// without the value Windows asks for sign-in straight away (0).
export function signInDelaySeconds(output) {
  const values = regValues(output);
  if (!Object.keys(values).length) return null;
  const delay = toNumber(values.delaylockinterval);
  return delay === null ? 0 : delay;
}

// Lock time in seconds from every mechanism: the machine inactivity limit
// (InactivityTimeoutSecs, set by CIS baselines, Intune and GPO), a secure
// screen saver, and sleep with sign-in on wake. NOT_LOCKED when none locks
// or nothing could be read.
export function windowsScreenLock(screensaver, collected) {
  const lock = asObject(asObject(collected).lock);
  const inactivity = toNumber(regValues(lock.inactivity).inactivitytimeoutsecs);
  const screenSaver = screenSaverSeconds(asObject(screensaver), regValues(lock.desktopPolicy));
  const power = powerLock({
    powercfg: {
      videoIdle: parsePowercfgQuery(lock.videoIdle),
      standbyIdle: parsePowercfgQuery(lock.standbyIdle),
      consoleLock: parsePowercfgQuery(lock.consoleLock),
    },
    policy: parsePowerPolicy(lock.powerPolicy),
    hasBattery: Boolean(String(lock.battery || "").trim()),
    signInDelay: signInDelaySeconds(lock.userDesktop),
    ...parseSleepStates(lock.sleepStates),
  });

  return {
    lockSeconds: shortestTimer([inactivity, screenSaver, power.seconds]),
    inactivitySeconds: inactivity === null ? NOT_LOCKED : inactivity,
    screenSaverSeconds: screenSaver,
    powerSeconds: power.seconds,
    powerManaged: power.managed,
  };
}
