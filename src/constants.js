// policy result
const PASS = "PASS";
const FAIL = "FAIL";
const NUDGE = "NUDGE";
const WARN = "WARN";
const ERROR = "ERROR";

// policy requirements
const ALWAYS = "ALWAYS";
const SUGGESTED = "SUGGESTED";
const NEVER = "NEVER";
const IF_SUPPORTED = "IF_SUPPORTED";

// device/property state
const ON = "ON";
const OFF = "OFF";
const UNKNOWN = "UNKNOWN";
const UNSUPPORTED = "UNSUPPORTED";

const MINIMUM_AUTOSCAN_INTERVAL_SECONDS = 60 * 5;

// scanning again when Sprinto couldn't be reached. The first retry waits
// FIRST_RETRY_DELAY_MS, and retry n + 1 waits n * RETRY_BACKOFF_FACTOR times
// that: 1, 5 and 10 minutes, each counted from the previous try
const MAX_RETRIES = 3;
const FIRST_RETRY_DELAY_MS = 60 * 1000;
const RETRY_BACKOFF_FACTOR = 5;

// Sprinto accepts a report first and saves it in the background, normally
// within seconds; after this long the app checks that it was saved
const SAVED_CHECK_DELAY_MS = 5 * 60 * 1000;

const PORT = 37370;
const HOST = `http://127.0.0.1:${PORT}`;

// Application path defaults
const DEFAULT_DARWIN_APP_PATH = "/Applications";
const DEFAULT_WIN32_APP_PATH = "\\Program Files";
const DEFAULT_LINUX_APP_PATH = "/usr/share";

const DEFAULT_WIN32_APP_REGISTRY_PATH =
  "HKLM\\\\Software\\\\Microsoft\\\\Windows\\\\CurrentVersion\\\\Uninstall";

// keys of the "settings" store (settings.json). The values are what installed
// apps have already saved: changing one makes the app lose that setting
const SETTINGS = Object.freeze({
  // app version that last ran on this device; differs from package.json
  // right after an update
  LAST_RUN_APP_VERSION: "drSprintoAppVersion",
  IS_SPRINTO_APP_CONNECTED: "isSprintoAppConnected",
  // the saved token still has to be checked with Sprinto after an update
  CONNECTION_CHECK_PENDING: "connectionCheckPending",
  SPRINTO_APP_BASE_URL: "sprintoAPPBaseUrl",
  // Sprinto refused the saved token: { code, since, notifiedAt }
  SIGN_IN_NEEDED: "signInNeeded",
  // result of the last report Sprinto accepted
  SCAN_RESULT: "scanResult",
  // Sprinto's answer to the last report from a Linux device whose org checks
  // Linux support: { osSupport, screenLockUnreadable }
  LINUX_SUPPORT: "linuxSupport",
});

// osSupport values Sprinto sends for a Linux device
const LINUX_SUPPORT = Object.freeze({
  SUPPORTED: "SUPPORTED",
  PAST_SUPPORT: "PAST_SUPPORT",
  UNSUPPORTED: "UNSUPPORTED",
});

// readings that make up the screen lock check: on Linux the lock delay
// (screenIdle) is read on its own and can fail on its own
const SCREEN_LOCK_READINGS = Object.freeze(["screenLock", "screenIdle"]);

// error.code of a 401 from Sprinto's Dr. Sprinto API: why it refused the token
const AUTH_REFUSAL_CODE = Object.freeze({
  TOKEN_MISSING: "token_missing",
  UNKNOWN_DEVICE: "unknown_device",
  USER_INACTIVE: "user_inactive",
  USER_OUT_OF_SCOPE: "user_out_of_scope",
  ORG_DEACTIVATED: "org_deactivated",
  TOKEN_REVOKED: "token_revoked",
  TOKEN_REPLACED: "token_replaced",
  TOKEN_SUPERSEDED: "token_superseded",
  TOKEN_EXPIRED: "token_expired",
  SERIAL_MISMATCH: "serial_mismatch",
});

// why checking a token with Sprinto failed (verifyConnection's reason)
const CONNECTION_FAILURE_REASON = Object.freeze({
  // Sprinto refused the token
  REJECTED: "rejected",
  // no answer from Sprinto, or the check couldn't run
  UNREACHABLE: "unreachable",
});

// why a reading could not be read; shown in the app next to the check
const READ_FAILURE_REASON = Object.freeze({
  // the command is not installed
  NOT_FOUND: "not found",
  TIMED_OUT: "timed out",
  FAILED: "failed",
  // the check threw, so there is no command to name
  NOT_CHECKED: "could not be checked",
  // the commands ran but the value was not in their output
  NO_VALUE: "no value in the output",
});

// why a reading in the report's readings block failed. Codes, not the
// reasons above: the server counts them, and they never name a command.
const READING_ERROR = Object.freeze({
  COMMAND_NOT_FOUND: "command_not_found",
  COMMAND_FAILED: "command_failed",
  TIMED_OUT: "timed_out",
  // the check threw
  NOT_CHECKED: "not_checked",
  // the commands ran but a value that decides the check wasn't in their output
  NO_VALUE: "no_value",
  UNSUPPORTED_DESKTOP: "unsupported_desktop",
  NO_DESKTOP_SESSION: "no_desktop_session",
});

// where a reading's value came from (the readings block's `source`)
const READING_SOURCE = Object.freeze({
  // screen lock: the timer that locks first
  SCREEN_SAVER: "screen_saver",
  DISPLAY_SLEEP: "display_sleep",
  INACTIVITY_LIMIT: "inactivity_limit",
  SLEEP: "sleep",
  // disk encryption
  FILEVAULT: "filevault",
  BITLOCKER: "bitlocker",
  DM_CRYPT: "dm_crypt",
  AWS_WORKSPACE: "aws_workspace",
  // antivirus
  PROCESS_LIST: "process_list",
  SECURITY_CENTER: "security_center",
  // OS version
  SW_VERS: "sw_vers",
  WIN32_OPERATING_SYSTEM: "win32_operatingsystem",
  OS_RELEASE: "os_release",
  LSB_RELEASE: "lsb_release",
  DEBIAN_VERSION: "debian_version",
});

// what PC makers leave in the serial number when they don't set one
const PLACEHOLDER_SERIAL =
  /^(to be filled by o\.?e\.?m\.?|o\.?e\.?m\.?|default string|(system|chassis) ?serial ?number|not (specified|applicable|available)|none|n\/a|invalid|0+|0?123456789)$/i;

// card subtitle for a check the scan could not read
const UNREADABLE_SUBTITLE = "Couldn't be checked";

// Application states
const VALID = "VALID";
const INVALID_INSTALL_STATE = "INVALID_INSTALL_STATE";
const INVALID_VERSION = "INVALID_VERSION";
const SUGGESTED_INSTALL = "SUGGESTED_INSTALL";
const SUGGESTED_UPGRADE = "SUGGESTED_UPGRADE";

export {
  PASS,
  FAIL,
  NUDGE,
  WARN,
  ERROR,
  ALWAYS,
  SUGGESTED,
  NEVER,
  IF_SUPPORTED,
  MINIMUM_AUTOSCAN_INTERVAL_SECONDS,
  MAX_RETRIES,
  FIRST_RETRY_DELAY_MS,
  RETRY_BACKOFF_FACTOR,
  SAVED_CHECK_DELAY_MS,
  ON,
  OFF,
  UNKNOWN,
  UNSUPPORTED,
  PORT,
  HOST,
  DEFAULT_DARWIN_APP_PATH,
  DEFAULT_WIN32_APP_PATH,
  DEFAULT_WIN32_APP_REGISTRY_PATH,
  DEFAULT_LINUX_APP_PATH,
  VALID,
  INVALID_INSTALL_STATE,
  INVALID_VERSION,
  SUGGESTED_INSTALL,
  SUGGESTED_UPGRADE,
  AUTH_REFUSAL_CODE,
  SETTINGS,
  LINUX_SUPPORT,
  SCREEN_LOCK_READINGS,
  CONNECTION_FAILURE_REASON,
  READ_FAILURE_REASON,
  READING_ERROR,
  READING_SOURCE,
  PLACEHOLDER_SERIAL,
  UNREADABLE_SUBTITLE,
};
