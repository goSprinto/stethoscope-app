// Who is on the other end of a loopback connection to the local API, and is it a browser that may
// ask for Sprinto Assist's sign-in? Any local program can send Sprinto Assist's Origin header, so
// /assist/authorization-code also checks the process behind the connection:
//   - it runs as the same OS user as Dr. Sprinto;
//   - macOS: its running code is intact (codesign --verify +<pid>), and its executable meets the
//     requirement of stable Chrome's or Edge's network helper, signed by Google or Microsoft;
//   - Windows (untested on a real machine): its executable is chrome.exe or msedge.exe with a valid
//     Authenticode signature from Google LLC or Microsoft Corporation.
// Anywhere else (Linux), and whenever the check can't finish (a missing helper, a tool that fails or
// times out), the caller is refused.
//
// It can't refuse a program running as the same user that starts a signed browser with a copy of
// Sprinto Assist: such a program can already read the browser profile, Sprinto Assist's tokens included.
import { execFile } from "child_process";
import path from "path";

export const CALLER_REFUSALS = {
  UNSUPPORTED_PLATFORM: "unsupported_platform",
  UNKNOWN_CALLER: "unknown_caller",
  AMBIGUOUS_CALLER: "ambiguous_caller",
  OTHER_USER: "other_user",
  NOT_SIGNED_BROWSER: "not_signed_browser",
  CHECK_FAILED: "check_failed",
};

const COMMAND_TIMEOUT_MS = 2000;
// PowerShell's cold start plus its CIM queries can take seconds; Sprinto Assist waits 10 s on Windows
export const WINDOWS_CHECK_TIMEOUT_MS = 6000;

// The network process is the plain helper in both browsers ("… Helper (Aperitif)" on Chrome and Edge
// 158), and it alone holds the connection. A Google or Microsoft team ID alone isn't enough: VS Code
// is signed by Microsoft's team too, and its extension host runs any code.
export const MAC_BROWSER_REQUIREMENT = [
  '(identifier "com.google.Chrome.helper" and anchor apple generic and certificate leaf[subject.OU] = "EQHXZ8M8AV")',
  '(identifier "com.microsoft.edgemac.helper" and anchor apple generic and certificate leaf[subject.OU] = "UBF8T346G9")',
].join(" or ");

// Microsoft signs PowerShell too, so the signer alone isn't enough: each signer goes with its browser.
export const WINDOWS_BROWSERS = {
  "chrome.exe": "O=Google LLC",
  "msedge.exe": "O=Microsoft Corporation",
};

const CODESIGN = "/usr/bin/codesign";

function runCommand(file, args, options = {}) {
  return new Promise((resolve) => {
    execFile(
      file,
      args,
      { timeout: COMMAND_TIMEOUT_MS, windowsHide: true, ...options },
      (error, stdout, stderr) => {
        const code = error ? (typeof error.code === "number" ? error.code : -1) : 0;
        resolve({ code, stdout: String(stdout || ""), stderr: String(stderr || "") });
      }
    );
  });
}

// the helper ships in the app's resources, beside mac-screenlock-check
export function macHelperPath(options) {
  const isDev = options && typeof options.isDev === "boolean" ? options.isDev : process.env.STETHOSCOPE_ENV === "development";
  return isDev
    ? path.resolve(__dirname, "../../mac-caller-process/caller-process")
    : path.join(process.resourcesPath || "", "mac-caller-process", "caller-process");
}

const refuse = (reason, details = {}) => ({ ok: false, reason, ...details });

// "<pid> <uid> <path>": the path may hold spaces, so it is the rest of the line
export function parseHelperOutput(stdout) {
  const match = /^(\d+) (\d+) (\/.+)$/.exec(String(stdout).replace(/\n$/, ""));
  if (!match) return null;
  return { pid: Number(match[1]), uid: Number(match[2]), exe: match[3] };
}

async function checkMacCaller({ remotePort, localPort, run, helperPath, uid }) {
  const lookup = await run(helperPath, [String(remotePort), String(localPort)]);
  if (lookup.code === 3) return refuse(CALLER_REFUSALS.AMBIGUOUS_CALLER);
  const peer = lookup.code === 0 ? parseHelperOutput(lookup.stdout) : null;
  if (!peer) return refuse(CALLER_REFUSALS.UNKNOWN_CALLER);
  if (peer.uid !== uid) return refuse(CALLER_REFUSALS.OTHER_USER, { pid: peer.pid });

  // A requirement test against the running process fails even for genuine Chrome, so: the running
  // code must be intact, and the file it runs from must meet the browser requirement.
  const [live, file] = await Promise.all([
    run(CODESIGN, ["--verify", `+${peer.pid}`]),
    run(CODESIGN, ["--verify", `-R=${MAC_BROWSER_REQUIREMENT}`, peer.exe]),
  ]);
  if (live.code !== 0 || file.code !== 0) {
    return refuse(CALLER_REFUSALS.NOT_SIGNED_BROWSER, { pid: peer.pid, exe: peer.exe });
  }
  return { ok: true, pid: peer.pid, exe: peer.exe };
}

// One PowerShell run: the TCP table (Get-NetTCPConnection reads the same table as
// GetExtendedTcpTable), the owning process, its owner, and the Authenticode signature of its file.
// The ports come in through the environment, never the script text.
const WINDOWS_SCRIPT = [
  "$ErrorActionPreference = 'Stop'",
  "$rows = @(Get-NetTCPConnection -State Established -LocalAddress 127.0.0.1 -LocalPort ([uint16]$env:CALLER_PORT) -RemoteAddress 127.0.0.1 -RemotePort ([uint16]$env:SERVER_PORT) -ErrorAction SilentlyContinue)",
  "$pids = @($rows | ForEach-Object { $_.OwningProcess } | Sort-Object -Unique)",
  "if ($pids.Count -ne 1) { [Console]::Out.Write((@{ matches = $pids.Count } | ConvertTo-Json -Compress)); exit 0 }",
  "$proc = Get-CimInstance Win32_Process -Filter \"ProcessId = $([int]$pids[0])\"",
  "$owner = Invoke-CimMethod -InputObject $proc -MethodName GetOwnerSid",
  "$sig = Get-AuthenticodeSignature -LiteralPath $proc.ExecutablePath",
  "[Console]::Out.Write((@{ matches = 1; pid = [int]$pids[0]; path = [string]$proc.ExecutablePath; ownerSid = [string]$owner.Sid; selfSid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value; status = [string]$sig.Status; subject = [string]$sig.SignerCertificate.Subject } | ConvertTo-Json -Compress))",
].join("; ");

// Decides from what the PowerShell run reported; anything missing or unexpected refuses.
export function judgeWindowsCaller(stdout) {
  let report;
  try {
    report = JSON.parse(stdout);
  } catch (e) {
    return refuse(CALLER_REFUSALS.CHECK_FAILED);
  }
  if (!report || typeof report !== "object") return refuse(CALLER_REFUSALS.CHECK_FAILED);
  if (report.matches === 0) return refuse(CALLER_REFUSALS.UNKNOWN_CALLER);
  if (report.matches !== 1) return refuse(CALLER_REFUSALS.AMBIGUOUS_CALLER);
  const { pid, path: exe, ownerSid, selfSid, status, subject } = report;
  if (typeof ownerSid !== "string" || !ownerSid || ownerSid !== selfSid) {
    return refuse(CALLER_REFUSALS.OTHER_USER, { pid });
  }
  const signer = typeof exe === "string" ? WINDOWS_BROWSERS[path.win32.basename(exe).toLowerCase()] : null;
  const subjectParts = typeof subject === "string" ? subject.split(/,\s*/) : [];
  if (status !== "Valid" || !signer || !subjectParts.includes(signer)) {
    return refuse(CALLER_REFUSALS.NOT_SIGNED_BROWSER, { pid, exe });
  }
  return { ok: true, pid, exe };
}

async function checkWindowsCaller({ remotePort, localPort, run }) {
  const powershell = path.win32.join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  const result = await run(powershell, ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", WINDOWS_SCRIPT], {
    env: { ...process.env, CALLER_PORT: String(remotePort), SERVER_PORT: String(localPort) },
    timeout: WINDOWS_CHECK_TIMEOUT_MS,
  });
  if (result.code !== 0) return refuse(CALLER_REFUSALS.CHECK_FAILED);
  return judgeWindowsCaller(result.stdout);
}

/**
 * @param {{ remotePort: number, localPort: number }} connection the caller's port and the server's
 * @returns {Promise<{ ok: true, pid: number, exe: string } | { ok: false, reason: string, pid?: number, exe?: string }>}
 *   never rejects
 */
// Defaults are set in the body: babel-preset-minify's name mangler crashes on a parameter default
// that calls a function of this module.
export async function checkCaller({ remotePort, localPort, platform, run, helperPath, uid }) {
  if (!Number.isInteger(remotePort) || !Number.isInteger(localPort)) return refuse(CALLER_REFUSALS.UNKNOWN_CALLER);
  const os = platform || process.platform;
  const runner = run || runCommand;
  try {
    if (os === "darwin") {
      const ownUid = uid !== undefined ? uid : process.getuid();
      return await checkMacCaller({ remotePort, localPort, run: runner, helperPath: helperPath || macHelperPath(), uid: ownUid });
    }
    if (os === "win32") return await checkWindowsCaller({ remotePort, localPort, run: runner });
    return refuse(CALLER_REFUSALS.UNSUPPORTED_PLATFORM);
  } catch (e) {
    return refuse(CALLER_REFUSALS.CHECK_FAILED);
  }
}
