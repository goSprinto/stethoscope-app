import crypto from "crypto";
import { APP_ORIGIN } from "./originCheck";

// The local API used to take "the request has Origin: drsprinto://main" as
// proof that the DrSprinto app itself is calling. A header is only text, so any
// program on the machine could send it and skip the consent prompts (V8-2582).
// Now the app also sends a random secret made at each launch. It lives in the
// main process's memory only: the page never sees it, because the main process
// adds it to the app window's requests to the local API.
export const APP_TOKEN_HEADER = "x-drsprinto-app-token";

let token = null;

export function getAppToken() {
  if (!token) token = crypto.randomBytes(32).toString("hex");
  return token;
}

const sameSecret = (given, expected) => {
  if (typeof given !== "string") return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};

// headers: a Node request's headers object (lower-case names)
export function isAppRequest(headers = {}) {
  return (
    headers.origin === APP_ORIGIN &&
    sameSecret(headers[APP_TOKEN_HEADER], getAppToken())
  );
}

// how a caller is named in a prompt to the user. A request that claims to be
// the app without the secret must not look like the app
export function callerName(headers = {}) {
  if (isAppRequest(headers)) return "DrSprinto";
  if (headers.origin === APP_ORIGIN) return "a local program claiming to be DrSprinto";
  return headers.origin || "an unknown caller";
}
