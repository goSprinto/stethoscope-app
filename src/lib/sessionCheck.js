// Checks a stored device session at startup instead of trusting it (V8-2587):
// a token that is missing, cannot be decrypted, or that Sprinto no longer
// accepts ends the session, so the user connects again. A network error keeps
// it, so an offline laptop is not signed out.
//
// Resolves to "none" (not connected), "valid", "unchecked" (could not reach
// Sprinto) or "ended".
export async function checkStoredSession({
  settings,
  getToken,
  getPolicy,
  verifyConnection,
  endSession,
  log,
  isDev = false,
  sprintoApiBaseUrl,
  platform = process.platform,
}) {
  if (settings.get("isSprintoAppConnected") !== true) return "none";

  const token = getToken();
  const baseUrl = sprintoApiBaseUrl(settings.get("sprintoAPPBaseUrl"), { isDev });
  // at login on Linux the desktop keyring may not be unlocked yet, and the
  // token cannot be read until it is; that must not sign the user out
  if (!token && baseUrl && platform === "linux") return "unchecked";
  if (!token || !baseUrl) {
    log.warn("Stored session has no usable token or API host; ending it");
    endSession();
    return "ended";
  }

  const result = await verifyConnection(getPolicy, baseUrl, token);
  if (result.ok) return "valid";
  // only a 401 means Sprinto no longer accepts the token. A 403 can come from
  // a proxy or firewall in front of Sprinto, and must not sign the user out
  if (result.reason === "rejected" && result.status === 403) {
    log.warn("Sprinto answered 403 to the stored token check; keeping the session");
    return "unchecked";
  }
  if (result.reason === "rejected") {
    // the check can take a while; if the user connected again meanwhile, the
    // answer is about the old token and must not end the new session
    if (getToken() !== token) return "valid";
    log.warn("Sprinto no longer accepts the stored token; ending the session");
    endSession();
    return "ended";
  }
  return "unchecked";
}
