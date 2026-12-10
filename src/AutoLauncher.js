import Store from "electron-store";
import AutoLaunch from "auto-launch";
import config from "./config.json";
import os from "os";

const settings = new Store({ name: "settings" });

const APP_NAME = "DrSprinto";
// Older versions' menu toggle wrote its startup entry under this name, while the
// first-launch prompt wrote "DrSprinto", so turning startup off left one entry behind.
const LEGACY_NAME = "Stethoscope";

export default class AutoLauncher {
  constructor(app, appName) {
    const autoLaunchOpts = {
      isHidden: true,
      name: appName || APP_NAME,
    };
    if (os.platform() === "linux" && process.env.APPIMAGE) {
      autoLaunchOpts.path = process.env.APPIMAGE;
    }
    this.localApp = app;
    this.stethoscopeAutoLauncher = new AutoLaunch(autoLaunchOpts);
  }

  // Linux only. Removes the legacy entry and makes the DrSprinto entry match the saved
  // choice. Enabling re-writes the entry, because an AppImage update renames the file
  // to the new version and leaves the old entry pointing at a deleted file.
  async syncLinuxEntry() {
    if (os.platform() !== "linux") return;
    const legacy = new AutoLaunch({ name: LEGACY_NAME, isHidden: true });
    if (await legacy.isEnabled()) {
      await legacy.disable();
    }
    if (!settings.has("autoLaunch")) return;
    if (this.isEnabled()) {
      await this.stethoscopeAutoLauncher.enable();
    } else if (await this.stethoscopeAutoLauncher.isEnabled()) {
      await this.stethoscopeAutoLauncher.disable();
    }
  }

  shouldPromptToEnable() {
    return config.autoLaunchPrompt && !settings.has("autoLaunch");
  }

  isEnabled() {
    return settings.get("autoLaunch") === "true";
  }

  disable(app) {
    if (os.platform() === "linux") {
      this.stethoscopeAutoLauncher.isEnabled().then((isEnabled) => {
        if (isEnabled) {
          this.stethoscopeAutoLauncher.disable();
        }
      });
    } else if (os.platform() === "windows") {
      app.setLoginItemSettings({
        openAtLogin: false,
      });
    } else {
      app.setLoginItemSettings({
        openAtLogin: false,
        openAsHidden: false,
      });
    }
    settings.set("autoLaunch", "false");
  }

  enable(app) {
    if (os.platform() === "linux") {
      this.stethoscopeAutoLauncher.isEnabled().then((isEnabled) => {
        if (!isEnabled) {
          this.stethoscopeAutoLauncher.enable();
        }
      });
    } else if (os.platform() === "windows") {
      const appFolder = path.dirname(process.execPath);
      const updateExe = path.resolve(appFolder, "..", "`${app.appName}`.exe");
      const exeName = path.basename(process.execPath);

      app.setLoginItemSettings({
        openAtLogin: true,
        path: updateExe,
        args: [
          "--processStart",
          `"${exeName}"`,
          "--process-start-args",
          `"--hidden"`,
        ],
      });
    } else {
      app.setLoginItemSettings({
        openAtLogin: true,
        openAsHidden: true,
      });
    }
    settings.set("autoLaunch", "true");
  }
}
