import verifyConnection from "./verifyConnection";
import { CONNECTION_FAILURE_REASON } from "../constants";

const { REJECTED, UNREACHABLE } = CONNECTION_FAILURE_REASON;

// Checks the saved token with Sprinto after an app update; never rejects.
// Nobody sees this check, so only a definite answer disconnects the device:
// no saved token, or a 401 from Sprinto. Sprinto itself never sends a 403, so
// one here comes from something in between (a proxy, a firewall) and counts
// as unreachable, like a refused base URL and a token that can't be decrypted
// (on macOS also a dismissed Keychain prompt). Unreachable is checked again
// before the next scan
export default async function verifyStoredToken({
  apiBaseUrl,
  hasToken,
  readToken,
  getPolicy,
  log,
}) {
  if (!apiBaseUrl) return { ok: false, reason: UNREACHABLE };
  if (!hasToken()) return { ok: false, reason: REJECTED };

  let storedToken;
  try {
    storedToken = readToken();
  } catch (err) {
    log.error("auth:verifyStoredToken - could not read the saved token", err);
    return { ok: false, reason: UNREACHABLE };
  }

  const result = await verifyConnection(getPolicy, apiBaseUrl, storedToken);
  if (result.reason === REJECTED && result.status !== 401) {
    return { ...result, reason: UNREACHABLE };
  }
  return result;
}
