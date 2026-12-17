import { compile, run, setKmdEnv } from "kmd-script/src";
import path from "path";
import extend from "extend";
import { readdirSync, readFileSync } from "fs";
import { READ_FAILURE_REASON } from "../constants";

const development = process.env.STETHOSCOPE_ENV === "development";

let checks = false;

setKmdEnv({
  FILE_BASE_PATH: !development
    ? process.resourcesPath + path.sep
    : process.cwd(),
  NODE_ENV: process.env.STETHOSCOPE_ENV,
  NODE_PATH: process.execPath,
});

// the name a reader shows for a command: its first word, without a path
// (bitlocker-status.exe is run by its full install path)
export function commandName(shellStr = "") {
  const match = String(shellStr).trim().match(/^(?:'((?:[^']|'\\'')*)'|"([^"]*)"|(\S+))/);
  const first = match ? match[1] || match[2] || match[3] || "" : "";
  return first.split(/[\\/]/).pop() || "command";
}

// short, fixed wording: the reason is shown in the app, so it carries no
// command output (which can hold user or machine names)
export function describeFailure(error = {}) {
  if (error.code === "ENOENT") return READ_FAILURE_REASON.NOT_FOUND;
  if (error.timedOut) return READ_FAILURE_REASON.TIMED_OUT;
  if (typeof error.code === "number") return `exited with code ${error.code}`;
  if (typeof error.exitCode === "number") return `exited with code ${error.exitCode}`;
  return READ_FAILURE_REASON.FAILED;
}

// kmd's own tryExec returns "" on failure and keeps no trace of why. This one
// also adds { command, reason } to the script's `readErrors`, so a resolver
// that finds a value missing can say which command failed. `this` is the
// script's result object (kmd's pipe calls each step with it).
const kmdExec = require("kmd-script/src/commands/exec");
const kmdCommands = require("kmd-script/src/commands");

kmdCommands.tryExec = (defaultShellStr) =>
  async function (shellStr) {
    const execStr = shellStr || defaultShellStr;
    try {
      return await kmdExec(defaultShellStr)(shellStr);
    } catch (e) {
      const failure = { command: commandName(execStr), reason: describeFailure(e) };
      console.error(`reader: ${failure.command} ${failure.reason}`, e);
      this.readErrors = (this.readErrors || []).concat(failure);
      return "";
    }
  };

// quotes its input as one word for tryExec. The install path holds the user's
// profile folder name, and an apostrophe in it would end a plain '...'
kmdCommands.shellQuote = () => (value) => `'${value.replace(/'/g, "'\\''")}'`;

export async function precompile() {
  // list the folder rather than glob it: ( ) in the install path is glob
  // syntax and made the pattern match nothing (see server.js)
  const dir = path.resolve(__dirname, `../sources/${process.platform}`);
  const files = readdirSync(dir)
    .filter((file) => file.endsWith(".sh"))
    .map((file) => path.join(dir, file));

  return files.reduce((out, file) => {
    const { name } = path.parse(file);
    return {
      ...out,
      [name]: compile(readFileSync(file, "utf8")),
    };
  }, {});
}

// Never throws. A script whose every read failed still returns an object, so
// resolvers can tell "nothing read" from a value. This used to return `true`,
// which made every resolver that read `result.system.x` throw and fail the
// whole scan.
export async function runScriptFile(filePath, variables = {}) {
  try {
    const fn = compile(readFileSync(filePath, "utf8"), variables);
    const results = await run(fn);
    return results === undefined || results === null ? {} : results;
  } catch (e) {
    console.error(filePath, e);
    return {
      readErrors: [{ command: path.basename(filePath, ".sh"), reason: READ_FAILURE_REASON.FAILED }],
    };
  }
}

export async function compileAndRun(kmd, variables = {}) {
  const filePath = path.resolve(
    __dirname,
    `../sources/${process.platform}/${kmd}.sh`
  );
  return runScriptFile(filePath, variables);
}

/**
 * @deprecated
 */
export async function runAll() {
  const promises = Object.entries(checks).map(async ([name, script]) => {
    try {
      return await run(script);
    } catch (e) {
      return "";
    }
  });
  const checkData = await Promise.all(promises);
  return extend(true, {}, ...checkData);
}

/**
 * @deprecated
 */
export async function init() {
  checks = await precompile();
  return checks;
}

/**
 * @deprecated
 */
export async function evaluate(scriptName) {
  try {
    return await run(checks[scriptName]);
  } catch (e) {
    return "";
  }
}

export function safeParseInt(value, defaultValue = -1) {
  try {
    const parsedValue = parseInt(value, 10);
    if (isNaN(parsedValue)) {
      throw new Error("Value is not a valid number");
    }
    return parsedValue;
  } catch (error) {
    console.error(error.message);
    return defaultValue;
  }
}
