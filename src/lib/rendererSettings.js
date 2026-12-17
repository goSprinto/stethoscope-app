// The settings the app window may read and write through the preload bridge.
// The settings file also holds values only the main process may touch
// (autoLaunch, disableAutomaticScanning, ...), so the window gets a list, not
// the whole store.
import { sprintoApiBaseUrl } from "./originCheck";

export const RENDERER_SETTINGS = [
  "drSprintoAppVersion",
  "isSprintoAppConnected",
  "deviceLogLastReportedOn",
  "policyLastSyncedOn",
  "recentHang",
  "sprintoAPPBaseUrl",
  "firstName",
  "scanResult",
];

const MAX_VALUE_LENGTH = 100 * 1000;

// what a key's value must look like; a key with no entry takes any value
const VALID = {
  isSprintoAppConnected: (v) => typeof v === "boolean",
  recentHang: (v) => Number.isInteger(v) && v >= 0,
  firstName: (v) => v === null || (typeof v === "string" && v.length <= 100),
};

export function readSetting(store, key, fallback) {
  if (!RENDERER_SETTINGS.includes(key)) return undefined;
  return store.get(key, fallback);
}

// returns true when the value was stored. The API base URL is the host the
// device token is sent to, so only a Sprinto regional host is accepted, as in
// /connect (V8-2208)
export function writeSetting(store, key, value, { isDev = false } = {}) {
  if (!RENDERER_SETTINGS.includes(key)) return false;
  // the store throws on undefined; the page means "clear it"
  if (value === undefined) {
    store.delete(key);
    return true;
  }
  // a page cannot fill the disk through the settings file
  try {
    if (JSON.stringify(value).length > MAX_VALUE_LENGTH) return false;
  } catch (e) {
    return false;
  }
  if (key === "sprintoAPPBaseUrl") {
    const checked = sprintoApiBaseUrl(value, { isDev });
    if (!checked) return false;
    store.set(key, checked);
    return true;
  }
  if (VALID[key] && !VALID[key](value)) return false;
  store.set(key, value);
  return true;
}
