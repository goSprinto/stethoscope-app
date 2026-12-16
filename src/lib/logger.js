import { app } from "electron";
import winston from "winston";
import fs from "fs";
import path from "path";
import moment from "moment";
import redact from "./redact";
require("winston-daily-rotate-file");
const IS_DEV = process.env.STETHOSCOPE_ENV === "development";

let log;
// log path is %USERDATA%/Stethoscope/application-log-{YYYY-MM-DD}.log
let userDataPath = __dirname;
try {
  userDataPath = app.getPath("userData");
} catch (e) {}

// DEV log file names are prefixed with dev-
const envPrefix = IS_DEV ? "dev-" : "";
const daysKept = IS_DEV ? 1 : 3;
const logLevels = ["error", "warn", "info", "verbose", "debug", "silly"];
const logColors = ["red", "yellow", "cyan", "magenta"];
// logs that will continue to output in prod
// change if you want more than 'error' and 'warn'
const productionLogs = logLevels.slice(0, 2);

// The log library forgets the files it wrote when its options change, as they
// did after 4.0.8, so logs left by an earlier version are removed here
function removeOldLogs() {
  const prefix = `${envPrefix}application-`;
  const oldest = moment().subtract(daysKept, "days");
  fs.readdir(userDataPath, (_, names = []) =>
    names.forEach((name) => {
      if (!name.startsWith(prefix)) return;
      const date = name.slice(prefix.length, prefix.length + 10);
      if (!moment(date, "YYYY-MM-DD", true).isBefore(oldest, "day")) return;
      fs.unlink(path.join(userDataPath, name), (e) => {
        if (e) log.warn(`old log not removed: ${e.code}`);
      });
    })
  );
}

if (!global.log) {
  const filename = `${envPrefix}application-%DATE%.log`;
  const format = winston.format.combine(
    winston.format.timestamp(),
    winston.format.printf(
      (info) =>
        `${info.timestamp} ${info.level} - ${redact(String(info.message))}`
    )
  );
  const consoleTransport = new winston.transports.Console({ format });

  log = winston.createLogger({ format: winston.format.simple() });
  const useConsole = () => {
    if (!log.transports.includes(consoleTransport)) log.add(consoleTransport);
  };
  // without a listener, a log file error would stop the app
  log.on("error", (e) => {
    useConsole();
    log.error(`log file unavailable: ${e.message}`);
  });

  try {
    // no maxSize: with it, file-stream-rotator uses the log's path as a regular
    // expression, and throws when the user's folder name has an unmatched ( ) [
    const file = new winston.transports.DailyRotateFile({
      filename,
      datePattern: "YYYY-MM-DD",
      dirname: path.resolve(userDataPath),
      zippedArchive: true,
      maxFiles: `${daysKept}d`,
      format,
    });
    // the transport doesn't pass on errors from opening or writing the file
    file.logStream.on("error", (e) => file.emit("error", e));
    // at startup, and each day while the app stays open
    file.on("new", removeOldLogs);
    log.add(file);
  } catch (e) {
    log.emit("error", e);
  }

  log.getLogFile = function () {
    return path.join(
      path.resolve(userDataPath),
      filename.replace("%DATE%", moment().format("YYYY-MM-DD"))
    );
  };

  // support multiple arguments to winston logger
  const wrapper = (original, level) => {
    return (...args) =>
      original(
        args
          .map((o) => {
            let color = false;
            let transform = (s) => s;

            if (IS_DEV) {
              const index = logLevels.indexOf(level);
              if (index > -1) {
                color = logColors[index];
              }
            }
            if (typeof o === "string") return transform(o);
            return transform(JSON.stringify(o, null, 2));
          })
          .join(" ")
      );
  };

  // log all levels in DEV, to default file logger AND console
  if (IS_DEV) {
    logLevels.forEach((level) => {
      log[level] = wrapper(log[level], level);
    });
    useConsole();
  } else {
    // only error/warn should be logged in prod
    logLevels.forEach((level) => {
      if (productionLogs.includes(level)) {
        log[level] = wrapper(log[level]);
      } else {
        log[level] = () => {};
      }
    });
  }

  global.log = log;
}

// make the winston logger available to the renderer
export default log;
