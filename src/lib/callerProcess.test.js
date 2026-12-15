import net from "net";
import path from "path";
import {
  CALLER_REFUSALS,
  MAC_BROWSER_REQUIREMENT,
  WINDOWS_CHECK_TIMEOUT_MS,
  checkCaller,
  judgeWindowsCaller,
  parseHelperOutput,
} from "./callerProcess";

const CHROME_HELPER =
  "/Applications/Google Chrome.app/Contents/Frameworks/Google Chrome Framework.framework/Versions/158.0.7800.1/Helpers/Google Chrome Helper (Aperitif).app/Contents/MacOS/Google Chrome Helper (Aperitif)";
const HELPER = "/Applications/DrSprinto.app/Contents/Resources/mac-caller-process/caller-process";

// answers each command from a table: the helper, then the two codesign checks
// defaults in the body: babel-preset-minify's name mangler crashes on a parameter default naming a module binding
const fakeRun = (options = {}) => {
  const { lookup, live, file } = { lookup: { code: 0, stdout: `4242 501 ${CHROME_HELPER}\n` }, live: { code: 0 }, file: { code: 0 }, ...options };
  const calls = [];
  const run = jest.fn(async (command, args) => {
    calls.push([command, ...args]);
    if (command === HELPER) return { stdout: "", stderr: "", ...lookup };
    if (args[1] === "+4242") return { stdout: "", stderr: "", ...live };
    return { stdout: "", stderr: "", ...file };
  });
  return { run, calls };
};

const macCheck = (run, overrides = {}) =>
  checkCaller({ remotePort: 50123, localPort: 37370, platform: "darwin", run, helperPath: HELPER, uid: 501, ...overrides });

describe("caller check on macOS", () => {
  it("accepts a signed browser running as this user", async () => {
    const { run, calls } = fakeRun();

    expect(await macCheck(run)).toEqual({ ok: true, pid: 4242, exe: CHROME_HELPER });
    expect(calls[0]).toEqual([HELPER, "50123", "37370"]);
    expect(calls).toContainEqual(["/usr/bin/codesign", "--verify", "+4242"]);
    expect(calls).toContainEqual(["/usr/bin/codesign", "--verify", `-R=${MAC_BROWSER_REQUIREMENT}`, CHROME_HELPER]);
  });

  it("pins the browsers' network helpers, not only their teams", () => {
    expect(MAC_BROWSER_REQUIREMENT).toContain('identifier "com.google.Chrome.helper"');
    expect(MAC_BROWSER_REQUIREMENT).toContain('certificate leaf[subject.OU] = "EQHXZ8M8AV"');
    expect(MAC_BROWSER_REQUIREMENT).toContain('identifier "com.microsoft.edgemac.helper"');
    expect(MAC_BROWSER_REQUIREMENT).toContain('certificate leaf[subject.OU] = "UBF8T346G9"');
  });

  it("refuses a connection nobody visible holds, such as another user's", async () => {
    const { run, calls } = fakeRun({ lookup: { code: 1, stdout: "" } });

    expect(await macCheck(run)).toEqual({ ok: false, reason: CALLER_REFUSALS.UNKNOWN_CALLER });
    expect(calls).toHaveLength(1);
  });

  it("refuses a socket two processes hold", async () => {
    const { run } = fakeRun({ lookup: { code: 3, stdout: "" } });

    expect((await macCheck(run)).reason).toBe(CALLER_REFUSALS.AMBIGUOUS_CALLER);
  });

  it("refuses a process of another user", async () => {
    const { run, calls } = fakeRun({ lookup: { code: 0, stdout: `4242 502 ${CHROME_HELPER}\n` } });

    expect((await macCheck(run)).reason).toBe(CALLER_REFUSALS.OTHER_USER);
    expect(calls).toHaveLength(1);
  });

  // FAILS WHEN: code injected into the browser's running process, or a patched copy, passes as genuine.
  it("refuses a process whose running code no longer matches its signature", async () => {
    const { run } = fakeRun({ live: { code: 1 } });

    expect((await macCheck(run)).reason).toBe(CALLER_REFUSALS.NOT_SIGNED_BROWSER);
  });

  it("refuses a program that isn't Chrome's or Edge's network helper", async () => {
    const { run } = fakeRun({ lookup: { code: 0, stdout: "4242 501 /usr/bin/curl\n" }, file: { code: 3 } });

    expect(await macCheck(run)).toEqual({ ok: false, reason: CALLER_REFUSALS.NOT_SIGNED_BROWSER, pid: 4242, exe: "/usr/bin/curl" });
  });

  it("refuses output it can't read", async () => {
    for (const stdout of ["", "4242\n", "abc 501 /x\n", "4242 501 relative/path\n"]) {
      const { run } = fakeRun({ lookup: { code: 0, stdout } });
      expect((await macCheck(run)).reason).toBe(CALLER_REFUSALS.UNKNOWN_CALLER);
    }
  });

  it("refuses when a command throws", async () => {
    const run = jest.fn().mockRejectedValue(new Error("spawn failed"));

    expect((await macCheck(run)).reason).toBe(CALLER_REFUSALS.CHECK_FAILED);
  });

  it("refuses a request without the caller's port", async () => {
    const { run } = fakeRun();

    expect((await macCheck(run, { remotePort: undefined })).reason).toBe(CALLER_REFUSALS.UNKNOWN_CALLER);
    expect(run).not.toHaveBeenCalled();
  });

  it("reads a path with spaces", () => {
    expect(parseHelperOutput(`7 501 ${CHROME_HELPER}\n`)).toEqual({ pid: 7, uid: 501, exe: CHROME_HELPER });
  });
});

describe("caller check elsewhere", () => {
  it("refuses on Linux and anything else it can't check", async () => {
    for (const platform of ["linux", "freebsd"]) {
      const run = jest.fn();

      expect(await checkCaller({ remotePort: 1, localPort: 2, platform, run })).toEqual({
        ok: false,
        reason: CALLER_REFUSALS.UNSUPPORTED_PLATFORM,
      });
      expect(run).not.toHaveBeenCalled();
    }
  });

  it("on Windows, runs PowerShell once, with the ports in the environment, never the script", async () => {
    const run = jest.fn().mockResolvedValue({ code: 0, stdout: JSON.stringify({ matches: 0 }) });

    await checkCaller({ remotePort: 50123, localPort: 37370, platform: "win32", run });

    expect(run).toHaveBeenCalledTimes(1);
    const [command, args, options] = run.mock.calls[0];
    expect(command.toLowerCase()).toContain("powershell.exe");
    expect(args.join(" ")).not.toContain("50123");
    expect(options.env).toEqual(expect.objectContaining({ CALLER_PORT: "50123", SERVER_PORT: "37370" }));
  });

  // FAILS WHEN: PowerShell's cold start is cut off at macOS's 2 s, refusing genuine browsers on Windows.
  it("on Windows, gives PowerShell its own longer timeout, and macOS keeps the default", async () => {
    const windowsRun = jest.fn().mockResolvedValue({ code: 0, stdout: JSON.stringify({ matches: 0 }) });
    await checkCaller({ remotePort: 1, localPort: 2, platform: "win32", run: windowsRun });
    expect(windowsRun.mock.calls[0][2].timeout).toBe(WINDOWS_CHECK_TIMEOUT_MS);
    expect(WINDOWS_CHECK_TIMEOUT_MS).toBe(6000);

    const { run: macRun } = fakeRun();
    await macCheck(macRun);
    for (const call of macRun.mock.calls) expect(call[2]).toBeUndefined();
  });

  it("on Windows, accepts the browser PowerShell reports", async () => {
    const report = {
      matches: 1,
      pid: 900,
      path: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
      ownerSid: "S-1-5-21-1-2-3-1001",
      selfSid: "S-1-5-21-1-2-3-1001",
      status: "Valid",
      subject: "CN=Google LLC, O=Google LLC, L=Mountain View, S=California, C=US",
    };
    const run = jest.fn().mockResolvedValue({ code: 0, stdout: JSON.stringify(report) });

    expect(await checkCaller({ remotePort: 1, localPort: 2, platform: "win32", run })).toEqual({ ok: true, pid: 900, exe: report.path });
  });

  it("on Windows, refuses when PowerShell fails or times out", async () => {
    for (const code of [1, -1]) {
      const run = jest.fn().mockResolvedValue({ code, stdout: "" });
      expect((await checkCaller({ remotePort: 1, localPort: 2, platform: "win32", run })).reason).toBe(CALLER_REFUSALS.CHECK_FAILED);
    }
  });
});

describe("Windows verdict", () => {
  const SID = "S-1-5-21-1-2-3-1001";
  const chrome = {
    matches: 1,
    pid: 900,
    path: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    ownerSid: SID,
    selfSid: SID,
    status: "Valid",
    subject: "CN=Google LLC, O=Google LLC, L=Mountain View, S=California, C=US",
  };
  const judge = (overrides) => judgeWindowsCaller(JSON.stringify({ ...chrome, ...overrides }));

  it("accepts Chrome and Edge signed by their makers, as this user", () => {
    expect(judge()).toEqual({ ok: true, pid: 900, exe: chrome.path });
    expect(
      judge({
        path: "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
        subject: "CN=Microsoft Corporation, O=Microsoft Corporation, L=Redmond, S=Washington, C=US",
      }).ok
    ).toBe(true);
  });

  // FAILS WHEN: PowerShell, signed by Microsoft, can forge Sprinto Assist's Origin and get a code.
  it("refuses another Microsoft-signed program", () => {
    const result = judge({
      path: "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
      subject: "CN=Microsoft Windows, O=Microsoft Corporation, L=Redmond, S=Washington, C=US",
    });

    expect(result.reason).toBe(CALLER_REFUSALS.NOT_SIGNED_BROWSER);
  });

  it("refuses each browser signed by the other's maker", () => {
    expect(judge({ subject: "CN=Microsoft Corporation, O=Microsoft Corporation" }).reason).toBe(CALLER_REFUSALS.NOT_SIGNED_BROWSER);
    expect(
      judge({ path: "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe" }).reason
    ).toBe(CALLER_REFUSALS.NOT_SIGNED_BROWSER);
  });

  it("refuses chrome.exe signed by anyone else, or with a signature that isn't valid", () => {
    expect(judge({ subject: "CN=Google LLC Fan, O=Evil Inc" }).reason).toBe(CALLER_REFUSALS.NOT_SIGNED_BROWSER);
    expect(judge({ subject: "CN=x, O=Google LLC Ltd" }).reason).toBe(CALLER_REFUSALS.NOT_SIGNED_BROWSER);
    for (const status of ["NotSigned", "HashMismatch", "UnknownError", undefined]) {
      expect(judge({ status }).reason).toBe(CALLER_REFUSALS.NOT_SIGNED_BROWSER);
    }
  });

  it("refuses another user's process", () => {
    expect(judge({ ownerSid: "S-1-5-18" }).reason).toBe(CALLER_REFUSALS.OTHER_USER);
    expect(judge({ ownerSid: "", selfSid: "" }).reason).toBe(CALLER_REFUSALS.OTHER_USER);
  });

  it("refuses no match, several, or output it can't read", () => {
    expect(judgeWindowsCaller(JSON.stringify({ matches: 0 })).reason).toBe(CALLER_REFUSALS.UNKNOWN_CALLER);
    expect(judgeWindowsCaller(JSON.stringify({ matches: 2 })).reason).toBe(CALLER_REFUSALS.AMBIGUOUS_CALLER);
    expect(judgeWindowsCaller("not json").reason).toBe(CALLER_REFUSALS.CHECK_FAILED);
    expect(judgeWindowsCaller("null").reason).toBe(CALLER_REFUSALS.CHECK_FAILED);
  });
});

// The real helper against a real loopback connection: it finds this test's own process, which is
// not a signed browser.
const onMac = process.platform === "darwin" ? describe : describe.skip;
onMac("caller check on this Mac", () => {
  const helperPath = path.resolve(__dirname, "../../mac-caller-process/caller-process");
  let server;
  let client;
  let accepted;

  beforeAll(async () => {
    server = net.createServer();
    const connected = new Promise((resolve) => server.once("connection", resolve));
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    client = net.connect(server.address().port, "127.0.0.1");
    accepted = await connected;
  });

  afterAll(async () => {
    client.destroy();
    accepted.destroy();
    await new Promise((resolve) => server.close(resolve));
  });

  it("names this process, as this user, and refuses it as not a signed browser", async () => {
    const result = await checkCaller({ remotePort: accepted.remotePort, localPort: server.address().port, helperPath });

    expect(result).toEqual({ ok: false, reason: CALLER_REFUSALS.NOT_SIGNED_BROWSER, pid: process.pid, exe: expect.any(String) });
  });

  it("finds nobody on a port with no connection", async () => {
    const result = await checkCaller({ remotePort: 1, localPort: server.address().port, helperPath });

    expect(result).toEqual({ ok: false, reason: CALLER_REFUSALS.UNKNOWN_CALLER });
  });
});
