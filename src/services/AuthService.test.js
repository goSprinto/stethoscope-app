// storeAccessToken must write only what the OS key store produced, and must
// refuse to store anything when the key store cannot protect it (V8-2472)
const mockStore = new Map();
const mockSafe = {
  isEncryptionAvailable: () => true,
  getSelectedStorageBackend: () => "gnome_libsecret",
  encryptString: (s) => Buffer.from(s.split("").reverse().join("")),
  decryptString: (b) => b.toString().split("").reverse().join(""),
};

jest.mock("electron", () => ({ safeStorage: mockSafe }));
jest.mock("electron-store", () =>
  jest.fn().mockImplementation(() => ({
    get: (k) => mockStore.get(k),
    set: (k, v) => mockStore.set(k, v),
    delete: (k) => mockStore.delete(k),
  }))
);

const AuthService = require("./AuthService").default;

describe("AuthService.storeAccessToken", () => {
  beforeEach(() => {
    mockStore.clear();
    mockSafe.isEncryptionAvailable = () => true;
    mockSafe.getSelectedStorageBackend = () => "gnome_libsecret";
  });

  test("stores the encrypted value, never the token", () => {
    AuthService.storeAccessToken("secret-token");
    const stored = mockStore.get("authCreds");
    expect(stored).not.toContain("secret-token");
    expect(AuthService.getAccessToken()).toBe("secret-token");
  });

  test("throws and stores nothing when no key store is available", () => {
    mockSafe.isEncryptionAvailable = () => false;
    expect(() => AuthService.storeAccessToken("secret-token")).toThrow();
    expect(mockStore.size).toBe(0);
  });

  test("throws and stores nothing on the Linux plain-text fallback", () => {
    mockSafe.getSelectedStorageBackend = () => "basic_text";
    expect(() => AuthService.storeAccessToken("secret-token")).toThrow();
    expect(mockStore.size).toBe(0);
  });
});
