import { AUTH_REFUSAL_CODE } from "../constants";

const {
  TOKEN_MISSING,
  UNKNOWN_DEVICE,
  USER_INACTIVE,
  USER_OUT_OF_SCOPE,
  ORG_DEACTIVATED,
  TOKEN_REVOKED,
  TOKEN_REPLACED,
  TOKEN_SUPERSEDED,
  TOKEN_EXPIRED,
  SERIAL_MISMATCH,
} = AUTH_REFUSAL_CODE;

const SIGNED_OUT = {
  message:
    "This device is no longer connected to Sprinto. Sign in again to resume reporting.",
  canSignIn: true,
};

// canSignIn is false where only an admin can fix it: signing in again would
// be refused the same way
const REASONS = {
  [TOKEN_MISSING]: SIGNED_OUT,
  [UNKNOWN_DEVICE]: SIGNED_OUT,
  [TOKEN_REVOKED]: SIGNED_OUT,
  [TOKEN_SUPERSEDED]: SIGNED_OUT,
  [TOKEN_EXPIRED]: SIGNED_OUT,
  [TOKEN_REPLACED]: {
    message:
      "This device is now connected under another Sprinto user. If it's yours, sign in again.",
    canSignIn: true,
  },
  [SERIAL_MISMATCH]: {
    message:
      "This connection belongs to a different device. Sign in again on this device.",
    canSignIn: true,
  },
  [USER_INACTIVE]: {
    message:
      "Your Sprinto account is no longer active, so this device can't report. Contact your admin.",
    canSignIn: false,
  },
  [USER_OUT_OF_SCOPE]: {
    message:
      "Your admin hasn't included you in device monitoring. Contact your admin if this is wrong.",
    canSignIn: false,
  },
  [ORG_DEACTIVATED]: {
    message:
      "Your organization's Sprinto account is inactive. Contact your admin.",
    canSignIn: false,
  },
};

// a server without refusal codes, or a code this version doesn't know
const UNKNOWN_REASON = {
  message: `${SIGNED_OUT.message} If that doesn't work, contact your admin.`,
  canSignIn: true,
};

export default function describeSignInReason(code) {
  return Object.prototype.hasOwnProperty.call(REASONS, code)
    ? REASONS[code]
    : UNKNOWN_REASON;
}
