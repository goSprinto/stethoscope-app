import Store from "electron-store";
import AutoLaunch from "auto-launch";
import config from "./config.json";
import os from "os";

const settings = new Store({ name: "settings" });
export default class AutoLauncher {
  constructor(app, appName) {
    const autoLaunchOpts = {
      isHidden: true,
      name: appName || "Stethoscope",
    };
    if (os.platform() === "linux" && process.env.APPIMAGE) {
      autoLaunchOpts.path = process.env.APPIMAGE;
    }
    this.localApp = app;
    this.stethoscopeAutoLauncher = new AutoLaunch(autoLaunchOpts);
  }

  shouldPromptToEnable() {
    return config.autoLaunchPrompt && !settings.has("autoLaunch");
  }

  isEnabled() {
    return settings.get("autoLaunch") === "true";
  }

  // Windows and macOS use Electron's login item. A Windows branch used to sit
  // here, checking os.platform() against "windows" (it is "win32"), so it never
  // ran, and it pointed at a Squirrel Update.exe and used `path` without
  // importing it; it is removed rather than made to run (V8-2296)
  disable(app) {
    if (os.platform() === "linux") {
      this.stethoscopeAutoLauncher.isEnabled().then((isEnabled) => {
        if (isEnabled) {
          this.stethoscopeAutoLauncher.disable();
        }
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
    } else {
      app.setLoginItemSettings({
        openAtLogin: true,
        openAsHidden: true,
      });
    }
    settings.set("autoLaunch", "true");
  }
}
