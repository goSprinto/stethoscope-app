import { LINUX_SUPPORT, SCREEN_LOCK_READINGS, SETTINGS } from "../constants";

const KNOWN = Object.values(LINUX_SUPPORT);

// What Sprinto said about this Linux system in its reply to the last report.
// It only says something when the org checks Linux support, so a reply
// without it clears what an earlier one saved.
export function saveLinuxSupport(settings, reply) {
  const answer = reply && reply.linuxSupport;
  if (answer && KNOWN.includes(answer.osSupport)) {
    settings.set(SETTINGS.LINUX_SUPPORT, {
      osSupport: answer.osSupport,
      screenLockUnreadable: answer.screenLockUnreadable === true,
    });
  } else {
    settings.delete(SETTINGS.LINUX_SUPPORT);
  }
}

export function getLinuxSupport(settings) {
  return settings.get(SETTINGS.LINUX_SUPPORT, null);
}

// The readings the "couldn't check some settings" notice should still list.
// When the Linux notice tells the employee to upload screen-lock evidence,
// "restart and scan again" would contradict it
export function readingsLeftToExplain(unreadable, linuxSupport) {
  const readings = unreadable || [];
  const lockExplained =
    Boolean(linuxSupport) &&
    (linuxSupport.osSupport === LINUX_SUPPORT.UNSUPPORTED ||
      linuxSupport.screenLockUnreadable === true);
  return lockExplained
    ? readings.filter(({ check }) => !SCREEN_LOCK_READINGS.includes(check))
    : readings;
}
