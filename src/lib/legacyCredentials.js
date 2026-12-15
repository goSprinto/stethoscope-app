// Earlier builds kept the device token in sprintoAuth.json, encrypted with a
// key that was the same in every install and shipped in the app (V8-2472,
// V8-2594, V8-2595). That file is removed on upgrade, and the device is marked
// disconnected so the user connects again and the token is stored with the OS
// key store instead.
import path from "path";

export const LEGACY_AUTH_FILE = "sprintoAuth.json";

// returns true when a legacy file was found and removed
export function removeLegacyCredentials({ userDataPath, fs, settings, log }) {
  const file = path.join(userDataPath, LEGACY_AUTH_FILE);
  if (!fs.existsSync(file)) return false;
  try {
    fs.unlinkSync(file);
  } catch (err) {
    log.error(`Could not remove the old credential file: ${err.message}`);
    return false;
  }
  settings.set("isSprintoAppConnected", false);
  settings.set("firstName", null);
  settings.delete("sprintoAPPBaseUrl");
  log.warn("Removed the old credential file; the device must connect again");
  return true;
}
