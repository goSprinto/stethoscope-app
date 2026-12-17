import { passwordStoreToApply, PASSWORD_STORES } from "./passwordStore";

describe("passwordStoreToApply", () => {
  test.each(Object.keys(PASSWORD_STORES))("applies the saved %s on Linux", (name) => {
    expect(passwordStoreToApply(name, { platform: "linux", hasSwitch: false })).toBe(name);
  });
  test("applies nothing off Linux", () => {
    expect(passwordStoreToApply("kwallet6", { platform: "darwin", hasSwitch: false })).toBeNull();
    expect(passwordStoreToApply("kwallet6", { platform: "win32", hasSwitch: false })).toBeNull();
  });
  test("a switch the user typed wins", () => {
    expect(passwordStoreToApply("kwallet6", { platform: "linux", hasSwitch: true })).toBeNull();
  });
  test.each([[undefined], [null], [""], ["basic_text"], ["gnome-libsecret --no-sandbox"], [{}]])(
    "ignores a saved value that is not one of the three (%p)",
    (saved) => {
      expect(passwordStoreToApply(saved, { platform: "linux", hasSwitch: false })).toBeNull();
    }
  );
});
