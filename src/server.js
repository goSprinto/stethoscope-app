import { compile, setKmdEnv, run } from "kmd-script/src";
// import { graphiqlExpress } from 'graphql-server-express'
import { graphql } from "graphql";
import noCache from "nocache";
import { makeExecutableSchema } from "@graphql-tools/schema";
import { performance } from "perf_hooks";
import { PORT } from "./constants";
import kmd from "./lib/kmd";
import { collectUnreadable } from "./lib/readings";
import { Server } from "http";
import cors from "cors";
import express from "express";
import extend from "extend";
import { readdirSync, readFileSync } from "fs";
import helmet from "helmet";
import path from "path";
import pkg from "../package.json";
import Resolvers from "./resolvers/";
import { linuxScreenLockReport } from "./resolvers/platform/LinuxDevice";
import socketio from "socket.io";
import spacesToCamelCase from "./lib/spacesToCamelCase";
import yaml from "js-yaml";
import redact from "./lib/redact";
import createScanLimiter, { parseScanRequest } from "./lib/scanLimiter";
import {
  APP_ORIGIN,
  fullMatch,
  sprintoApiBaseUrl,
  isConfiguredOrigin,
  isWebAppOrigin,
} from "./lib/originCheck";

const Schema = readFileSync(path.join(__dirname, "../schema.graphql"), "utf8");
const IS_DEV = process.env.STETHOSCOPE_ENV === "development";
const app = express();
const server = new Server(app);
// the socket only feeds the app's own renderer, and its events carry the
// device access token, so refuse every other origin. Browsers let any page
// open a websocket to 127.0.0.1 (no CORS on websockets), so this check is
// what stops a website from listening in
const io = socketio(server, {
  wsEngine: require("ws").Server,
  allowRequest(req, callback) {
    const allowed = IS_DEV || req.headers.origin === APP_ORIGIN;
    callback(null, allowed);
  },
});

function matchHost(origin) {
  return (label) => fullMatch(label.pattern, origin);
}

setKmdEnv({
  NODE_ENV: process.env.STETHOSCOPE_ENV,
  FILE_BASE_PATH: process.resourcesPath + path.sep,
  NODE_PATH: process.execPath,
});

// lists the folder rather than globbing it: __dirname contains the install
// location, and ( ) in it (e.g. a C:\Users\name.PC(WORK) profile folder) is
// glob syntax, so the pattern matched no scripts
async function precompile() {
  const dir = path.resolve(__dirname, `./sources/${process.platform}`);
  return readdirSync(dir)
    .filter((file) => file.endsWith(".sh"))
    .map((file) => compile(readFileSync(path.join(dir, file), "utf8")));
}

// data that no top-level script collects: Linux reads the screen lock with the
// detected desktop's script only. Added to debug info and /raw.
async function platformData() {
  if (process.platform !== "linux") return {};
  try {
    return { screen: await linuxScreenLockReport() };
  } catch (e) {
    return {};
  }
}

// used to ensure that user is not shown multiple notifications for a login scan
// sessionId is used as a key
const alertCache = new Map();
const ALERT_CACHE_LIMIT = 1000;
// a scan whose scripts haven't finished by then is answered with 504 and its
// limiter slot freed
const SCAN_TIMEOUT_MS = 65000;

// scans requested by anything other than the app itself (V8-2213)
const scanLimiter = createScanLimiter();

function listen() {
  const serverInstance = server.listen(PORT, "127.0.0.1", () => {
    console.log(`GraphQL server listening on ${PORT}`);
    serverInstance.emit("server:ready");
  });
  return serverInstance;
}

// routes and middleware live on the module-level express app, so they are
// registered once; calling startServer again used to stack another full set
// on every automatic rescan
let routesRegistered = false;

export default async function startServer(
  env,
  log,
  language = "en-US",
  appActions
) {
  // later calls (autoscan recovery, re-created window) only need the server
  // to be listening again
  if (routesRegistered) {
    return server.listening ? server : listen();
  }
  routesRegistered = true;

  log.info("starting express server");
  const checks = await precompile();
  const find = (filePath) => path.join(__dirname, filePath);
  const settingsHandle = readFileSync(find("./practices/config.yaml"), "utf8");
  const defaultConfig = yaml.load(settingsHandle);

  app.use(helmet());
  app.use(noCache());
  app.use(express.urlencoded({ extended: true }));
  app.use(express.json());

  const schema = makeExecutableSchema({
    resolvers: Resolvers,
    typeDefs: Schema,
    introspection: false,
  });

  const { allowHosts = [], hostLabels = [] } = defaultConfig;

  // takes a scan slot for a remote caller and returns its release function, or
  // answers 429 and returns null. The app's own scans follow its schedule and
  // the user's rescan button, so they aren't limited
  function acquireScanSlot(req, res) {
    const origin = req.get("origin");
    if (origin === APP_ORIGIN) return () => {};
    const release = scanLimiter.acquire(origin || "unknown");
    if (!release) {
      log.warn(`Too many scans from ${origin}`);
      res.set("Retry-After", "60");
      res.status(429).json({ errors: [{ message: "Too many scans" }] });
      return null;
    }
    return release;
  }

  // wide open in dev, limited to hosts specified in './practices/config.yaml' in production
  const corsOptions = {
    origin(origin, callback) {
      if (IS_DEV) {
        return callback(null, true);
      }
      if (isConfiguredOrigin(origin, { allowHosts, hostLabels })) {
        return callback(null, true);
      }

      log.error(`Unauthorized request from ${origin}`);
      callback(new Error(`Unauthorized request from ${origin}`), false);
    },
    methods: "GET,OPTIONS,HEAD,POST",
  };

  // policy, instructions and config data should only be served to app
  const policyRequestOptions = {
    origin(origin, callback) {
      if (isWebAppOrigin(origin)) {
        callback(null, true);
      } else {
        log.error(`Unauthorized request from ${origin}`);
        callback(new Error(`Unauthorized request from ${origin}`), false);
      }
    },
  };

  app.use((req, res, next) => {
    // added resp headers to allow requests from allowed origins
    const origin = req.get("origin");
    if (isWebAppOrigin(origin)) {
      res.header("Access-Control-Allow-Origin", origin);
      res.header("Vary", "Origin"); // important for proxies
    }

    res.header("Access-Control-Allow-Private-Network", "true");

    if (req.method === "OPTIONS") {
      // Chromium preflights every public -> 127.0.0.1 request (Private/Local
      // Network Access), even simple ones Firefox sends without a preflight.
      // Without allow-methods/headers the preflight fails with a CORS error,
      // so answer it fully here; the per-route cors() never sees OPTIONS
      res.header("Access-Control-Allow-Methods", "GET,OPTIONS,HEAD,POST");
      const requestHeaders = req.get("access-control-request-headers");
      if (requestHeaders) {
        res.header("Access-Control-Allow-Headers", requestHeaders);
        res.vary("Access-Control-Request-Headers");
      }
      res.header("Access-Control-Max-Age", "600");
      res.status(204).send();
    } else {
      next();
    }
  });

  app.get("/debugger", cors(corsOptions), async (req, res) => {
    log.info("Collecting debug info");
    // the response holds the log file, process list and device data: only
    // the app itself (Menu > Copy Debug Info) gets it without asking. The
    // Host header says nothing about the caller, so it is not checked.
    // Sharing logs doesn't open DevTools: the user agreed to share logs only
    const origin = req.get("origin");
    const isApp = origin === APP_ORIGIN;
    const consent = isApp
      ? Promise.resolve()
      : appActions.requestLogPermission(origin || "an unknown caller");

    consent
      .then(async () => {
        log.warn(checks.length);
        const promises = Object.entries(checks).map(async ([name, script]) => {
          try {
            return await run(script);
          } catch (e) {
            return { name: { error: e } };
          }
        });
        const checkData = await Promise.all([...promises, platformData()]);
        // format response
        const sep = `\n${"=".repeat(20)}\n`;
        let file;
        try {
          file = readFileSync(log.getLogFile());
        } catch (e) {
          file = `No log file: ${e.code}`;
        }
        // older builds wrote bearer tokens to the log; never hand them out
        const noColor = redact(String(file).replace(/\[[\d]+m?:?/g, "")) + "\n";
        const str = JSON.stringify(extend(true, {}, ...checkData), null, 3);
        const version = `Stethoscope version: ${pkg.version}`;
        res.send(`${version}\nLOGS${sep}${noColor}DEVICE DATA${sep}${str}`);
      })
      .catch(() => {
        res.status(403).send("ACCESS DENIED");
      });
  });

  app.get("/raw", cors(corsOptions), async (req, res) => {
    // the response is the device's full inventory: OS, encryption, firewall,
    // installed apps and running processes. Only the app itself gets it
    // without asking (V8-2294); one prompt at a time, like /connect
    const origin = req.get("origin");
    if (origin !== APP_ORIGIN) {
      const allowed = await withConfirmation(res, () =>
        appActions.requestDeviceDataPermission(origin || "an unknown caller")
      );
      if (!allowed) return;
    }
    // runs every check script, like a scan, so it shares the scan limit
    const release = acquireScanSlot(req, res);
    if (!release) return;
    // as in /scan, a script that hangs must not hold the slot for good
    const rawTimer = setTimeout(() => {
      release();
      if (!res.headersSent) {
        res.status(504).json({ errors: [{ message: "Scan timed out" }] });
      }
    }, SCAN_TIMEOUT_MS);
    try {
      const promises = Object.entries(checks).map(async ([name, script]) => {
        try {
          return await run(script);
        } catch (e) {
          return "";
        }
      });
      const checkData = await Promise.all([...promises, platformData()]);
      if (!res.headersSent) res.json(extend(true, {}, ...checkData));
    } finally {
      clearTimeout(rawTimer);
      release();
    }
  });

  app.post(
    "/update-last-reported-timestamp",
    cors(corsOptions),
    async (req, res) => {
      // Record the timestamp of successful status report
      io.sockets.emit("sprinto:devicelogrecorded");
      res.status(201).send("Updated");
    }
  );

  // connect binds the device to a Sprinto org: the token and base URL it
  // stores receive every later device report. Only a Sprinto regional host is
  // accepted, and the user confirms in the agent, so no caller can rebind or
  // unbind the device silently (V8-2208)
  let confirmPending = false;
  const withConfirmation = async (res, confirm) => {
    // one dialog at a time, so a caller can't stack prompts
    if (confirmPending) {
      res.status(409).send("Another request is waiting for confirmation");
      return false;
    }
    confirmPending = true;
    try {
      await confirm();
      return true;
    } catch (e) {
      res.status(403).send("Declined");
      return false;
    } finally {
      confirmPending = false;
    }
  };

  app.post("/connect", cors(corsOptions), async (req, res) => {
    const { accessToken, firstName } = req.body || {};
    const baseUrl = sprintoApiBaseUrl(req.body && req.body.baseUrl, { isDev: IS_DEV });
    if (!baseUrl || typeof accessToken !== "string" || !accessToken) {
      log.error(`Rejected connect request from ${req.get("origin")}`);
      return res.status(400).send("Invalid connect request");
    }
    const name = typeof firstName === "string" ? firstName.slice(0, 100) : "";

    // the token is checked with Sprinto before anything is stored (V8-2208).
    // The check runs inside the confirmation lock, so a second /connect gets
    // 409 until this one has finished
    let check;
    const confirmed = await withConfirmation(res, async () => {
      await appActions.confirmConnect({ host: new URL(baseUrl).host, firstName: name });
      check = await appActions.verifyConnection({ accessToken, baseUrl });
    });
    if (!confirmed) return;

    if (!check.ok) {
      log.error(`connect: token check failed (${check.reason}${check.status ? ` ${check.status}` : ""})`);
      appActions.showConnectError(check.reason);
      return check.reason === "rejected"
        ? res.status(401).send("Sprinto did not accept the token")
        : res.status(502).send("Could not reach Sprinto to check the token");
    }

    io.sockets.emit("sprinto:deviceConnected", {
      data: { accessToken, baseUrl, firstName: name },
    });
    res.status(201).send("Updated");
  });

  app.post("/disconnect", cors(corsOptions), async (req, res) => {
    // Menu > Disconnect in the app is already the user's choice
    if (req.get("origin") !== APP_ORIGIN) {
      const confirmed = await withConfirmation(res, () =>
        appActions.confirmDisconnect(req.get("origin"))
      );
      if (!confirmed) return;
    }
    io.sockets.emit("sprinto:deviceDisconnected");
    res.status(200).send("Disconnected");
  });

  app.use(["/scan", "/graphql"], cors(corsOptions), async (req, res) => {
    // allow GET/POST requests and determine what property to use
    const key = req.method === "POST" ? "body" : "query";
    const origin = req.get("origin");
    const isRemote = origin !== APP_ORIGIN;

    // a malformed request used to throw inside this handler and hang
    const parsed = parseScanRequest(req[key]);
    if (parsed.error) {
      return res.status(400).json({ errors: [{ message: parsed.error }] });
    }

    if (parsed.query.includes("__schema") || parsed.query.includes("__type")) {
      const error = new Error("Introspection queries are not allowed.");
      log.error(`Introspection query incoming`);
      return res.status(400).json({ error: error.message });
    }

    const releaseSlot = acquireScanSlot(req, res);
    if (!releaseSlot) return;
    // set upper boundary on scan time (65 seconds)
    // req.setTimeout only logged, so a check script that hung kept the
    // request open for good; answer 504 instead so the caller can recover.
    // The limiter slot is held until the scan's scripts finish, or until this
    // timer gives up on them. The timer is not cleared when the caller
    // disconnects: it is the only thing that frees the slot if a script hangs
    const scanTimer = setTimeout(() => {
      releaseSlot();
      if (res.headersSent) return;
      log.error("Request timed out");
      io.sockets.emit("scan:error", { error: "Scan timed out" });
      res.status(504).json({ errors: [{ message: "Scan timed out" }] });
    }, SCAN_TIMEOUT_MS);
    let remoteLabel = "DrSprinto";

    // Try to find the host label to display in app ("Last scanned by X")
    if (isRemote) {
      const match = matchHost(origin);
      const label = hostLabels.find(match);
      if (label) {
        remoteLabel = label.name;
      }
    }
    const { sessionId = false } = req[key];
    const { query } = parsed;
    const policy = parsed.variables;
    // native notifications are only shown for external requests and
    // are throttled by the users's session id
    const showNotification = sessionId && !alertCache.has(sessionId);
    const start = performance.now();
    const context = {};
    // don't await os.sh here so it runs alongside the scan's other scripts
    // instead of before them. Resolvers share this cached promise, and this
    // .then is attached first, so the AWS workspace override is applied
    // before any resolver sees the result
    kmd("os", context).then((device) => {
      // a failed os read has no `system` block; give it an empty one so the
      // resolvers that read device.system.platform see "unknown", not a throw
      if (device && typeof device === "object" && !device.system) {
        device.system = {};
      }
      const platform = device?.system?.platform;
      if (platform && platform.includes("Server 2016 Datacenter")) {
        device.system.platform = "awsWorkspace";
      }
    });
    // throttle native push notifications to user by session id
    if (sessionId && !alertCache.has(sessionId)) {
      // callers choose session ids, so keep the cache bounded
      if (alertCache.size >= ALERT_CACHE_LIMIT) {
        alertCache.delete(alertCache.keys().next().value);
      }
      alertCache.set(sessionId, true);
    }

    // if a policy was passed, tell the UI a scan has started
    if (Object.keys(policy).length) {
      io.sockets.emit("scan:init", { remote: isRemote, remoteLabel });
    }

    graphql({
      schema,
      source: query,
      rootValue: null,
      contextValue: context,
      variableValues: policy,
    })
      .then((result) => {
        // already answered with 504
        if (res.headersSent) return;
        const total = performance.now() - start;
        const { data = {}, errors } = result;
        let scanResult = { noResults: true };

        // A field that still threw is listed with the readings that could not
        // be read; the rest of the scan is kept and reported
        const unreadable = collectUnreadable(context, errors);
        if (!result.extensions) {
          result.extensions = {};
        }
        result.extensions.unreadable = unreadable;
        if (unreadable.length) {
          log.warn(`server:scan unreadable ${JSON.stringify(unreadable)}`);
        }
        if (errors) {
          log.error(`server:scan field errors ${errors.map(String).join(" | ")}`);
        }

        const partial = Boolean(
          data && ((data.policy && data.policy.validate) || data.device)
        );
        if (errors && !isRemote && !partial) {
          const errMessage = errors.reduce((p, c) => p + c + "\n", "");
          // throwing here never sent a response, so the app's request hung
          // until the 65s timeout above while the loader kept spinning
          log.error(`server:scan errors ${errMessage}`);
          io.sockets.emit("scan:error", { error: errMessage });
          return res.json(result);
        }

        // update the tray icon if a policy result is in the response
        if (data.policy && data.policy.validate) {
          appActions.setScanStatus(data.policy.validate.status);
          scanResult = {
            result,
            remote: isRemote,
            remoteLabel,
            policy,
            showNotification,
            unreadable,
          };
        }

        // inform UI that scan is complete
        io.sockets.emit("scan:complete", scanResult);
        result.extensions.timing = { total };
        res.json(result);
      })
      .catch((err) => {
        io.sockets.emit("scan:error", { error: err.message });
        log.error(`server:scan failed ${err.message}`);
        if (!res.headersSent) {
          res.status(500).json({ errors: [{ message: err.message }] });
        }
      })
      .finally(() => {
        clearTimeout(scanTimer);
        releaseSlot();
      });
  });

  app.get("/config", serveConfig("config"));
  app.get("/policy", serveConfig("policy", { transform: spacesToCamelCase }));
  // default to English if system language isn't supported
  app.get(
    "/instructions",
    serveConfig(`instructions.${language}`, {
      fallback: "instructions.en",
    })
  );

  // serves up YAML files
  function serveConfig(filename, options) {
    let fallback = false;
    let transform = (x) => x;
    if (options) {
      if (options.fallback) {
        fallback = options.fallback;
      }
      if (options.transform) {
        transform = options.transform;
      }
    }

    const getFilePath = (name) => find(`./practices/${name}.yaml`);

    return [
      cors(policyRequestOptions),
      (req, res) => {
        const filePath = getFilePath(filename);
        try {
          const response = yaml.load(readFileSync(filePath, "utf8"));
          res.json(transform(response));
        } catch (e) {
          log.error(`Failed to load and transform ${filePath}`);
          if (fallback && typeof fallback === "string") {
            const response = yaml.load(
              readFileSync(getFilePath(fallback), "utf8")
            );
            res.json(transform(response));
          }
        }
      },
    ];
  }

  // handles all other routes
  app.get("*", (_, res) => res.status(403).end());

  // error handler
  app.use((err, req, res, next) => {
    res.status(500).format({
      "application/json": () => {
        res.send({ error: err.message });
      },
      default: () => {
        res.send(err.message);
      },
    });
    log.error(`server: ${err.message}`);
  });

  return listen();
}

process.on("unhandledRejection", (reason) => {
  console.log(
    "unhandledRejection",
    reason.message,
    reason.reason,
    reason.stack
  );
});
