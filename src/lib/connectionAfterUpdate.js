// An app update keeps the device connected: the saved token is checked with
// Sprinto once, and only a token Sprinto refuses disconnects the device. If
// Sprinto can't be reached the check stays pending and runs again before the
// next scan, so an update installed offline doesn't sign the device out
const PENDING = "connectionCheckPending";

export function noteAppVersion(settings, version) {
  if (settings.get("drSprintoAppVersion") === version) return;
  settings.set("drSprintoAppVersion", version);
  if (settings.get("isSprintoAppConnected", false)) {
    settings.set(PENDING, true);
  }
}

// verify resolves to verifyConnection's result; resolves to whether the
// device is still connected
export async function checkConnectionAfterUpdate(settings, verify) {
  const connected = settings.get("isSprintoAppConnected", false);
  if (!connected || !settings.get(PENDING, false)) return connected;

  // a check that fails outright must not stop the scan that follows it
  const { ok, reason } = await Promise.resolve().then(verify).catch(() => ({
    ok: false,
    reason: "unreachable",
  }));
  if (ok) {
    settings.delete(PENDING);
    return true;
  }
  if (reason === "rejected") {
    settings.delete(PENDING);
    settings.set("isSprintoAppConnected", false);
    return false;
  }
  return true;
}
