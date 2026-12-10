import { SETTINGS, CONNECTION_FAILURE_REASON } from "../constants";

// An app update keeps the device connected: the saved token is checked with
// Sprinto once, and only a token Sprinto refuses disconnects the device. If
// Sprinto can't be reached the check stays pending and runs again before the
// next scan, so an update installed offline doesn't sign the device out
const {
  LAST_RUN_APP_VERSION,
  IS_SPRINTO_APP_CONNECTED,
  CONNECTION_CHECK_PENDING,
} = SETTINGS;

// currentAppVersion is the running app's version (package.json)
export function updateLastRunAppVersion(settings, currentAppVersion) {
  const lastRunAppVersion = settings.get(LAST_RUN_APP_VERSION);
  if (lastRunAppVersion === currentAppVersion) return;

  settings.set(LAST_RUN_APP_VERSION, currentAppVersion);
  if (settings.get(IS_SPRINTO_APP_CONNECTED, false)) {
    settings.set(CONNECTION_CHECK_PENDING, true);
  }
}

// verifyStoredToken resolves to verifyConnection's result; this resolves to
// whether the device is still connected
export async function checkConnectionAfterUpdate(settings, verifyStoredToken) {
  const isConnected = settings.get(IS_SPRINTO_APP_CONNECTED, false);
  const isCheckPending = settings.get(CONNECTION_CHECK_PENDING, false);
  if (!isConnected || !isCheckPending) return isConnected;

  let result;
  try {
    result = await verifyStoredToken();
  } catch {
    // a check that fails outright must not stop the scan that follows it
    result = { ok: false, reason: CONNECTION_FAILURE_REASON.UNREACHABLE };
  }

  if (result.ok) {
    settings.delete(CONNECTION_CHECK_PENDING);
    return true;
  }
  if (result.reason === CONNECTION_FAILURE_REASON.REJECTED) {
    settings.delete(CONNECTION_CHECK_PENDING);
    settings.set(IS_SPRINTO_APP_CONNECTED, false);
    return false;
  }
  return true;
}
