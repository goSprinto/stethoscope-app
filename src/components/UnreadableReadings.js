import React from "react";

const LABELS = {
  deviceId: "Device ID",
  deviceName: "Device name",
  osVersion: "Operating system version",
  diskEncryption: "Disk encryption",
  screenLock: "Screen lock",
  screenIdle: "Auto lock",
  antivirus: "Antivirus",
};

export const readingLabel = (check) => LABELS[check] || check;

// Lists the readings a scan could not read and why, e.g.
// "Disk encryption: lsblk not found". The checks themselves show as failing.
export default function UnreadableReadings({ readings = [] }) {
  if (!readings || readings.length === 0) return null;

  return (
    <div
      className="bg-yellow-100 text-sm border rounded relative p-3 mt-3"
      role="status"
      data-testid="unreadable-readings"
    >
      <div className="font-medium">Some settings could not be read</div>
      <div className="text-xs text-slate-600">
        They show as failing until they can be read. The other checks were
        scanned and reported as usual.
      </div>
      <ul className="text-xs mt-1">
        {readings.map(({ check, reason }) => (
          <li key={check}>
            {readingLabel(check)}: {reason}
          </li>
        ))}
      </ul>
    </div>
  );
}
