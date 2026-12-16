/* global fetch */
import { HOST, PASS, FAIL } from "../constants";
import { VALIDATE_QUERY } from "./scanQueries";
const remote = window.require("@electron/remote");
const log = remote.getGlobal("log");

// the server answers within 65s; allow for that plus the request itself
const SCAN_TIMEOUT_MS = 90 * 1000;

// a scan with no usable result: name the fields that failed rather than
// "Scan failed", e.g. "Could not read: device.osVersion"
export const scanError = (errors = []) => {
  const fields = errors
    .map(({ path }) => (Array.isArray(path) ? path.join(".") : null))
    .filter(Boolean);
  const error = new Error(
    fields.length
      ? `Could not read: ${Array.from(new Set(fields)).join(", ")}`
      : (errors[0] && errors[0].message) || "Scan failed"
  );
  error.unreadable = fields;
  return error;
};

const handleValidate = (result, partitions, device, practices, platform) => {
  const { status, ...rest } = result;
  const nonNullValues = Object.keys(rest).filter((key) => result[key]);

  return nonNullValues.reduce((acc, key) => {
    let itemStatus = rest[key];
    // some policy results are enumerable, reduce them to PASS/FAIL
    if (Array.isArray(itemStatus)) {
      if (itemStatus.every((item) => item.status === PASS)) {
        itemStatus = PASS;
      } else if (itemStatus.some((item) => item.status === FAIL)) {
        itemStatus = FAIL;
      }
    }

    let item = {};

    try {
      item = {
        title: key,
        name: key,
        status: itemStatus,
        actions: "",
        link: "",
        ...practices[key],
        directions: practices[key].directions[platform],
      };
    } catch (e) {
      log.error(`Stethoscope:handleValidate - ${e.message}`);
      return acc;
    }

    if (Array.isArray(rest[key])) {
      item.results = rest[key];
    }

    switch (itemStatus) {
      case "PASS":
        acc.done.push(item);
        break;
      case "FAIL":
        acc.critical.push(item);
        break;
      case "UNKNOWN":
        acc.unknown.push(item);
        break;
      case "ERROR":
        acc.error.push(item);
        break;
      default:
        acc.suggested.push(item);
    }

    return acc;
  }, partitions);
};

// a scan that never answers would keep scanIsRunning set and skip every later
// automatic scan; give up after SCAN_TIMEOUT_MS
const requestScan = async (options) => {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), SCAN_TIMEOUT_MS);
  try {
    return await fetch(`${HOST}/scan`, { ...options, signal: controller.signal });
  } catch (err) {
    throw err.name === "AbortError" ? new Error("Scan timed out") : err;
  } finally {
    clearTimeout(timeout);
  }
};

export default class Stethoscope {
  static partitionSecurityInfo(policy, result, device, practices, platform) {
    const partitions = {
      critical: [],
      suggested: [],
      unknown: [],
      done: [],
      error: [],
    };

    return handleValidate(result, partitions, device, practices, platform);
  }
  // privately retry request until a response is given
  static __repeatRequest(policy, resolve, reject) {
    const query = VALIDATE_QUERY;

    const options = {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query, variables: { policy } }),
    };

    requestScan(options)
      .then((res) => {
        switch (res.status) {
          case 200:
            return res.json();
          case 204:
            throw new Error("retry");
          default:
            return res;
        }
      })
      .then(({ errors, data = {}, extensions = {} }) => {
        const { timing = { total: 0 }, unreadable = [] } = extensions;
        const { policy, device } = data || {};
        // fields that failed are listed in `unreadable`; the rest of the
        // scan is still shown
        if (policy && policy.validate) {
          resolve({ result: policy.validate, device, timing, unreadable });
        } else if (errors) {
          reject(scanError(errors));
        } else {
          const { validate: result } = policy;
          resolve({ result, device, timing, unreadable });
        }
      })
      .catch((err) => {
        if (err.message === "retry") {
          return this.__repeatRequest(policy, resolve, reject);
        } else {
          reject(err);
        }
      });
  }

  static getDeviceInfo() {
    const query = `query GetDevice {
      device {
        deviceId
        deviceName
        serialNumber
        platform
        platformName
        distroName
        osVersion
        osName
        firmwareVersion
        hardwareModel
        friendlyName
        hardwareSerial
        stethoscopeVersion
        screenLockDelay
      }
    }`;

    const options = {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query }),
    };

    return new Promise((resolve, reject) => {
      requestScan(options)
        .then((res) => {
          switch (res.status) {
            case 200:
              return res.json();
            default:
              return res;
          }
        })
        .then(({ errors, data = {} }) => {
          const { device } = data || {};
          if (errors && !device) {
            reject(scanError(errors));
          } else {
            resolve({ device });
          }
        })
        .catch((err) => {
          reject(err);
        });
    });
  }

  // public API
  static validate(policy) {
    return new Promise((resolve, reject) => {
      this.__repeatRequest(policy, resolve, reject);
    });
  }
}
