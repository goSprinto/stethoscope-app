import { LINUX_SUPPORT, SETTINGS } from "../constants";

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
