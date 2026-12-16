import { sprintoApiBaseUrl } from "./originCheck";
import { isExternalWebUrl } from "./isTrustedUrl";

// whether the page may have this URL opened in the user's browser (V8-2585):
// https only, and only on a Sprinto regional host. The URL is parsed, so a host
// like app.sprinto.com.evil.tld or a localhost subdomain does not pass.
// Development builds also link to the local web app over http.
export function canOpenExternal(target, options) {
  const isDev = !!(options && options.isDev);
  let origin;
  try {
    origin = new URL(target).origin;
  } catch (e) {
    return false;
  }
  if (sprintoApiBaseUrl(origin, { isDev }) && isExternalWebUrl(target)) {
    return true;
  }
  return isDev && origin === "http://localhost:5000";
}
