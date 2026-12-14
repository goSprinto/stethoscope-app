import React from "react";
import ActionIcon, { VARIANTS } from "../ActionIcon";
import ButtonLink from "./ButtonLink";
import { LINUX_SUPPORT } from "../constants";

const MESSAGES = {
  [LINUX_SUPPORT.UNSUPPORTED]: {
    title: "Dr Sprinto doesn't support this Linux system",
    body:
      "Dr Sprinto checks Ubuntu and Debian. On other systems your checks " +
      "show as failing until you upload evidence: a screenshot for each " +
      "failing check, from your devices page in Sprinto. If you reinstall " +
      "the system, upload the evidence again.",
    showLink: true,
  },
  [LINUX_SUPPORT.PAST_SUPPORT]: {
    title: "This Linux release no longer gets security updates",
    body:
      "The operating system check fails until you upgrade to a supported " +
      "Ubuntu or Debian release.",
    showLink: false,
  },
  SCREEN_LOCK: {
    title: "Dr Sprinto can't check the screen lock on this desktop",
    body:
      "Upload a screenshot of your screen lock setting from your devices " +
      "page in Sprinto. Your other checks work as usual.",
    showLink: true,
  },
};

const messageFor = ({ osSupport, screenLockUnreadable }) => {
  if (osSupport === LINUX_SUPPORT.SUPPORTED) {
    return screenLockUnreadable ? MESSAGES.SCREEN_LOCK : null;
  }
  return MESSAGES[osSupport] || null;
};

// What Sprinto said about this Linux system in its reply to the last report
// (saved by lib/linuxSupport). Classes are limited to those in
// public/style/globals.css, the prebuilt Tailwind file the app loads.
export default function LinuxSupportNotice({ linuxSupport, evidenceURI, onClickOpen }) {
  const message = linuxSupport ? messageFor(linuxSupport) : null;
  if (!message) return null;

  return (
    <div
      className="flex bg-yellow-200 text-sm border rounded relative p-3 mt-2"
      role="status"
      data-testid="linux-support-notice"
    >
      <div>
        <ActionIcon height="20" width="20" variant={VARIANTS.SUGGEST} />
      </div>
      <div className="ml-3">
        <div className="font-medium">{message.title}</div>
        <div className="mt-1">{message.body}</div>
        {message.showLink && evidenceURI && (
          <div className="mt-1">
            <ButtonLink
              title="Upload evidence in Sprinto"
              redirectURI={evidenceURI}
              onClickOpen={onClickOpen}
            />
          </div>
        )}
      </div>
    </div>
  );
}
