// Keys of the "settings" store (settings.json in the app's data folder). The
// main process and the window each open this store, so both use these names.
// The values are what installed apps have already saved: changing one makes
// the app lose that setting on update
export const SETTINGS_KEYS = Object.freeze({
  // app version that last ran on this device; differs from package.json
  // right after an update
  LAST_RUN_APP_VERSION: "drSprintoAppVersion",
  IS_SPRINTO_APP_CONNECTED: "isSprintoAppConnected",
  // the saved token still has to be checked with Sprinto after an update
  CONNECTION_CHECK_PENDING: "connectionCheckPending",
  SPRINTO_APP_BASE_URL: "sprintoAPPBaseUrl",
  FIRST_NAME: "firstName",
  POLICY_LAST_SYNCED_ON: "policyLastSyncedOn",
  DEVICE_LOG_LAST_REPORTED_ON: "deviceLogLastReportedOn",
  SCAN_RESULT: "scanResult",
  RECENT_HANG: "recentHang",
  AUTO_LAUNCH: "autoLaunch",
  USER_HAS_LAUNCHED_APP: "userHasLaunchedApp",
  DISABLE_AUTOMATIC_SCANNING: "disableAutomaticScanning",
});
