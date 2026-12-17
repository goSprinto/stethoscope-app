// Limits what the app window can send to Sprinto as a device report (V8-2578).
// The report goes out with the device's token, so a script in the window must
// not be able to flood the service or send an oversized or odd payload. The
// service validates and rate-limits too; this keeps the agent from being the
// source of either.

// a real scan result is a few KB. The service refuses a /reportDevice body over
// 64 KB, so the agent stays just under that instead of sending what is refused
export const MAX_REPORT_BYTES = 60 * 1024;
// the agent reports after a scan, and scans are minutes apart
export const MIN_REPORT_INTERVAL_MS = 30 * 1000;

const isPlainObject = (v) =>
  v !== null && typeof v === "object" && !Array.isArray(v);

// returns null when the report may be sent, or the reason it may not
export function reportProblem(result, device) {
  if (!isPlainObject(result)) return "result is not an object";
  if (device !== undefined && device !== null && !isPlainObject(device)) {
    return "device is not an object";
  }
  let size;
  try {
    size = Buffer.byteLength(JSON.stringify({ result, device }));
  } catch (err) {
    return "report cannot be serialised";
  }
  if (size > MAX_REPORT_BYTES) return `report is ${size} bytes`;
  return null;
}

// allows one report per interval; the caller supplies the clock
// (no default parameters that name a module constant: the production build's
// name mangler crashes on them)
export function createReportLimiter(interval) {
  const wait = interval === undefined ? MIN_REPORT_INTERVAL_MS : interval;
  let last = -Infinity;
  return {
    allow(now) {
      const at = now === undefined ? Date.now() : now;
      if (at - last < wait) return false;
      last = at;
      return true;
    },
  };
}
