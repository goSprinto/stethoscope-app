import { SETTINGS } from "../constants";
import describeSignInReason from "./signInReasons";

const { SIGN_IN_NEEDED } = SETTINGS;
const DAY_MS = 24 * 60 * 60 * 1000;

export const getSignInNeeded = (settings) => settings.get(SIGN_IN_NEEDED, null);

export const clearSignInNeeded = (settings) => settings.delete(SIGN_IN_NEEDED);

// Keeps the "needs sign-in" state in step with each answer from Sprinto.
// outcome is { ok: true } or connectionFailure's result. Returns null when
// nothing changed, otherwise { signInNeeded, notify, openWindow } for the
// main process to act on.
// Only a 401 counts: Sprinto never sends a 403, so one comes from a proxy or
// firewall in between, and a network error or a 5xx (503 included) says
// nothing about the token. The token is never dropped here, so a user or org
// an admin reactivates starts reporting again on the next scan.
// One refusal code is one episode: the window opens once at its start (only
// where signing in again helps), and the notification repeats at most daily,
// and never for reasons only an admin can fix
export function updateSignInNeeded(settings, outcome, now = Date.now()) {
  const previous = getSignInNeeded(settings);

  if (outcome.ok) {
    if (!previous) return null;
    clearSignInNeeded(settings);
    return { signInNeeded: null, notify: false, openWindow: false };
  }

  if (outcome.status !== 401) return null;

  const code = outcome.code || null;
  const { canSignIn } = describeSignInReason(code);
  const isNewEpisode = !previous || previous.code !== code;
  const notify =
    isNewEpisode || (canSignIn && now - previous.notifiedAt >= DAY_MS);
  if (!notify) return null;

  const signInNeeded = {
    code,
    since: isNewEpisode ? now : previous.since,
    notifiedAt: now,
  };
  settings.set(SIGN_IN_NEEDED, signInNeeded);
  return { signInNeeded, notify, openWindow: isNewEpisode && canSignIn };
}
