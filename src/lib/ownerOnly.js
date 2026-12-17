// The app's data files (settings, credentials, logs) are for the user who runs
// the app only (V8-2588). They were created world-writable on a default umask.
import path from "path";

const FILE_MODE = 0o600;
const DIR_MODE = 0o700;

// makes the files in the folder, and the folder, owner-only. POSIX only: on
// Windows the profile folder's ACL already limits access to the user. Only
// the folder's own files are changed, not other folders it holds
export function tightenPermissions(dir, { fs, platform = process.platform, log }) {
  if (platform === "win32") return 0;
  let changed = 0;
  const apply = (target, mode) => {
    try {
      const current = fs.statSync(target).mode & 0o777;
      if (current !== mode) {
        fs.chmodSync(target, mode);
        changed += 1;
      }
    } catch (err) {
      log.warn(`Could not set permissions on ${target}: ${err.message}`);
    }
  };
  apply(dir, DIR_MODE);
  let names = [];
  try {
    names = fs.readdirSync(dir);
  } catch (err) {
    return changed;
  }
  names.forEach((name) => {
    const target = path.join(dir, name);
    try {
      if (fs.lstatSync(target).isFile()) apply(target, FILE_MODE);
    } catch (err) {
      // gone since the listing
    }
  });
  return changed;
}
