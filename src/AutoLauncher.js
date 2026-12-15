import Store from "electron-store";
import AutoLaunch from "auto-launch";
import config from "./config.json";
import fs from "fs";
import os from "os";
import path from "path";

const settings = new Store({ name: "settings" });

const APP_NAME = "DrSprinto";
// auto-launch writes this into every startup entry it creates
const ENTRY_MARKER = "startup script";

// auto-launch ignores the name it is given and names the entry after the program file, so
// older versions left entries such as "DrSprinto-4.0.8.AppImage.desktop" behind on updates.
const removeOldLinuxEntries = async () => {
  const dir = path.join(os.homedir(), ".config", "autostart");
  if (!fs.existsSync(dir)) return;
  for (const file of await fs.promises.readdir(dir)) {
    if (!/^drsprinto.*\.desktop$/i.test(file) || file === `${APP_NAME}.desktop`) continue;
    const entry = path.join(dir, file);
    if ((await fs.promises.readFile(entry, "utf8")).includes(ENTRY_MARKER)) {
      await fs.promises.unlink(entry);
    }
  }
};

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
    if (os.platform() === "linux") {
      this.stethoscopeAutoLauncher.opts.appName = APP_NAME;
    }
  }

  // Linux only. Leaves one entry that matches the saved choice. Enabling re-writes the
  // entry, because an update can move the program file it points at.
  async syncLinuxEntry() {
    if (os.platform() !== "linux" || !settings.has("autoLaunch")) return;
    await removeOldLinuxEntries();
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
