import React from "react";
import ActionIcon, { VARIANTS } from "../ActionIcon";

const LABELS = {
  deviceId: "Device ID",
  deviceName: "Device name",
  osVersion: "Operating system version",
  diskEncryption: "Disk encryption",
  screenLock: "Screen lock",
  screenIdle: "Auto lock",
  antivirus: "Antivirus",
  // the whole policy check threw
  validate: "Security checks",
};

export const readingLabel = (check) => LABELS[check] || check;

// Lists the settings a scan could not check, in words an employee can act
// on. The technical reason (e.g. "lsblk not found") is only for support.
// Classes are limited to those in public/style/globals.css, the prebuilt
// Tailwind file the app loads: a class missing from it has no effect.
export default function UnreadableReadings({ readings = [] }) {
  if (!readings || readings.length === 0) return null;

  return (
    <div
      className="flex bg-yellow-200 text-sm border rounded relative p-3 mt-2"
      role="status"
      data-testid="unreadable-readings"
    >
      <div>
        <ActionIcon height="20" width="20" variant={VARIANTS.SUGGEST} />
      </div>
      <div className="ml-3">
        <div className="font-medium">
          Dr Sprinto couldn't check some settings
        </div>
        <div data-testid="unreadable-settings">
          {readings.map(({ check }) => readingLabel(check)).join(", ")}
        </div>
        <div className="mt-1">
          These show as failing until they can be checked. Restart Dr Sprinto
          and scan again. If this keeps happening, contact your IT team.
        </div>
        <div className="text-xs text-slate-600 mt-1" data-testid="unreadable-details">
          Details for support:{" "}
          {readings
            .map(({ check, reason }) => `${readingLabel(check)}: ${reason}`)
            .join("; ")}
        </div>
      </div>
    </div>
  );
}
