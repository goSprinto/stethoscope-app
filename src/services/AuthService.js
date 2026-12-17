import Store from "electron-store";
import { safeStorage } from "electron";
import { canProtectToken } from "../lib/canProtectToken";

// The token is stored only encrypted by the operating system's key store
// (Keychain, DPAPI, the desktop keyring). The store file used to be encrypted
// with a key that was the same in every install and shipped in the app, which
// protected nothing (V8-2472, V8-2594, V8-2595), so the file holds only what
// the OS key store produced. See lib/legacyCredentials.js for the old file.
const authData = new Store({
  name: "sprintoAuthV2",
  watch: true,
  configFileMode: 0o600,
});

const key = "authCreds";

export default class AuthService {
  // the token, or null when none is stored or it cannot be decrypted
  static getAccessToken() {
    const stored = authData.get(key);
    if (typeof stored !== "string" || !stored) return null;
    try {
      return safeStorage.decryptString(Buffer.from(stored, "latin1"));
    } catch (err) {
      return null;
    }
  }

  static storeAccessToken(token) {
    if (!canProtectToken(safeStorage)) {
      throw new Error(
        "The operating system key store is not available, so the token is not stored"
      );
    }
    const buffer = safeStorage.encryptString(token);
    authData.set(key, buffer.toString("latin1"));
  }

  static async logout() {
    authData.delete(key);
  }
}
