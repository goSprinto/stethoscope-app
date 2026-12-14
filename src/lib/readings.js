/**
 * Readings that could not be read during one scan.
 *
 * Readers never throw (see scripts.js): a failed command leaves its fields
 * empty and adds { command, reason } to the script's `readErrors`. When a
 * resolver finds the value it needs missing, it reports the check as a fail,
 * exactly as when nothing is read, and records why here. server.js returns the
 * list with the scan so the app can say which reading failed.
 *
 * The list lives on the GraphQL context, which is created per scan.
 */
import kmd from "./kmd";
import { READ_FAILURE_REASON, READING_ERROR } from "../constants";

const KEY = "__unreadable";

export const readErrorsOf = (result) =>
  result && Array.isArray(result.readErrors) ? result.readErrors : [];

// "lsb_release not found, uname exited with code 1", or null when no command
// failed
export function reasonFrom(...results) {
  const seen = new Set();
  results.flatMap(readErrorsOf).forEach(({ command, reason }) => {
    seen.add(`${command} ${reason}`);
  });
  return seen.size ? Array.from(seen).join(", ") : null;
}

// the first reason recorded for a check is kept
export function markUnreadable(context, check, reason) {
  if (!context || typeof context !== "object") return;
  if (!context[KEY]) context[KEY] = {};
  if (!context[KEY][check]) context[KEY][check] = reason || READ_FAILURE_REASON.NO_VALUE;
}

// records `check` as unreadable when one of the scripts it reads from had a
// failed command. Only call it with scripts the check has already run: kmd
// caches them on the context, so this does not run them again.
export async function noteFailedReads(context, check, files = []) {
  const results = await Promise.all(files.map((file) => kmd(file, context)));
  const reason = reasonFrom(...results);
  if (reason) markUnreadable(context, check, reason);
}

// why a check is unreadable when a script it already ran could not find a
// command it needs, or null. Exit codes don't count: the screen lock readers
// query keys that are often unset, and there a non-zero exit means "not set",
// which is a reading. Scripts this scan has not run are skipped, not started.
export async function missingCommandsReason(context, files = []) {
  const ran = files.filter((file) => context && context[file]);
  const results = await Promise.all(ran.map((file) => kmd(file, context)));
  const missing = results
    .flatMap(readErrorsOf)
    .filter(({ reason }) => reason === READ_FAILURE_REASON.NOT_FOUND);
  return reasonFrom({ readErrors: missing });
}

export function unreadableReadings(context) {
  const recorded = (context && context[KEY]) || {};
  return Object.keys(recorded).map((check) => ({
    check,
    reason: recorded[check],
  }));
}

// the scan's unreadable list: what resolvers recorded, plus any GraphQL field
// that still threw (named by the last field in its path, skipping list
// indexes, which mean nothing to the user)
export function collectUnreadable(context, errors = []) {
  const unreadable = unreadableReadings(context);
  (errors || []).forEach((error) => {
    const check = ((error && error.path) || [])
      .filter((segment) => typeof segment !== "number")
      .slice(-1)[0];
    if (check !== undefined && !unreadable.some((u) => u.check === String(check))) {
      unreadable.push({ check: String(check), reason: READ_FAILURE_REASON.NOT_CHECKED });
    }
  });
  return unreadable;
}

// the readings block's error code for an unreadable reason. A reason can list
// several failed commands; the first that matches here decides.
export function readingErrorCode(reason) {
  const text = String(reason || "");
  if (!text) return READING_ERROR.NO_VALUE;
  if (/ is not a supported desktop$/.test(text)) return READING_ERROR.UNSUPPORTED_DESKTOP;
  if (text === "no desktop session found") return READING_ERROR.NO_DESKTOP_SESSION;
  if (text.includes(READ_FAILURE_REASON.NOT_FOUND)) return READING_ERROR.COMMAND_NOT_FOUND;
  if (text.includes(READ_FAILURE_REASON.TIMED_OUT)) return READING_ERROR.TIMED_OUT;
  if (text === READ_FAILURE_REASON.NOT_CHECKED) return READING_ERROR.NOT_CHECKED;
  if (text === READ_FAILURE_REASON.NO_VALUE) return READING_ERROR.NO_VALUE;
  return READING_ERROR.COMMAND_FAILED;
}
