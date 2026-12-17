/* global Notification */
import React, { Component } from "react";
import Stethoscope from "./lib/Stethoscope";
import Device from "./Device";
import Loader from "./Loader";
// import Footer from './Footer'
import DownloadProgress from "./DownloadProgress";
import openSocket from "socket.io-client";
import { sprintoApiBaseUrl, storedBaseUrlAction } from "./lib/originCheck";
import moment from "moment";
import classNames from "classnames";
import {
  HOST,
  MAX_RETRIES,
  FIRST_RETRY_DELAY_MS,
  RETRY_BACKOFF_FACTOR,
  SAVED_CHECK_DELAY_MS,
  SETTINGS,
} from "./constants";
import appConfig from "./config.json";
import pkg from "../package.json";
import ErrorMessage from "./ErrorMessage";
import yaml from "js-yaml";
import "./App.css";
import ConnectToSprintoApp from "./components/ConnectToSprintoApp";
import OfflineSprintoApp from "./components/OfflineSprintoApp";
import SignInAgain from "./components/SignInAgain";
import { getLinuxSupport } from "./lib/linuxSupport";
import {
  updateLastRunAppVersion,
  checkConnectionAfterUpdate,
} from "./lib/connectionAfterUpdate";
const socket = openSocket(HOST);

// CRA doesn't like importing native node modules
// have to use window.require AFAICT
const os = window.require("os");
const { readFileSync, readdirSync } = window.require("fs");
const path = window.require("path");
const { shell, ipcRenderer } = window.require("electron");
const Store = window.require("electron-store");
const remote = window.require("@electron/remote");
const log = remote.getGlobal("log");
const platform = os.platform();

const appName = ipcRenderer.sendSync("get:app:name");
const settings = new Store({ name: "settings" });

class App extends Component {
  state = {
    device: {},
    policy: {},
    result: {},
    instructions: {},
    scanIsRunning: false,
    loading: true,
    lastScanDuration: 0,
    deviceLogLastReportedOn: new Date(),
    // determines loading screen wording
    remoteScan: false,
    // surface which app performed the most recent scan
    scannedBy: appName,
    lastScanTime: Date.now(),
    // whether app currently has focus
    focused: true,
    // progress object from updater process { percent, total, transferred }
    downloadProgress: null,
    // whether rescan button should be highlighted
    highlightRescan: false,

    // new states
    showActionDescription: false,
    actionDescription: null,
    actionButtonTitle: "Scan",
    enableReportNow: true,
    countDown: 10,

    // auth related states
    isSprintoAppConnected: false,
    firstName: null,
    policyLastSyncedOn: null,
    offline: false,
    showDescription: false,
    // app base URL
    sprintoAPPBaseUrl: null,
    // Sprinto refused the saved token (signInState)
    signInNeeded: null,
    linuxSupport: null,
    // when Sprinto last saved a report from this device, if it says
    lastRecordedAt: null,
  };

  retryTimer = null;
  retriesUsed = 0;
  savedCheckTimer = null;
  hasResentUnsavedReport = false;

  componentWillUnmount = () => {
    clearTimeout(this.retryTimer);
    clearTimeout(this.savedCheckTimer);
    this.setState({ scanIsRunning: false });
  };

  async componentDidMount() {
    const currentAppVersion = pkg.version;
    // append app version to title
    document.querySelector("title").textContent += ` (v${currentAppVersion})`;

    updateLastRunAppVersion(settings, currentAppVersion);

    const deviceLogLastReportedOnTS = await settings.get(
      "deviceLogLastReportedOn"
    );

    const deviceLogLastReportedOn = deviceLogLastReportedOnTS
      ? new Date(deviceLogLastReportedOnTS)
      : null;

    // To sync policy once every day
    const policyLastSyncedOnTs = await settings.get("policyLastSyncedOn");
    const policyLastSyncedOn = policyLastSyncedOnTs
      ? new Date(policyLastSyncedOnTs)
      : null;

    // Setup base URL for first time. (This will be used for all API calls)
    // appConfig.apiBaseUrl - using for first time
    const isDev = ipcRenderer.sendSync("get:env:isDev");

    this.setState({
      recentHang: settings.get("recentHang", 0) > 1,
      deviceLogLastReportedOn,
      policyLastSyncedOn,
      isSprintoAppConnected: settings.get("isSprintoAppConnected", false),
      firstName: settings.get("firstName", null),
      signInNeeded: settings.get(SETTINGS.SIGN_IN_NEEDED, null),
      linuxSupport: getLinuxSupport(settings),
    });
    // the main process sees each answer from Sprinto
    ipcRenderer.on("auth:signInNeeded", (event, signInNeeded) =>
      this.setState({ signInNeeded })
    );

    // Set baseUrl if not set in connect Flow. A stored URL that isn't a
    // Sprinto regional host (saved by an older build, V8-2208) logs the device
    // out rather than sending its token to another host; the user connects
    // again from Sprinto
    const baseUrl = settings.get("sprintoAPPBaseUrl");
    const baseUrlAction = storedBaseUrlAction(
      baseUrl,
      settings.get("isSprintoAppConnected", false),
      { isDev }
    );
    if (baseUrlAction === "logout") {
      log.error(`Disconnecting: API base URL ${baseUrl} is not allowed`);
      this.onDeviceDisconnected();
    }
    if (baseUrlAction !== "keep") {
      settings.set(
        "sprintoAPPBaseUrl",
        isDev ? "http://localhost:5000" : appConfig.apiBaseUrl
      );
    }
    // Handler for device connected / registered from sprinto account
    socket.on("sprinto:deviceConnected", this.onDeviceConnected);
    // handler for device disconnected or deregister from sprinto account
    socket.on("sprinto:deviceDisconnected", this.onDeviceDisconnected);

    ipcRenderer.send("scan:init");
    // perform the initial policy load & scan (always fetches the latest policy)
    try {
      await this.loadPractices();
    } catch (e) {
      console.error("Unable to load policies", e);
    }
    // flag ensures the download:start event isn't sent multiple times
    this.downloadStartSent = false;
    // handle context menu
    window.addEventListener("contextmenu", () =>
      ipcRenderer.send("contextmenu")
    );
    // handle App update download progress
    ipcRenderer.on("download:progress", this.onDownloadProgress);
    // handles any errors that occur when updating (restores window size, etc.)
    ipcRenderer.on("download:error", this.onDownloadError);
    // trigger scan from main process
    ipcRenderer.on("autoscan:start", (args = {}) => {
      // const { notificationOnViolation = false } = args
      // schedules the next automatic scan, so send it even if this one is skipped
      ipcRenderer.send("scan:init");
      if (!this.state.scanIsRunning) {
        this.resetRetries();
        // re-fetch the policy on every automatic scan: the server and window
        // are no longer restarted between scans, so this is the only place a
        // policy change made in Sprinto reaches an app that keeps running.
        // loadPractices scans once the policy is in
        this.loadPractices();
      }
    });
    // the server emits this event when a remote scan begins
    socket.on("scan:init", this.onScanInit);
    // setup a socket io listener to refresh the app when a scan is performed
    socket.on("scan:complete", this.onScanComplete);
    socket.on("scan:error", this.onScanError);
    socket.on("sprinto:devicelogrecorded", this.onDeviceLogRecorded);

    // the focus/blur handlers are used to update the last scanned time
    window.addEventListener("focus", () => this.setState({ focused: true }));
    window.addEventListener("blur", () => this.setState({ focused: false }));
    document.addEventListener("dragover", (event) => event.preventDefault());
    document.addEventListener("drop", (event) => event.preventDefault());
    // device offline status
    window.addEventListener("offline", () => this.setState({ offline: true }));
    window.addEventListener("online", () => this.setState({ offline: false }));
  }

  shouldReportDevice = (deviceLogLastReportedOn) => {
    // We will sync device status per once day
    const deviceLogReportingFreqDays = 1;

    if (deviceLogLastReportedOn === null) {
      return true;
    }

    const today = new Date();
    const daysSinceLastLog = deviceLogLastReportedOn
      ? Math.round(
          (today.getTime() - deviceLogLastReportedOn.getTime()) /
            (1000 * 3600 * 24)
        )
      : deviceLogReportingFreqDays + 1;
    return daysSinceLastLog >= 1;
  };

  onDeviceConnected = ({ data }) => {
    // store token in safe storage
    const status = ipcRenderer.sendSync("auth:storeToken", data.accessToken);
    // load url from connecting Webapp

    if (status === true) {
      settings.set("sprintoAPPBaseUrl", data?.baseUrl);
      settings.set("isSprintoAppConnected", true);
      settings.set("firstName", data.firstName);
      this.setState({
        isSprintoAppConnected: true,
        firstName: data.firstName,
      });
      // reload the app
      ipcRenderer.send("app:reload");
    }
  };

  onDeviceDisconnected = () => {
    // rmeove token stored from safestorage & state
    settings.set("isSprintoAppConnected", false);
    settings.set("firstName", null);
    ipcRenderer.sendSync("auth:logout");
    this.setState({
      isSprintoAppConnected: false,
      firstName: null,
    });
  };

  onDeviceLogRecorded = () => {
    const ts = new Date();
    settings.set("deviceLogLastReportedOn", ts);
    this.setState({
      deviceLogLastReportedOn: ts,
    });
  };

  onDownloadProgress = (event, downloadProgress) => {
    // trigger the app resize first time through
    if (!this.downloadStartSent) {
      ipcRenderer.send("download:start");
      this.downloadStartSent = true;
    }

    if (downloadProgress && downloadProgress.percent >= 99) {
      ipcRenderer.send("download:complete");
    } else {
      this.setState({ downloadProgress });
    }
  };

  onDownloadError = (event, error) => {
    ipcRenderer.send("download:complete", { resize: true });
    const msg = `Error downloading app update: ${error}`;
    log.error(msg);
    this.setState(
      {
        downloadProgress: null,
        error: msg,
      },
      () => {
        // reset this so downloading can start again
        this.downloadStartSent = false;
      }
    );
  };

  onScanError = ({ error }) => {
    this.errorThrown = true;
    log.error("Scan error", error);
    throw new Error(error);
  };

  onScanInit = ({ remote, remoteLabel }) => {
    ipcRenderer.send("scan:init");
    this.setState({
      loading: true,
      remoteScan: remote,
      scannedBy: remote ? remoteLabel : appName,
    });
  };

  remainingTimeInMinute = () => {
    return moment(new Date()).diff(moment(this.state.lastScanTime), "minutes");
  };

  isScanResultDiff = async (newResult) => {
    let result = false;
    const oldResult = settings.get("scanResult", {});

    for (const [key, value] of Object.entries(newResult)) {
      if (value !== oldResult[key]) {
        result = true;
      }
    }
    return result;
  };

  onScanComplete = async (payload) => {
    const { noResults = false } = payload;
    // device only scan with no policy completed
    if (noResults) {
      return this.setState({ loading: false, scannedBy: appName });
    }

    const oldScanResult = this.state.result;

    const {
      errors = [],
      remote: remoteScan,
      remoteLabel,
      result,
      policy: appPolicy,
      showNotification,
      unreadable = [],
    } = payload;

    const lastScanTime = Date.now();

    if (errors && errors.length) {
      log.error(
        JSON.stringify({
          level: "error",
          message: "Error scanning",
          policy: appPolicy,
        })
      );

      return this.setState({
        loading: false,
        lastScanTime,
        errors: errors.map(({ message }) => message),
      });
    }

    const {
      data: { policy = {}, device = {} },
    } = Object(result);
    const scannedBy = remote ? remoteLabel : appName;

    const newState = {
      result: policy.validate,
      loading: false,
      lastScanTime,
      remoteScan,
      scannedBy,
      unreadable,
    };

    this.setState(newState, () => {
      ipcRenderer.send("app:loaded");
      if (this.state.result.status !== "PASS" && showNotification) {
        const note = new Notification("Security recommendation", {
          body: "You can improve the security settings on this device. Click for more information.",
        });
        note.onerror = (err) => console.error(err);
      }
    });

    const isUpdatedScanResult = await this.isScanResultDiff(policy.validate);
    const baseUrl = await settings.get("sprintoAPPBaseUrl"); // Report the device now
    // report only if
    // 1. shouldReportDevice - is true & device connected
    // 2. Or. Last scan result is different than new one
    // 3. the device ID could be read (null means it was asked for and not
    //    read; a report without it would land on the wrong device or none)
    if (
      (this.shouldReportDevice(this.state.deviceLogLastReportedOn) ||
        isUpdatedScanResult) &&
      this.state.isSprintoAppConnected &&
      Boolean(device) && device.deviceId !== null
    ) {
      const { accepted, refused, receivedAt } = await ipcRenderer.invoke(
        "api:reportDevice",
        policy.validate,
        device,
        baseUrl
      );

      if (accepted) {
        settings.set(SETTINGS.SCAN_RESULT, policy.validate);
        this.onDeviceLogRecorded();
        // the main process saved Sprinto's reply
        this.setState({ linuxSupport: getLinuxSupport(settings) });
        if (receivedAt) this.checkSavedLater(receivedAt);
      } else {
        // a failed send may still have reached Sprinto, so the last accepted
        // result is no longer known to be what it has: always report next time
        settings.delete(SETTINGS.SCAN_RESULT);
        if (!refused) this.retryLater();
      }
    }
  };

  /**
   * Scans again after a failed policy fetch or report. A new scan rather than
   * the same report, so what Sprinto gets is current
   */
  retryLater = () => {
    if (this.retryTimer || this.retriesUsed >= MAX_RETRIES) return;
    const delay =
      FIRST_RETRY_DELAY_MS * Math.max(1, this.retriesUsed * RETRY_BACKOFF_FACTOR);
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      const { isSprintoAppConnected, signInNeeded, scanIsRunning } = this.state;
      if (isSprintoAppConnected && !signInNeeded && !scanIsRunning) {
        this.loadPractices();
      }
    }, delay);
    this.retriesUsed += 1;
  };

  resetRetries = () => {
    clearTimeout(this.retryTimer);
    this.retryTimer = null;
    this.retriesUsed = 0;
    this.hasResentUnsavedReport = false;
  };

  fetchPolicy = async (baseUrl) => {
    const answer = await ipcRenderer.invoke("api:getPolicy", baseUrl);
    if (!answer) return {};
    if (answer.lastRecordedAt !== undefined) {
      this.setState({ lastRecordedAt: answer.lastRecordedAt });
    }
    return answer;
  };

  /**
   * Accepted isn't saved: Sprinto can still fail to save the report afterwards.
   * Checks that once, and scans and reports again if it wasn't saved
   */
  checkSavedLater = (receivedAt) => {
    clearTimeout(this.savedCheckTimer);
    this.savedCheckTimer = setTimeout(async () => {
      const { isSprintoAppConnected, signInNeeded } = this.state;
      if (!isSprintoAppConnected || signInNeeded) return;
      const { lastRecordedAt } = await this.fetchPolicy(
        settings.get(SETTINGS.SPRINTO_APP_BASE_URL)
      );
      // both times are Sprinto's, so this device's clock doesn't matter
      const isUnsaved =
        lastRecordedAt !== undefined &&
        new Date(lastRecordedAt) < new Date(receivedAt);
      if (!isUnsaved) return;
      log.error(`Report received at ${receivedAt} was not saved by Sprinto`);
      if (this.hasResentUnsavedReport) return;
      this.hasResentUnsavedReport = true;
      // makes the next scan report even if nothing changed
      settings.delete(SETTINGS.SCAN_RESULT);
      this.loadPractices();
    }, SAVED_CHECK_DELAY_MS);
  };

  handleErrorYAML = (
    err = { message: "Error requesting config information" }
  ) => {
    log.error("App:YAML error", err);
    this.setState({ error: err, loading: false });
  };

  handleErrorGraphQL = (err = { message: "Error in GraphQL request" }) => {
    log.error(`App:GraphQL error ${JSON.stringify(err)}`);
    this.setState({ error: err, scanIsRunning: false, loading: false });
  };

  /**
   * loads config, policy, and instructions and initializes a scan
   * using them
   */
  loadPractices = () => {
    return new Promise((resolve, reject) =>
      this.setState({ loading: true }, async () => {
        try {
          let policy = null;
          let policyLastSyncedOn = this.state.policyLastSyncedOn;
          // Fetch the latest policy from the API directly
          const baseUrl = settings.get(SETTINGS.SPRINTO_APP_BASE_URL);
          const isStillConnected =
            this.state.isSprintoAppConnected &&
            (await checkConnectionAfterUpdate(settings, () =>
              ipcRenderer.invoke("auth:verifyStoredToken", baseUrl)
            ));
          if (isStillConnected !== this.state.isSprintoAppConnected) {
            this.setState({ isSprintoAppConnected: false });
          }
          if (isStillConnected) {
            ({ policy } = await this.fetchPolicy(baseUrl));
            if (policy) {
              policyLastSyncedOn = new Date();
              settings.set("policyLastSyncedOn", policyLastSyncedOn);
            } else {
              this.retryLater();
            }
          }

          // keep the policy already in use if the fetch failed (offline, API
          // down), so an automatic scan still validates and reports
          if (!policy) {
            policy = this.state.policy || {};
          }

          const currentBasePath = ipcRenderer.sendSync("get:env:basePath");
          // list the folder rather than glob it: the path contains the install
          // location, and ( ) in it -- e.g. a C:\Users\name.PC(WORK) profile
          // folder -- is glob syntax, so the pattern matched nothing and the
          // app never got past loading
          const files = readdirSync(currentBasePath)
            .filter((file) => file.endsWith(".yaml"))
            .map((file) => path.join(currentBasePath, file));

          if (!files.length) {
            reject("No files found");
            return;
          }

          const configs = {};
          files.forEach((filePath) => {
            const parts = path.parse(filePath);
            const handle = readFileSync(filePath, "utf8");
            configs[parts.name.split(".").shift()] = yaml.load(handle);
          });
          this.setState({ ...configs, policy, policyLastSyncedOn, loading: false }, () => {
            if (!this.state.scanIsRunning) {
              this.handleScan();
            }
          });

          resolve();
        } catch (error) {
          const errorMessage = error.message || "Unexpected error occurred";
          log.error('Error in loadPractices:', error);
          this.setState({
            error: { 
              message: errorMessage,
              details: error.stack
            },
            loading: false,
          });
          reject(error);
        }
      })
    );
  };

  /**
   * Opens a link in the native default browser
   */
  handleOpenExternalForRegister = async (event) => {
    let baseUrl = settings.get("sprintoAPPBaseUrl");
    const isDev = ipcRenderer.sendSync("get:env:isDev");
    if (isDev) {
      baseUrl = "http://localhost:5000";
    }
    const targetHref = event.target.getAttribute("href");
    event.preventDefault();
    if (targetHref) {
      const fullUrl = `${baseUrl}${targetHref}`;
      // only a Sprinto regional host over https (V8-2292)
      if (isDev || sprintoApiBaseUrl(baseUrl)) {
        shell.openExternal(fullUrl);
      } else {
        log.error("blocked navigation to untrusted URL", fullUrl);
      }
    }
  };

  /**
   * Opens a link in the native default browser
   */
  handleOpenExternal = async (event) => {
    const url = await settings.get("sprintoAPPBaseUrl");
    const isDev = ipcRenderer.sendSync("get:env:isDev");
    const targetHref = event.target.getAttribute("href");

    event.preventDefault();
    if (targetHref) {
      const fullUrl = `${url}${targetHref}`;
      if (isDev || sprintoApiBaseUrl(url)) {
        shell.openExternal(fullUrl);
      } else {
        log.error(`Blocked navigation to untrusted URL: ${fullUrl}`);
      }
    }
  };

  handleShowDescription = (event) => {
    event.preventDefault();
    this.setState({
      showDescription: !this.state.showDescription,
    });
  };

  handleRestartFromLoader = (event) => {
    settings.set("recentHang", settings.get("recentHang", 0) + 1);
    ipcRenderer.send("app:restart");
  };

  /**
   * Performs a scan by passing the current policy to the graphql server
   */
  handleScan = () => {
    const { policy } = this.state;
    this.setState({ 
      loading: true, 
      scanIsRunning: true,
      error: null,
      scanStartTime: Date.now()
    }, () => {
      if (Object.keys(policy).length) {
        Stethoscope.validate(policy)
          .then(({ device, result, timing, unreadable = [] }) => {
            const lastScanTime = Date.now();
            this.setState(
              {
                device,
                result,
                unreadable,
                lastScanTime,
                lastScanDuration: timing.total / 1000,
                scanIsRunning: false,
                scannedBy: appName,
                loading: false,
              },
              () => {
                ipcRenderer.send("app:loaded");
              }
            );
          })
          .catch((err) => {
            log.error('Scan error:', err);
            this.setState({
              scanIsRunning: false,
              loading: false,
              error: {
                // name the readings that failed when the scan says which
                message: err.unreadable && err.unreadable.length
                  ? `${err.message}. Please try again.`
                  : 'Scan failed. Please try again.',
                details: err.message
              }
            });
          });
      } else {
        // now run without policy, get device info
        Stethoscope.getDeviceInfo()
          .then(({ device }) => {
            // left set, every later automatic scan is skipped and none is scheduled
            this.setState({
              device,
              scanIsRunning: false,
              loading: false,
            });
          })
          .catch((err) => {
            log.error("Error getting device info", JSON.stringify(err));
            this.handleErrorGraphQL({ message: err.message });
          });
      }
    });
  };

  handleHighlightRescanButton = (event) =>
    this.setState({ highlightRescan: true });

  onCancelReloadApp = () => {
    ipcRenderer.send("app:reload");
  };

  onShowActionDescription = (description) =>
    this.setState({
      showActionDescription: !this.state.showActionDescription,
      actionDescription: description,
    });

  render() {
    const {
      device,
      policy,
      result,
      downloadProgress,
      scannedBy,
      lastScanTime,
      lastScanDuration,
      error,
      deviceLogLastReportedOn,
      instructions,
      loading,
      highlightRescan,
      recentHang,
      remoteScan,
      recentLogs,
      actionButtonTitle,
      enableReportNow,
      countDown,
      isSprintoAppConnected,
      firstName,
      offline,
      signInNeeded,
    } = this.state;

    const isDev = ipcRenderer.sendSync("get:env:isDev");

    const reportingAppURI = appConfig.deviceStatusReportingAppURI;
    const reportingErrorLogAppURI = appConfig.deviceDebugLogReportingAppURI;
    const deviceConnectAppURI = appConfig.deviceConnectAppURI;

    let content = null;

    // don't want to render entire app, partition device info, etc. if downloading an update
    if (downloadProgress !== null) {
      content = <DownloadProgress progress={downloadProgress} />;
    }

    const helpOptions = appConfig.menu.help.map(({ label, link }) => (
      <a key={link} className="helpLink" href={link}>
        {label}
      </a>
    ));

    if (error) {
      content = (
        <ErrorMessage
          version={pkg.version}
          showStack={isDev}
          message={error.message}
          stack={error.stack}
          error={error}
          reportingErrorLogAppURI={reportingErrorLogAppURI}
          onClickOpen={this.handleOpenExternal}
          onCancelReloadApp={this.onCancelReloadApp}
          onRescan={this.handleScan}
        >
          {helpOptions}
        </ErrorMessage>
      );
    }

    if (loading) {
      content = (
        <Loader
          onRestart={this.handleRestartFromLoader}
          recentHang={recentHang}
          remoteScan={remoteScan}
          remoteLabel={scannedBy}
          recentLogs={recentLogs}
          platform={platform}
          version={pkg.version}
          reportingErrorLogAppURI={reportingErrorLogAppURI}
          onClickOpen={this.handleOpenExternal}
          onCancelReloadApp={this.onCancelReloadApp}
          onRescan={this.handleScan}
        >
          {helpOptions}
        </Loader>
      );
    }

    if (isSprintoAppConnected === false) {
      content = (
        <>
          <ConnectToSprintoApp
            redirectURI={deviceConnectAppURI}
            onClickOpen={this.handleOpenExternalForRegister}
            onClickShowDescription={this.handleShowDescription}
            showDescription={this.state.showDescription}
            device={device}
          />
        </>
      );
    }

    if (isSprintoAppConnected && signInNeeded) {
      content = (
        <SignInAgain
          code={signInNeeded.code}
          redirectURI={deviceConnectAppURI}
          onClickOpen={this.handleOpenExternalForRegister}
        />
      );
    }

    if (offline === true) {
      content = (
        <>
          <OfflineSprintoApp />
        </>
      );
    }

    // if none of the overriding content has been added
    // assume no errors and loaded state
    if (!content) {
      const args = [policy, result, device, instructions.practices, platform];
      try {
        const secInfo = Stethoscope.partitionSecurityInfo(...args);
        const decoratedDevice = Object.assign({}, device, secInfo, {
          lastScanTime,
        });
        const lastScanFriendly = moment(lastScanTime).fromNow();
        content = (
          <div>
            <Device
              {...decoratedDevice}
              org={instructions.organization}
              scanResult={result}
              strings={instructions.strings}
              policy={policy}
              lastScanTime={lastScanFriendly}
              lastScanDuration={lastScanDuration}
              scannedBy={scannedBy}
              onExpandPolicyViolation={this.handleHighlightRescanButton}
              deviceLogLastReportedOn={deviceLogLastReportedOn}
              lastRecordedAt={this.state.lastRecordedAt}
              highlightRescan={highlightRescan}
              instructions={instructions}
              reportingAppURI={reportingAppURI}
              onClickOpen={this.handleOpenExternal}
              onRescan={this.handleScan}
              reportingErrorLogAppURI={reportingErrorLogAppURI}
              onCancelReloadApp={this.onCancelReloadApp}
              onShowActionDescription={this.onShowActionDescription}
              actionButtonTitle={actionButtonTitle}
              enableReportNow={enableReportNow}
              countDown={countDown}
              firstName={firstName}
              isSprintoAppConnected={isSprintoAppConnected}
              unreadable={this.state.unreadable}
              linuxSupport={this.state.linuxSupport}
              evidenceAppURI={appConfig.deviceEvidenceAppURI}
            />
          </div>
        );
      } catch (e) {
        throw new Error(
          `Unable to partition data: ${e.message}\n${args.join(", ")}`
        );
      }
    }

    return <div className={classNames("App", { loading })}>{content}</div>;
  }
}

export default App;
