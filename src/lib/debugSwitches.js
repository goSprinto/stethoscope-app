// The packaged app does not start with a debugging port open. A program that
// can start the app with --remote-debugging-port can drive the app's page,
// which carries the launch secret, so the secret would no longer separate the
// app from that program (V8-2582). The inspector is off by an Electron fuse;
// this closes the Chromium switches the fuse does not cover.
export const DEBUG_SWITCHES = ["remote-debugging-port", "remote-debugging-pipe"];

// returns the switch that must stop the app, or null. The build's smoke test
// sets allow, since it has to drive the packaged window
export function blockedDebugSwitch(hasSwitch, { isPackaged, allow }) {
  if (!isPackaged || allow) return null;
  return DEBUG_SWITCHES.find((name) => hasSwitch(name)) || null;
}
