// true when the OS key store can protect the device token. On Linux without a
// desktop keyring Electron falls back to "basic_text", a fixed key in the
// binary: no better than the old shipped key, so the token is not stored
export function canProtectToken(storage) {
  if (!storage.isEncryptionAvailable()) return false;
  if (
    typeof storage.getSelectedStorageBackend === "function" &&
    storage.getSelectedStorageBackend() === "basic_text"
  ) {
    return false;
  }
  return true;
}
