/**
 * main entry point for the electron app. This file configures and initializes
 * the entire application which includes:
 *  - Handle launch/deeplink events
 *  - Initialize custom protocols used within the app (e.g. app://foo, ps://bar)
 *  - Initialize auto launch behavior
 *  - Create the BrowserWindow (stored as global.app for use throughout the app)
 *  - initialize app menus and dock/tray behavior
 *  - Start the GraphQL (express) server
 *  - handle server triggered events (e.g. changing app icon based on policy result)
 *  - Handle uncaught exceptions in any part of the app
 *  - Handle IPC calls from other parts of the application
 *    - 'scan:init' - Automatic update triggered (resizes app, displays progress)
 *    - 'app:loaded' - Notify when client side app is loaded
 *    - 'download:completed' - update has finished downloading
 */
import path from "path";
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  nativeImage,
  session,
  Tray,
  shell,
  safeStorage,
} from "electron";
import url from "url";
import log from "./lib/logger";
import initMenu from "./Menu";
import config from "./config.json";
import { MINIMUM_AUTOSCAN_INTERVAL_SECONDS, PORT } from "./constants";
// import settings from 'electron-settings'
import Store from "electron-store";
import initProtocols from "./lib/protocolHandlers";
// import loadReactDevTools from "./lib/loadReactDevTools";
import iconFinder from "./lib/findIcon";
import startGraphQLServer from "./server";
import { IS_MAC, IS_WIN } from "./lib/platform";
import AutoLauncher from "./AutoLauncher";
import updateInit from "./updater";
import AuthService from "./services/AuthService";
import ApiService from "./services/ApiService";
import verifyConnection from "./lib/verifyConnection";
import { removeLegacyCredentials } from "./lib/legacyCredentials";
import { checkStoredSession } from "./lib/sessionCheck";
import { tightenPermissions } from "./lib/ownerOnly";
import { canProtectToken } from "./lib/canProtectToken";
import { reportProblem, createReportLimiter } from "./lib/reportGuard";
import { sprintoApiBaseUrl, hostAfterSessionEnd } from "./lib/originCheck";
import { passwordStoreToApply, PASSWORD_STORES } from "./lib/passwordStore";
import { canOpenExternal } from "./lib/openExternal";
import { blockedDebugSwitch } from "./lib/debugSwitches";
import { localApiUrls, headersForLocalApi } from "./lib/appTokenHeaders";
import { readSetting, writeSetting } from "./lib/rendererSettings";
import { parseDeepLink, deepLinkFromArgv } from "./lib/deepLink";
import {
  isAppPageUrl,
  isAppProtocolUrl,
  isOsSettingsUrl,
  isExternalWebUrl,
} from "./lib/isTrustedUrl";
import applescript from "./lib/applescript";
import unixify from "unixify";
import fs, { readdirSync, readFileSync } from "fs";

const MAC_SETTINGS_SCHEME = "x-apple.systempreferences:";

// Hand an OS settings deep link to the operating system. On macOS the pane id
// goes through openPreferences, which maps the legacy System Preferences ids
// still used in instructions.en.yaml onto their System Settings equivalents;
// without that, macOS 13+ opens Settings on whatever pane was last shown.
const openOsSettingsUrl = (navigationUrl) => {
  if (navigationUrl.startsWith(MAC_SETTINGS_SCHEME)) {
    return applescript.openPreferences(
      navigationUrl.slice(MAC_SETTINGS_SCHEME.length)
    );
  }
  return shell.openExternal(navigationUrl);
};

app.disableHardwareAcceleration();


// Protect against RPATH-based shared object hijacking on Linux
if (process.platform === "linux") {
  // Use absolute paths for libraries
  const absoluteLibPath = path.resolve(app.getAppPath(), "lib");
  // Set DT_RUNPATH instead of DT_RPATH
  process.env.LD_RUN_PATH = absoluteLibPath;
  // The Chromium sandbox is on (V8-2589). It used to be switched off here for
  // every Linux user. The .deb sets the setuid bit on chrome-sandbox when it
  // installs; for an AppImage, or a system that blocks unprivileged user
  // namespaces, the launcher passes --no-sandbox itself, which Chromium reads
  // from the command line
}

// files the app creates are readable and writable by the user only (V8-2588)
if (process.platform !== "win32") process.umask(0o077);

const settings = new Store({ name: "settings", configFileMode: 0o600 });

// the keyring the user chose on Linux, applied before the app is ready
const savedPasswordStore = passwordStoreToApply(settings.get("linuxPasswordStore"), {
  platform: process.platform,
  hasSwitch: app.commandLine.hasSwitch("password-store"),
});
if (savedPasswordStore) app.commandLine.appendSwitch("password-store", savedPasswordStore);

// the old shared-key credential file is removed, and the files already in the
// data folder are made owner-only (V8-2472, V8-2594, V8-2595, V8-2588)
const userDataPath = app.getPath("userData");

// one routine ends a session, wherever it ends: disconnect from Sprinto,
// a token Sprinto rejects, or an upgrade from the old credential file. It
// clears the token, the host it went to (back to the default, so the connect
// link still works), and what the last session left behind (V8-2586)
function endSession() {
  AuthService.logout();
  settings.set("isSprintoAppConnected", false);
  settings.set("firstName", null);
  // keep the user's own regional host (EU, India...) so the Connect link still
  // opens their region; anything that is not an allowed Sprinto host goes back
  // to the build's default
  const isDev = process.env.STETHOSCOPE_ENV === "development";
  settings.set(
    "sprintoAPPBaseUrl",
    hostAfterSessionEnd(
      settings.get("sprintoAPPBaseUrl"),
      isDev ? "http://localhost:5000" : config.apiBaseUrl,
      { isDev }
    )
  );
  ["deviceLogLastReportedOn", "scanResult", "policyLastSyncedOn"].forEach(
    (key) => settings.delete(key)
  );
}

// run once the single-instance lock is held, so a second launch (a deep link
// on Windows or Linux) changes nothing before it quits
function prepareDataFolder() {
  removeLegacyCredentials({ userDataPath, fs, endSession, log });
  tightenPermissions(userDataPath, { fs, log });
}

const env = process.env.STETHOSCOPE_ENV || "production";
const findIcon = iconFinder(env);
const IS_DEV = env === "development";
const IS_TEST = !!process.argv.find((arg) => arg.includes("testMode"));
// a packaged app does not run with a debugging port open (V8-2582)
const blockedSwitch = blockedDebugSwitch((name) => app.commandLine.hasSwitch(name), {
  isPackaged: app.isPackaged,
  allow: process.env.DRSPRINTO_ALLOW_DEBUG_PORT === "1",
});
if (blockedSwitch) {
  console.error(`${app.name} does not start with --${blockedSwitch}`);
  app.exit(1);
}
const disableAutomaticScanning = settings.get("disableAutomaticScanning");

let mainWindow;
let tray;
const appStartTime = Date.now();
let server;
let updater;
// a drsprinto:// link that arrived before the app was ready (on Windows, the
// one the app was launched with); handled once the window exists
let pendingDeepLink = deepLinkFromArgv(process.argv);
let isLaunching = true;
let isFirstLaunch = false;
// icons that are displayed in the Menu bar
const statusImages = {
  PASS: nativeImage.createFromPath(
    findIcon("drsprinto-icons/drsprinto-icon-ok@2x.png")
  ),
  NUDGE: nativeImage.createFromPath(
    findIcon("drsprinto-icons/drsprinto-icon-nudge@2x.png")
  ),
  FAIL: nativeImage.createFromPath(
    findIcon("drsprinto-icons/drsprinto-icon-warn@2x.png")
  ),
};

const windowPrefs = {
  width: 520,
  height: 700,
  fullscreenable: false,
  maximizable: false,
  autoHideMenuBar: true,
  skipTaskbar: true,
  show: true,
  // The page runs with no Node access, in the Chromium sandbox, with context
  // isolation and web security on. It reaches the main process only through
  // the bridge in preload.js (V8-2481, V8-2598, V8-2599)
  webPreferences: {
    preload: path.join(__dirname, "preload.js"),
    nodeIntegration: false,
    contextIsolation: true,
    sandbox: true,
    webSecurity: true,
    allowRunningInsecureContent: false,
    nodeIntegrationInWorker: false,
    nodeIntegrationInSubFrames: false,
    webviewTag: false,
  },
};

// use build/ assets in production, webpack HMR server in dev
const BASE_URL =
  process.env.ELECTRON_START_URL ||
  url.format({
    pathname: path.join(__dirname, "/../build/index.html"),
    protocol: "file:",
    slashes: true,
  });

// process command line arguments
// only the exact flag: on Windows a drsprinto:// link arrives as an argument
// too, and drsprinto://enableDebugger used to match (V8-2293)
let enableDebugger = process.argv.some((arg) =>
  ["--enableDebugger", "enableDebugger"].includes(arg)
);
const DEBUG_MODE = !!process.env.STETHOSCOPE_DEBUG;


// navigation security controls, applied to every BrowserWindow the app creates
const addNavigationControls = (win) => {
  // the window shows only the app's own page. Every web page, Sprinto's included, opens in the default browser
  // (V8-2292); before, *.sprinto.com over http or https and localhost on any
  // port loaded in place and got Node access and the app's Origin
  const guardNavigation = (event, navigationUrl) => {
    if (isAppPageUrl(navigationUrl, BASE_URL)) return;

    // app://, prefs://, ps:// and friends are registered in lib/protocolHandlers
    // and sanitise their own payload; blocking them here would stop the handler
    // from ever running
    if (isAppProtocolUrl(navigationUrl)) return;

    // anything else must not navigate the window
    event.preventDefault();

    if (isOsSettingsUrl(navigationUrl)) {
      openOsSettingsUrl(navigationUrl);
      return;
    }

    // https pages open in the browser; http is never opened
    if (isExternalWebUrl(navigationUrl)) {
      shell.openExternal(navigationUrl);
      return;
    }

    log.warn(`Blocked navigation to: ${navigationUrl}`);
  };
  win.webContents.on("will-navigate", guardNavigation);
  // a redirect, e.g. from an open redirect on an allowed page, gets the same
  // check: will-navigate only sees the first URL
  win.webContents.on("will-redirect", guardNavigation);

  // window.open / target="_blank" links. The old "new-window" event was
  // removed in Electron 22, so it no longer fired at all on current Electron
  win.webContents.setWindowOpenHandler(({ url: navigationUrl }) => {
    // links open in the default browser, outside the app session, so the
    // page never gets the app's drsprinto://main Origin (V8-2210)
    if (isExternalWebUrl(navigationUrl)) {
      shell.openExternal(navigationUrl);
    } else if (isOsSettingsUrl(navigationUrl)) {
      openOsSettingsUrl(navigationUrl);
    } else {
      log.warn(`Blocked new window to: ${navigationUrl}`);
    }
    // never open a new Electron window
    return { action: "deny" };
  });
};

const focusOrCreateWindow = (mainWindow) => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) {
      mainWindow.restore();
      return mainWindow;
    }
    mainWindow.show();
  } else {
    mainWindow = new BrowserWindow(windowPrefs);
    addNavigationControls(mainWindow);
    initMenu(mainWindow, app, focusOrCreateWindow, updater, log);
    mainWindow.loadURL(BASE_URL);
  }
  return mainWindow;
};

async function createWindow(show = true) {
  // used to show initial launch messages to user
  if (!settings.has("userHasLaunchedApp")) {
    isFirstLaunch = true;
    settings.set("userHasLaunchedApp", true);
  }
  windowPrefs.show = show;
  // wait for process to load before hiding in dock, prevents the app
  // from flashing into view and then hiding
  if (!IS_DEV && IS_MAC) setImmediate(() => app.dock.hide());
  // only allow resize if debugging production build
  if (!IS_DEV && !enableDebugger) windowPrefs.resizable = false;

  mainWindow = new BrowserWindow(windowPrefs);
  addNavigationControls(mainWindow);

  // if (IS_DEV) loadReactDevTools(BrowserWindow);
  // open developer console if env vars or args request
  if (enableDebugger || DEBUG_MODE) {
    mainWindow.webContents.openDevTools();
  }
  // to prevent the app from being throttled when in the background
  mainWindow.webContents.setBackgroundThrottling(false);

  // required at run time so dependencies can be injected
  updater = updateInit(env, mainWindow, log, server, focusOrCreateWindow);

  if (isLaunching) {
    updater.checkForUpdates({}, {}, {}, true);
    // check for updates in background
    const EVERY_DAY = 86400 * 1000;
    setInterval(() => updater.checkForUpdates({}, {}, {}, true), EVERY_DAY);
    isLaunching = false;
  }

  if (isFirstLaunch && !IS_TEST) {
    dialog
      .showMessageBox({
        type: "info",
        title: "Auto Launch",
        message:
          "Would you like to automatically launch DrSprinto on start-up?",
        buttons: ["Yes", "No"],
      })
      .then(({ response }) => {
        const autoLauncher = new AutoLauncher(app, app.name);
        if (response === 0) {
          autoLauncher.enable(app);
          // handling for windows or mac Os
        } else {
          autoLauncher.disable(app);
        }
      });
    isLaunching = false;
  }

  if (tray) tray.destroy();

  tray = new Tray(statusImages.PASS);
  tray.setContextMenu(
    initMenu(mainWindow, app, focusOrCreateWindow, updater, log)
  );

  tray.on("click", () => {
    mainWindow = focusOrCreateWindow(mainWindow);
  });

  tray.on("right-click", () => tray.popUpContextMenu());

  // these methods allow express to update app state
  const appHooksForServer = {
    setScanStatus(status = "PASS") {
      let next = statusImages.PASS;
      if (status in statusImages) {
        next = statusImages[status];
      }
      tray.setImage(next);
    },
    requestUpdate() {
      updater.checkForUpdates();
    },
    enableDebugger: enableAppDebugger,
    // resolves when the user agrees, rejects otherwise
    confirmConnect({ host, firstName }) {
      const who = firstName ? ` as ${firstName}` : "";
      return confirmDialog({
        title: "Connect Device",
        message: `Connect ${app.name} to Sprinto${who}?`,
        detail: `This device will send its security status to ${host}. If you didn't start this from Sprinto, choose Cancel.`,
        confirmLabel: "Connect",
      });
    },
    // checks the token from /connect with Sprinto by fetching the policy
    // with it (V8-2208); never rejects
    verifyConnection({ accessToken, baseUrl }) {
      return verifyConnection(
        (url, token) => ApiService.getPolicy(url, token),
        baseUrl,
        accessToken
      );
    },
    // tells the user a connect didn't go through, so they start it again
    showConnectError(reason) {
      const detail =
        reason === "rejected"
          ? "Sprinto didn't accept this connection. Go back to Sprinto and connect this device again."
          : "Sprinto couldn't be reached. Check your internet connection, then go back to Sprinto and connect this device again.";
      askUser({
        type: "error",
        title: "Connect Device",
        message: `${app.name} couldn't connect to Sprinto`,
        detail,
        buttons: ["OK"],
      }).catch((err) => log.error(`connect error dialog: ${err.message}`));
    },
    confirmDisconnect(origin) {
      return confirmDialog({
        title: "Disconnect Device",
        message: `Disconnect ${app.name} from Sprinto?`,
        detail: `Requested by ${origin || "an unknown caller"}. This device will stop reporting its security status.`,
        confirmLabel: "Disconnect",
      });
    },
    // /raw from anything but the app (V8-2294); resolves when the user agrees
    requestDeviceDataPermission(origin) {
      return confirmDialog({
        title: "Share Device Details",
        message: `Share this device's details with ${origin}?`,
        detail:
          "This includes the operating system, disk encryption, firewall, installed apps and running processes. If you didn't expect this, choose Cancel.",
        confirmLabel: "Share",
      });
    },
    requestLogPermission(origin) {
      return askUser({
        type: "info",
        title: "Allow Access",
        message: `Will you allow your Stethoscope log files to be sent to ${origin}?`,
        buttons: ["Yes", "No"],
        defaultId: 1,
        cancelId: 1,
      }).then((response) => {
        if (response !== 0) throw new Error("Access denied");
      });
    },
  };

  // used to select the appropriate instructions file
  const [language] = app.getLocale().split("-");
  // start GraphQL server, close the app if 37370 is already in use
  server = await startGraphQLServer(env, log, language, appHooksForServer);
  // createWindow runs again when the window has been destroyed, and the
  // server object is reused; drop the previous run's listeners so each event
  // is handled once
  server.removeAllListeners("error");
  server.removeAllListeners("server:ready");
  server.on("error", (error) => {
    const e = new Error(error);
    log.info(`startup:express:error ${JSON.stringify(e)}`);
    if (error.message.includes("EADDRINUSE")) {
      dialog.showMessageBox({
        message: "Something is already using port 37370",
      });
    }
  });

  server.on("server:ready", () => {
    if (!mainWindow) {
      mainWindow = new BrowserWindow(windowPrefs);
      addNavigationControls(mainWindow);
    }
    mainWindow.loadURL(BASE_URL);
    mainWindow.focus();
  });

  // same for IPC handlers: without this a re-created window registered a
  // second "scan:init" handler, scheduling two automatic scans at a time
  [
    "contextmenu",
    "app:restart",
    "download:start",
    "scan:init",
    "download:complete",
    "app:loaded",
  ].forEach((channel) => ipcMain.removeAllListeners(channel));

  // add right-click menu to app
  ipcMain.on("contextmenu", (event) => {
    if (!fromAppPage(event)) return;
    initMenu(mainWindow, app, focusOrCreateWindow, updater, log).popup({
      window: mainWindow,
    });
  });

  // allow web app to restart application
  ipcMain.on("app:restart", (event) => {
    if (!fromAppPage(event)) return;
    if (server && server.listening) {
      server.close();
    }
    app.relaunch();
    app.quit();
  });

  // adjust window height when download begins and ends
  ipcMain.on(
    "download:start",
    (event) =>
      fromAppPage(event) &&
      mainWindow &&
      mainWindow.setSize(windowPrefs.width, 110, true)
  );

  // holds the setTimeout handle
  let rescanTimeout;
  const { rescanIntervalSeconds = MINIMUM_AUTOSCAN_INTERVAL_SECONDS } = config;
  // ensure minimum delay is 5 minutes
  const scanSeconds = Math.max(
    MINIMUM_AUTOSCAN_INTERVAL_SECONDS,
    rescanIntervalSeconds
  );
  const rescanDelay = scanSeconds * 1000;

  ipcMain.on("scan:init", (event) => {
    if (!fromAppPage(event)) return;
    // schedule next automatic scan
    try {
      clearTimeout(rescanTimeout);
      rescanTimeout = setTimeout(async () => {
        if (event.sender.isDestroyed()) {
          console.log(
            "doing auto reporting - object destroyed?...creating object again"
          );
          server.close(() => {
            console.log("Server closed");
          });
          await createWindow(false);
        } else if (event && event.sender && !event.sender.isDestroyed()) {
          console.log("Started auto reporting - object not destroyed");
          try {
            // the server stays up between scans; bring it back only if it
            // has stopped listening (it used to be closed and restarted on
            // every automatic scan)
            if (!server || !server.listening) {
              server = await startGraphQLServer(
                env,
                log,
                language,
                appHooksForServer
              );
            }

            event.sender.send("autoscan:start", {
              notificationOnViolation: true,
            });
          } catch (e) {
            log.error("start:[WARN] unable to run autoscan", e.message);
          }
        }
      }, rescanDelay);
    } catch (error) {
      console.log("clearTimeout:: error", error);
    }
  });

  // restore main window after update is downloaded (if arg = { resize: true })
  ipcMain.on("download:complete", (event, arg) => {
    if (!fromAppPage(event)) return;
    if (arg && arg.resize && mainWindow) {
      mainWindow.setSize(windowPrefs.width, windowPrefs.height, true);
    }
  });

  if (mainWindow) {
    mainWindow.on("closed", () => {
      mainWindow = null;
    });
  }
}

// asks the user on behalf of a caller of the local API. The app usually runs
// from the tray with its window hidden, so the window is shown and brought to
// the front first and the dialog is attached to it: a sheet on a hidden
// window is never seen, and on macOS a dialog with no parent runs
// synchronously, blocking the main process (and this API) until answered.
// The dialog closes itself (as Cancel) after ASK_TIMEOUT_MS so the caller is
// never left waiting
const ASK_TIMEOUT_MS = 2 * 60 * 1000;

function askUser(options) {
  mainWindow = focusOrCreateWindow(mainWindow);
  app.focus(IS_MAC ? { steal: true } : undefined);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ASK_TIMEOUT_MS);
  return dialog
    .showMessageBox(mainWindow, { noLink: true, ...options, signal: controller.signal })
    .then(({ response }) => response)
    .finally(() => clearTimeout(timer));
}

function confirmDialog({ title, message, detail, confirmLabel }) {
  return askUser({
    type: "question",
    title,
    message,
    detail,
    buttons: [confirmLabel, "Cancel"],
    defaultId: 1,
    cancelId: 1,
  }).then((response) => {
    if (response !== 0) throw new Error("Declined");
  });
}

// the token only ever goes to a Sprinto regional host, whatever is stored
// in settings (an older build may have saved another URL from /connect)
function checkedBaseUrl(baseUrl, caller) {
  const isDev = process.env.STETHOSCOPE_ENV === "development";
  const checked = sprintoApiBaseUrl(baseUrl, { isDev });
  if (!checked) {
    log.error(`${caller} - refused to send the token to ${baseUrl}`);
  }
  return checked;
}

// acts on a drsprinto:// link (V8-2293). Any web page can open one, so only
// exact link names count, an update goes through the normal prompts, and
// DevTools opens only after the user agrees
function handleDeepLink(link) {
  const action = parseDeepLink(link);
  if (!action) return;
  if (!app.isReady() || !updater) {
    pendingDeepLink = link;
    return;
  }
  log.info(`deep link: ${action}`);

  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }

  if (action === "update") {
    // asks before downloading and before installing; the link used to call
    // forceUpdate, which did both without asking
    updater.checkForUpdates().catch((err) => {
      log.error(`deep link: check for updates failed: ${err}`);
    });
  } else if (action === "debugger") {
    if (!mainWindow || mainWindow.isDestroyed()) createWindow();
    confirmDialog({
      title: "Developer Tools",
      message: `Open developer tools for ${app.name}?`,
      detail:
        "Only do this if Sprinto support asked you to. Developer tools give full access to the app and to this device's Sprinto connection.",
      confirmLabel: "Open",
    }).then(
      () => enableAppDebugger(),
      () => log.info("deep link: developer tools declined")
    );
  }
}

function enableAppDebugger() {
  if (mainWindow) {
    mainWindow.webContents.openDevTools();
    mainWindow.setResizable(true);
  }
}

// a stored session is checked with Sprinto at startup; one that is no longer
// valid is ended and the window reloaded to show the connect screen (V8-2587)
async function restoreSession() {
  try {
    const outcome = await checkStoredSession({
      settings,
      getToken: () => AuthService.getAccessToken(),
      getPolicy: (url, token) => ApiService.getPolicy(url, token),
      verifyConnection,
      sprintoApiBaseUrl,
      isDev: process.env.STETHOSCOPE_ENV === "development",
      log,
      endSession,
    });
    if (outcome === "ended" && mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.reload();
    }
  } catch (err) {
    log.error("Could not check the stored session", err.message);
  }
  // the settings and log files now exist
  tightenPermissions(userDataPath, { fs, log });
}

const gotTheLock = app.requestSingleInstanceLock();

if (!gotTheLock) {
  app.quit();
} else {
  prepareDataFolder();
  app.on("second-instance", (event, commandLine, workingDirectory) => {
    // on Windows and Linux a drsprinto:// link opened while the app runs
    // arrives here, as an argument
    const link = deepLinkFromArgv(commandLine);
    if (link) {
      handleDeepLink(link);
      return;
    }

    // Someone tried to run a second instance, we should focus our window.
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  // wrap ready callback in 0-delay setTimeout to reduce serious jank
  // issues on Windows
  app.on("ready", () =>
    setTimeout(() => {
      createWindow();
      initProtocols(mainWindow);
      restoreSession();

      // The page is loaded from a file, so its requests to the local API
      // carry no useful Origin. Requests to that API, and only those, are
      // given the app's own origin so the server's check can tell the app from
      // a web page (V8-2577). Everything else keeps the Origin the page sent.
      session.defaultSession.webRequest.onBeforeSendHeaders(
        { urls: localApiUrls(PORT) },
        (details, callback) => {
          const requestHeaders = headersForLocalApi(details, {
            appOrigin: "drsprinto://main",
            isAppPage: (sender) => isAppPageUrl(sender.getURL(), BASE_URL),
          });
          callback({ cancel: false, requestHeaders });
        }
      );

      // With web security on, the browser accepts the API's answer only if
      // Access-Control-Allow-Origin names the page's own origin, and the page
      // is not drsprinto://main. Say so for the local API's answers; the page
      // content security policy is in index.html and is not replaced here.
      const pageUrl = new URL(BASE_URL);
      const pageOrigin = pageUrl.protocol === "file:" ? "null" : pageUrl.origin;
      session.defaultSession.webRequest.onHeadersReceived(
        { urls: [`http://127.0.0.1:${PORT}/*`] },
        (details, callback) => {
          const responseHeaders = { ...details.responseHeaders };
          Object.keys(responseHeaders)
            .filter((name) => name.toLowerCase() === "access-control-allow-origin")
            .forEach((name) => delete responseHeaders[name]);
          responseHeaders["Access-Control-Allow-Origin"] = [pageOrigin];
          callback({ responseHeaders });
        }
      );

      session.defaultSession.setPermissionRequestHandler(
        (webContents, permission, callback) => {
          console.log("permission", permission);
          // every request must be answered: an unanswered one stays pending
          // forever. Only notifications are used (the "Security
          // recommendation" alert in App.js); geolocation, media and
          // anything else are denied
          callback(permission === "notifications");
        }
      );

      // a link the app was launched with (Windows), or one that arrived
      // before it was ready (macOS)
      if (pendingDeepLink) {
        const link = pendingDeepLink;
        pendingDeepLink = null;
        handleDeepLink(link);
      }
    }, 0)
  );
}

app.on("before-quit", () => {
  const appCloseTime = Date.now();

  log.debug(`uptime: ${appCloseTime - appStartTime}`);
  if (server && server.listening) {
    server.close();
  }
});

// macOS delivers drsprinto:// links here, before or after the app is ready
app.on("open-url", (event, url) => {
  event.preventDefault();
  handleDeepLink(url);
});

app.on("activate", () => {
  if (mainWindow === null) {
    createWindow();
  }
});

process.on("uncaughtException", (err) => {
  if (server && server.listening) {
    server.close();
  }
  log.error("exiting on uncaught exception");
  log.error(err.message);
  log.error(err.stack);
  process.exit(1);
});

app.on("window-all-closed", () => {
  // minimize to tray
});

// Only the app's own page may use these. A frame that has navigated away, or
// one the app did not load, gets nothing
const fromAppPage = (event) => {
  const frameUrl = event.senderFrame && event.senderFrame.url;
  return isAppPageUrl(frameUrl, BASE_URL);
};

// the page's settings, from the one settings file (V8-2599)
ipcMain.on("settings:get", (event, key, fallback) => {
  event.returnValue = fromAppPage(event)
    ? readSetting(settings, key, fallback)
    : undefined;
});

ipcMain.on("settings:set", (event, key, value) => {
  try {
    event.returnValue =
      fromAppPage(event) &&
      writeSetting(settings, key, value, {
        isDev: process.env.STETHOSCOPE_ENV === "development",
      });
  } catch (err) {
    // a sync call must always be answered, or the page waits forever
    log.error("settings:set failed", err.message);
    event.returnValue = false;
  }
});

// the page's own log lines
const LOG_LEVELS = ["error", "warn", "info", "debug"];
ipcMain.on("log:write", (event, level, args) => {
  if (!fromAppPage(event) || !LOG_LEVELS.includes(level) || !Array.isArray(args)) {
    return;
  }
  // a page can send any text, so cap what it can put in the log
  log[level]("renderer:", ...args.slice(0, 10).map((a) => String(a).slice(0, 2000)));
});

// the practice files the page reads at start: handed over as text, so the page
// needs no file access. Only .yaml files in the app's own practices folder
ipcMain.handle("practices:read", (event) => {
  if (!fromAppPage(event)) return null;
  const dev = process.env.STETHOSCOPE_ENV === "development";
  const folder = unixify(`${dev ? "." : process.resourcesPath}/src/practices`);
  // lists the folder rather than globbing it: the path contains the install
  // location, and ( ) in it is glob syntax
  const files = {};
  readdirSync(folder)
    .filter((file) => file.endsWith(".yaml"))
    .forEach((file) => {
      files[file.split(".").shift()] = readFileSync(`${folder}/${file}`, "utf8");
    });
  return files;
});

// opens a page in the user's browser on behalf of the page: https only, and
// only on a Sprinto regional host (V8-2585). The base URL is parsed, so a host
// like app.sprinto.com.evil.tld or a localhost subdomain does not pass
ipcMain.handle("shell:openExternal", async (event, target) => {
  if (!fromAppPage(event)) return false;
  const isDev = process.env.STETHOSCOPE_ENV === "development";
  if (!canOpenExternal(target, { isDev })) {
    log.error(`Blocked openExternal to ${target}`);
    return false;
  }
  await shell.openExternal(target);
  return true;
});

ipcMain.on("get:env:isDev", (event, arg) => {
  event.returnValue =
    fromAppPage(event) && process.env.STETHOSCOPE_ENV === "development";
});

ipcMain.on("get:app:name", (event, arg) => {
  event.returnValue = app.name;
});

// no usable keyring was detected. On a desktop Chromium does not recognise, the
// user can say which one they run; it is saved and applied at every start, then
// the app restarts, and they connect again
function offerKeyringChoice() {
  const names = Object.keys(PASSWORD_STORES);
  askUser({
    type: "error",
    title: `${app.name} could not connect`,
    message: `${app.name} could not connect`,
    detail:
      "The device's secure storage (keyring) was not detected, so the connection cannot be saved. If you use a keyring, choose it: " +
      `${app.name} will remember the choice and restart, then connect again. Otherwise unlock or set up the keyring first.`,
    buttons: [...names.map((n) => PASSWORD_STORES[n]), "Cancel"],
    defaultId: names.length,
    cancelId: names.length,
  })
    .then((response) => {
      if (response >= names.length) return;
      settings.set("linuxPasswordStore", names[response]);
      app.relaunch();
      app.exit(0);
    })
    .catch(() => {});
}

// Auth related ops
ipcMain.on("auth:storeToken", (event, token) => {
  if (!fromAppPage(event) || typeof token !== "string" || !token) {
    event.returnValue = false;
    return;
  }
  try {
    AuthService.storeAccessToken(token);
    event.returnValue = true;
  } catch (err) {
    log.error("auth:storeToken failed", err.message);
    // a sync call must always be answered. The user is told why nothing
    // happened instead of seeing nothing
    event.returnValue = false;
    // not showErrorBox: it blocks the main process (the local API and every
    // other IPC call) until the box is closed
    if (process.platform === "linux" && !canProtectToken(safeStorage)) {
      offerKeyringChoice();
      return;
    }
    askUser({
      type: "error",
      title: `${app.name} could not connect`,
      message: `${app.name} could not connect`,
      detail:
        "The connection could not be saved. Check that the app's data folder is writable, then connect again.",
      buttons: ["OK"],
    }).catch(() => {});
  }
});

ipcMain.on("auth:logout", (event) => {
  if (!fromAppPage(event)) {
    event.returnValue = false;
    return;
  }
  try {
    // read the token and host before they are cleared, then ask Sprinto to
    // revoke the token in the background: the user does not wait for it, and
    // the local session is gone whether or not the call lands (V8-2581)
    const token = AuthService.getAccessToken();
    const revokeUrl = token
      ? checkedBaseUrl(settings.get("sprintoAPPBaseUrl"), "auth:logout")
      : null;
    endSession();
    event.returnValue = true;
    if (token && revokeUrl) ApiService.disconnect(revokeUrl, token);
  } catch (err) {
    log.error("auth:logout failed", err.message);
    event.returnValue = false;
  }
});

// External API calls
// `handle`, not `on`: this makes a network request, and a sendSync caller
// would block the renderer for its entire duration -- up to 46s once the
// request timeout and retries are accounted for.
ipcMain.handle("api:getPolicy", async (event, baseUrl) => {
  if (!fromAppPage(event)) return null;
  // Get latest policy json from sprinto
  try {
    const isDev = process.env.STETHOSCOPE_ENV === "development";
    const token = AuthService.getAccessToken();
    if (token === null || token === undefined) {
      log.error(
        "api:getPolicy - critical should not call this api when token is empty or not connected"
      );
      return false;
    }

    const apiBaseUrl = checkedBaseUrl(baseUrl, "api:getPolicy");
    if (!apiBaseUrl) return null;
    return await ApiService.getPolicy(apiBaseUrl, token, isDev);
  } catch (err) {
    return null;
  }
});

const reportLimiter = createReportLimiter();

ipcMain.handle("api:reportDevice", async (event, result, device, baseUrl) => {
  if (!fromAppPage(event)) return false;
  // the report goes out with the device's token: refuse an odd or oversized
  // payload, and more than one report in a short time (V8-2578)
  const problem = reportProblem(result, device);
  if (problem) {
    log.error(`api:reportDevice - refused: ${problem}`);
    return false;
  }
  if (!reportLimiter.allow()) {
    log.warn("api:reportDevice - refused: reporting too often");
    return false;
  }
  try {
    const isDev = process.env.STETHOSCOPE_ENV === "development";
    const token = AuthService.getAccessToken();
    if (token === null || token === undefined) {
      log.error(
        "api:reportDevice - critical should not call this api when token is empty or not connected"
      );
      return false;
    }
    const data = { ...result, device };
    const apiBaseUrl = checkedBaseUrl(baseUrl, "api:reportDevice");
    if (!apiBaseUrl) return false;
    await ApiService.reportDevice(apiBaseUrl, token, data, isDev);
    return true;
  } catch (err) {
    return false;
  }
});

ipcMain.on("app:reload", (event) => {
  if (!fromAppPage(event)) return;
  if (mainWindow) {
    mainWindow.reload();
  } else {
    mainWindow = focusOrCreateWindow(mainWindow);
  }
});


export {};
