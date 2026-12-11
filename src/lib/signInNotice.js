import { connectionFailure } from "./verifyConnection";
import {
  updateSignInNeeded,
  getSignInNeeded,
  clearSignInNeeded,
} from "./signInState";
import describeSignInReason from "./signInReasons";

// Turns Sprinto's answers to calls made with the saved token into what the
// user sees: the tray and panel (showState), the window, and a notification.
// signInState decides when; this acts on it. Electron stays in start.js, which
// passes the effects in.
export default function createSignInNotice({
  settings,
  log,
  showState,
  openWindow,
  showNotification,
}) {
  // outcome: { ok: true } or connectionFailure's result. Never throws, so a
  // handler can call it on its way to returning
  function note(outcome) {
    try {
      const update = updateSignInNeeded(settings, outcome);
      if (!update) return;
      const { signInNeeded, notify, openWindow: shouldOpen } = update;
      if (signInNeeded) {
        // no "token:" before the code: the log redaction would hide it
        log.warn(`Sprinto refused the saved token (${signInNeeded.code || "no reason given"})`);
      }
      showState(signInNeeded);
      if (shouldOpen) openWindow();
      if (notify) showNotification(describeSignInReason(signInNeeded.code).message);
    } catch (err) {
      log.error(`sign-in state: ${err.message}`);
    }
  }

  // a new token, or none: whatever Sprinto said about the old one no longer
  // applies
  function forget() {
    try {
      if (!getSignInNeeded(settings)) return;
      clearSignInNeeded(settings);
      showState(null);
    } catch (err) {
      log.error(`sign-in state: ${err.message}`);
    }
  }

  // runs a call to Sprinto made with the saved token and notes its answer;
  // resolves or rejects exactly as the call does
  async function watch(call) {
    let value;
    try {
      value = await call();
    } catch (err) {
      note(connectionFailure(err));
      throw err;
    }
    note({ ok: true });
    return value;
  }

  return { note, forget, watch };
}
