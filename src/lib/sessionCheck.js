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
}) {
  if (settings.get("isSprintoAppConnected") !== true) return "none";

  const token = getToken();
  const baseUrl = sprintoApiBaseUrl(settings.get("sprintoAPPBaseUrl"), { isDev });
  if (!token || !baseUrl) {
    log.warn("Stored session has no usable token or API host; ending it");
    endSession();
    return "ended";
  }

  const result = await verifyConnection(getPolicy, baseUrl, token);
  if (result.ok) return "valid";
  if (result.reason === "rejected") {
    log.warn("Sprinto no longer accepts the stored token; ending the session");
    endSession();
    return "ended";
  }
  return "unchecked";
}
