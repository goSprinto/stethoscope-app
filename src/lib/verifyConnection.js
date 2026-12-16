import { CONNECTION_FAILURE_REASON } from "../constants";

// Sorts an error from a call to Sprinto into { ok: false, reason, status,
// code }: reason is "rejected" (Sprinto refused the token) or "unreachable"
// (network error, timeout, server error); code is the refusal code Sprinto
// sends with a 401 (AUTH_REFUSAL_CODE), absent from older servers
export function connectionFailure(err) {
  const response = err && err.response;
  const status = response && response.status;
  const rejected = status === 401 || status === 403;
  const failure = {
    ok: false,
    reason: rejected
      ? CONNECTION_FAILURE_REASON.REJECTED
      : CONNECTION_FAILURE_REASON.UNREACHABLE,
    status,
  };
  const code = response && response.data && response.data.error && response.data.error.code;
  if (typeof code === "string") failure.code = code;
  return failure;
}

// Sprinto turned the report itself down, so sending it again can't work. 401 is
// about the token, and 408 and 429 ask for another try later
export function isReportRefused(err) {
  const status = err && err.response && err.response.status;
  return status >= 400 && status < 500 && ![401, 408, 429].includes(status);
}

// Checks a token from /connect before the agent stores it (V8-2208): it
// fetches the policy with it, the same call the agent makes right after
// connecting. Resolves (never rejects) to { ok: true }, or connectionFailure
export default async function verifyConnection(getPolicy, baseUrl, accessToken) {
  try {
    await getPolicy(baseUrl, accessToken);
    return { ok: true };
  } catch (err) {
    return connectionFailure(err);
  }
}
