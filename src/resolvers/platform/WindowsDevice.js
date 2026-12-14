import kmd from "../../lib/kmd";
import { safeParseInt } from "../../lib/scripts";
import { windowsScreenLock } from "../../lib/screenLock/windows";
import { windowsLockReading } from "../../lib/screenLock/reading";

export default {
  async friendlyName(root, args, context) {
    const result = await kmd("hardware", context);
    return result?.system?.hardwareVersion;
  },

  async disks(root, args, context) {
    return null;
  },

  // seconds until the session locks, -1 when it never locks or nothing could
  // be read. Never throws: an error here would fail the whole scan query.
  async screenLockDelay(root, args, context) {
    try {
      const [screensaver, collected] = await Promise.all([
        kmd("screensaver", context),
        kmd("screen-lock", context),
      ]);
      return windowsScreenLock(screensaver, collected).lockSeconds;
    } catch (error) {
      console.error("windowsDevice:screenLockDelay", error);
      return -1;
    }
  },

  // the lock time with what decided it, for the report's readings
  async screenLockReading(root, args, context) {
    const [screensaver, collected] = await Promise.all([
      kmd("screensaver", context),
      kmd("screen-lock", context),
    ]);
    const result = windowsScreenLock(screensaver, collected);
    return { value: result.lockSeconds, ...windowsLockReading(screensaver, collected, result) };
  },

  async antivirus(root, args, context) {
    const installedAntivirus =
      (await kmd("antivirus", context))?.antivirusProducts || [];
    const activeAntiVirus = installedAntivirus
      .filter(({ productState }) => {
        // Convert productState to Hex of 6 digits. The 3rd character
        // indicates if the antivirus is enable or not.
        const state = safeParseInt(productState).toString(16).padStart(6, 0);
        return state.substr(2, 1) === "1";
      })
      .map(({ name }) => {
        return {
          name,
        };
      });
    return activeAntiVirus;
  },
};
