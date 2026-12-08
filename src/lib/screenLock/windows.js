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
// but the AC and DC indexes are always the last two hex numbers.
export function parsePowercfgQuery(output) {
  const hex = String(output || "").match(/0x[0-9a-f]+/gi) || [];
  if (hex.length < 2) return { ac: null, dc: null };
  const [ac, dc] = hex.slice(-2).map((h) => parseInt(h, 16));
  return { ac, dc };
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

// `powercfg /a`: the first block lists the sleep states the PC has, later
// blocks the ones it doesn't. With Modern Standby (S0) the PC goes to sleep
// when the display turns off, so the display timer locks it too; on S3
// machines turning the display off only blanks it.
export function hasModernStandby(output) {
  const blocks = String(output || "").split(/\r?\n(?=\S)/);
  return blocks.length > 0 && /\bS0\b/.test(blocks[0]);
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

// sleep (and display-off with Modern Standby) locks only when "require
// sign-in on wake" is on for that power source. A laptop is judged by its
// shortest timer, as on macOS; a desktop only by AC.
export function powerLockSeconds({ powercfg, policy, hasBattery, modernStandby }) {
  const sources = hasBattery ? ["ac", "dc"] : ["ac"];
  const value = (name, source) =>
    firstDefined(policy[name][source], powercfg[name][source]);

  return shortestTimer(
    sources.map((source) => {
      if (value("consoleLock", source) !== 1) return NOT_LOCKED;
      return shortestTimer([
        value("standbyIdle", source),
        modernStandby ? value("videoIdle", source) : null,
      ]);
    })
  );
}

// Lock time in seconds from every mechanism: the machine inactivity limit
// (InactivityTimeoutSecs, set by CIS baselines, Intune and GPO), a secure
// screen saver, and sleep with sign-in on wake. NOT_LOCKED when none locks
// or nothing could be read.
export function windowsScreenLock(screensaver, collected) {
  const lock = asObject(asObject(collected).lock);
  const inactivity = toNumber(regValues(lock.inactivity).inactivitytimeoutsecs);
  const screenSaver = screenSaverSeconds(asObject(screensaver), regValues(lock.desktopPolicy));
  const power = powerLockSeconds({
    powercfg: {
      videoIdle: parsePowercfgQuery(lock.videoIdle),
      standbyIdle: parsePowercfgQuery(lock.standbyIdle),
      consoleLock: parsePowercfgQuery(lock.consoleLock),
    },
    policy: parsePowerPolicy(lock.powerPolicy),
    hasBattery: Boolean(String(lock.battery || "").trim()),
    modernStandby: hasModernStandby(lock.sleepStates),
  });

  return {
    lockSeconds: shortestTimer([inactivity, screenSaver, power]),
    inactivitySeconds: inactivity === null ? NOT_LOCKED : inactivity,
    screenSaverSeconds: screenSaver,
    powerSeconds: power,
  };
}
