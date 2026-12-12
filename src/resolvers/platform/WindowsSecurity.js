import semver from "../../lib/patchedSemver";
import kmd from "../../lib/kmd";
import { UNKNOWN, DEFAULT_WIN32_APP_REGISTRY_PATH } from "../../constants";
import WindowsDevice from "./WindowsDevice";
import { lockSecondsWithin } from "../../lib/screenLock/common";
import { appNameMatches, isSafeRegistryPath } from "../../lib/appPolicy";

export default {
  async automaticUpdates(root, args, context) {
    const result = await kmd("automatic-updates", context);
    return result.automaticUpdatesNotificationLevel > 1;
  },

  async remoteLogin(root, args, context) {
    const device = await kmd("os", context);
    // aws workspaces require remote login
    if (device?.system?.platform === "awsWorkspace") {
      return false;
    }

    const prefs = await kmd("remote-desktop", context);
    return prefs?.sharingPreferences?.remoteDesktopDisabled !== "1";
  },

  async diskEncryption(root, args, context) {
    const device = await kmd("os", context);
    // workspaces don't support disk encryption - bail
    if (device?.system?.platform === "awsWorkspace") {
      return true;
    }

    const disk = await kmd("bitlocker", context);

    // a strict boolean: `undefined` (bitlocker-status.exe failed) was a PASS
    return disk?.bitlockerStatus === "ON";
  },

  async screenLock(root, args, context) {
    const device = await kmd("os", context);
    // screen lock creates problems in workspaces
    if (device.system.platform === "awsWorkspace") {
      return UNKNOWN;
    }
    const lockSeconds = await WindowsDevice.screenLockDelay(root, args, context);
    return lockSeconds > 0;
  },

  async screenIdle(root, args, context) {
    const lockSeconds = await WindowsDevice.screenLockDelay(root, args, context);
    return lockSecondsWithin(lockSeconds, args.screenIdle);
  },

  async firewall(root, args, context) {
    const result = await kmd("firewall", context);
    return result.firewalls.every((fw) => fw.status === "ON");
  },

  async applications(root, appsToValidate, context) {
    // gather set of optional registry path overrides from policy
    const registryPathOverrides = new Set();
    appsToValidate.forEach(({ paths = {} }) => {
      const override = paths.win32;
      if (override && !isSafeRegistryPath(override)) {
        // the path comes from the caller's policy: log only the start of it
        log.error(
          `windowsSecurity:applications refused registry path ${JSON.stringify(String(override).slice(0, 80))}`
        );
        return;
      }
      registryPathOverrides.add(override || DEFAULT_WIN32_APP_REGISTRY_PATH);
    });

    const paths = Array.from(registryPathOverrides);

    let foundApps = [];
    for (const path of paths) {
      const appsAtRegPath = await kmd("apps", context, { REGISTRY_PATH: path });
      foundApps = foundApps.concat(appsAtRegPath.apps);
    }

    return appsToValidate.map(({ exactMatch = false, name, version }) => {
      let userApp = false;

      if (!exactMatch) {
        userApp = foundApps.find((app) => appNameMatches(name, app.name));
      } else {
        userApp = foundApps.find((app) => app.name === name);
      }

      // app isn't installed
      if (!userApp) return { name, reason: "NOT_INSTALLED" };
      // app is out of date
      if (version && !semver.satisfies(userApp.version, version)) {
        return { name, version: userApp.version, reason: "OUT_OF_DATE" };
      }

      return { name, version: userApp.version };
    });
  },

  async antivirus(root, args, context) {
    return await WindowsDevice.antivirus(root, args, context);
  },
};
