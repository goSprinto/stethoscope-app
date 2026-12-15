// POST /assist/authorization-code: signs Sprinto Assist, Sprinto's browser extension, in as the
// employee who connected this device. The extension sends a PKCE challenge; Sprinto answers, for this
// device's token, with an authorization code bound to it, which only the extension holding the
// verifier can redeem. No dialog: the extension asks silently, and only its admin's policy turns it on.
//
// Each request must come to 127.0.0.1 with Sprinto Assist's Origin, as a POST (a service worker's GET
// carries no Origin), from a process the caller check accepts (./callerProcess.js).

// The Chrome Web Store copy, which Edge installs too.
export const ASSIST_EXTENSION_ORIGIN = "chrome-extension://hijokocmjcpbndbbobinnonnfdjcmbil";

export const ASSIST_SIGN_IN_PATH = "/assist/authorization-code";

export const ASSIST_SIGN_IN_LIMIT = { max: 10, windowMs: 10 * 60 * 1000 };

const S256_CHALLENGE = /^[A-Za-z0-9_-]{43}$/;
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_FIELD_LENGTH = 200;

// fixed-window count of requests that passed the Host and Origin checks; each one may spawn the
// caller check's processes and reach Sprinto, whose own limit is per device token
export function createRateLimiter({ max, windowMs, now = Date.now }) {
  let windowStart = 0;
  let count = 0;
  return {
    take() {
      const at = now();
      if (at - windowStart >= windowMs) {
        windowStart = at;
        count = 0;
      }
      if (count >= max) return { allowed: false, retryAfterSeconds: Math.ceil((windowStart + windowMs - at) / 1000) };
      count += 1;
      return { allowed: true };
    },
  };
}

const isShortString = (value) => typeof value === "string" && value.length > 0 && value.length <= MAX_FIELD_LENGTH;

// the fields Sprinto needs, or null; Sprinto checks them again
export function parseAssistRequest(body) {
  if (!body || typeof body !== "object") return null;
  const { clientId, codeChallenge, clientInstanceId, orgPk } = body;
  if (!isShortString(clientId) || !isShortString(orgPk)) return null;
  if (typeof codeChallenge !== "string" || !S256_CHALLENGE.test(codeChallenge)) return null;
  if (typeof clientInstanceId !== "string" || !UUID_V4.test(clientInstanceId)) return null;
  return { clientId, codeChallenge, clientInstanceId, orgPk };
}

/**
 * Asks Sprinto for the code with this device's token. Runs in the main process, which holds the token.
 * Never rejects.
 *
 * @returns {Promise<{ outcome: "issued", code: string, baseUrl: string }
 *   | { outcome: "not_connected" | "rate_limited" | "unavailable" }
 *   | { outcome: "refused", reason: string }>}
 */
export async function requestAssistAuthorizationCode({ request, isConnected, readToken, baseUrl, fetchCode }) {
  if (!isConnected || !baseUrl) return { outcome: "not_connected" };
  let token = null;
  try {
    token = readToken();
  } catch (e) {
    token = null;
  }
  if (typeof token !== "string" || !token) return { outcome: "not_connected" };

  try {
    const code = await fetchCode(baseUrl, token, request);
    return typeof code === "string" && code ? { outcome: "issued", code, baseUrl } : { outcome: "unavailable" };
  } catch (err) {
    const status = err && err.response && err.response.status;
    if (status === 429) return { outcome: "rate_limited" };
    if (status >= 400 && status < 500) {
      const data = err.response.data;
      const reason = data && data.error && typeof data.error.code === "string" ? data.error.code : String(status);
      return { outcome: "refused", reason };
    }
    return { outcome: "unavailable" };
  }
}

/**
 * @param {object} deps
 * @param {number} deps.port the local API's port
 * @param {(connection: { remotePort: number, localPort: number }) => Promise<{ ok: boolean, reason?: string }>} deps.checkCaller
 * @param {(request: object) => Promise<object>} deps.getAuthorizationCode resolves as requestAssistAuthorizationCode
 * @param {{ info: Function, warn: Function }} deps.log
 */
export function createAssistSignInHandler({ port, checkCaller, getAuthorizationCode, log, limiter }) {
  const expectedHost = `127.0.0.1:${port}`;
  // not a parameter default: babel-preset-minify's name mangler crashes on one that calls a function
  const rateLimiter = limiter || createRateLimiter(ASSIST_SIGN_IN_LIMIT);

  return async function assistSignIn(req, res) {
    const answer = (status, body, outcome) => {
      log.info(`assist sign-in: ${outcome}`);
      return res.status(status).json(body);
    };

    // a page that rebinds a DNS name to 127.0.0.1 sends its own Host
    if (req.get("host") !== expectedHost || req.get("origin") !== ASSIST_EXTENSION_ORIGIN) {
      return answer(403, { error: "forbidden" }, "wrong host or origin");
    }

    const slot = rateLimiter.take();
    if (!slot.allowed) {
      res.set("Retry-After", String(slot.retryAfterSeconds));
      return answer(429, { error: "rate_limited" }, "rate limited");
    }

    const request = parseAssistRequest(req.body);
    if (!request) return answer(400, { error: "invalid_request" }, "invalid request");

    const caller = await checkCaller({ remotePort: req.socket.remotePort, localPort: port });
    if (!caller.ok) return answer(403, { error: "forbidden" }, `caller refused (${caller.reason})`);

    let result;
    try {
      result = await getAuthorizationCode(request);
    } catch (e) {
      result = { outcome: "unavailable" };
    }
    switch (result && result.outcome) {
      case "issued":
        return answer(200, { code: result.code, baseUrl: result.baseUrl }, "issued");
      case "not_connected":
        return answer(409, { error: "not_connected" }, "not connected");
      case "refused":
        return answer(502, { error: "refused", reason: result.reason }, `Sprinto refused (${result.reason})`);
      case "rate_limited":
        return answer(429, { error: "rate_limited" }, "Sprinto rate limited");
      default:
        return answer(503, { error: "unavailable" }, "Sprinto unavailable");
    }
  };
}
