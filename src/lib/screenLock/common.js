import semver from "../patchedSemver";

// Shared helpers for the screen lock readers. Every reader returns -1 for
// "does not lock, or could not be read" so that a missing value can never
// turn into a pass.

export const NOT_LOCKED = -1;

// policy screenIdle is a semver-style range over seconds, e.g. "<=900"
export function lockSecondsWithin(lockSeconds, range) {
  if (!(lockSeconds > 0) || !range) return false;
  return semver.satisfies(semver.coerce(String(lockSeconds)), range);
}

export function toNumber(value) {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

// the shortest timer that actually fires: 0 means "never" in every source
export function shortestTimer(values) {
  const timers = values.filter((v) => typeof v === "number" && v > 0);
  return timers.length ? Math.min(...timers) : NOT_LOCKED;
}

// kmd returns `true` instead of an object when a script throws
export function asObject(value) {
  return value && typeof value === "object" ? value : {};
}

export function firstDefined(...values) {
  return values.find((v) => v !== null && v !== undefined);
}
