import { APP_TOKEN_HEADER, getAppToken } from "./appToken";

// the only requests the app's page headers are rewritten for: the local API
export function localApiUrls(port) {
  return [`http://127.0.0.1:${port}/*`, `ws://127.0.0.1:${port}/*`];
}

// The page is loaded from a file, so its requests to the local API carry no
// useful Origin. They are given the app's own origin, and the launch secret
// that tells the local API this is the app and not another program that sends
// the same Origin (V8-2582). Only the app's own page gets the secret, and the
// page never reads it: it is added here, after the request leaves the page.
// A secret header the page sets itself is dropped.
export function headersForLocalApi(details, { appOrigin, isAppPage }) {
  const requestHeaders = { ...details.requestHeaders };
  Object.assign(requestHeaders, { Origin: appOrigin, Referrer: appOrigin });
  Object.keys(requestHeaders)
    .filter((name) => name.toLowerCase() === APP_TOKEN_HEADER)
    .forEach((name) => delete requestHeaders[name]);
  const sender = details.webContents;
  if (sender && !sender.isDestroyed() && isAppPage(sender)) {
    requestHeaders[APP_TOKEN_HEADER] = getAppToken();
  }
  return requestHeaders;
}
