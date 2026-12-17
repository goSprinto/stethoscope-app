// On Linux, Chromium picks the keyring (the "password store") from the desktop's
// name. On a desktop it does not recognise (i3, sway, Hyprland...) it can fall
// back to a fixed key, which the app refuses for the device token. The user
// can then choose their keyring; the choice is saved and applied at every start,
// because the --password-store switch only counts if it is set before ready, so
// typing it once would not survive the next login (V8-2472).
export const PASSWORD_STORES = {
  "gnome-libsecret": "GNOME Keyring (libsecret)",
  kwallet5: "KWallet 5",
  kwallet6: "KWallet 6",
};

// the switch value to apply at start, or null
export function passwordStoreToApply(saved, { platform, hasSwitch }) {
  if (platform !== "linux" || hasSwitch) return null;
  return Object.prototype.hasOwnProperty.call(PASSWORD_STORES, saved) ? saved : null;
}
