import kmd from "../../lib/kmd";
import { macScreenLock } from "../../lib/screenLock/mac";
import macFriendlyName from "../../sources/macmodels";
import applicationRunningFilter from "../../lib/applicationRunningFilter";

const MacDevice = {
  async friendlyName(root, args, context) {
    const result = await kmd("hardware", context);

    // The friendlyName implementation is inaccurate.
    // Better to stick with Model Name reported by
    // the system.
    //const hardwareModel = result.system.hardwareVersion
    //return macFriendlyName(hardwareModel)

    const system = result?.system;
    if (!system) return null;
    return system.modelName + " (" + system.hardwareVersion + ")";
  },

  async disks(root, args, context) {
    const fileVault = await kmd("file-vault", context);
    const result = await kmd("disks", context);
    const encrypted = fileVault.fileVaultEnabled === "true";
    return result.disks.map((disk, i) => {
      const res = {
        encrypted: disk.encrypted,
        label: disk.label,
        name: disk.label,
        uuid: disk.uuid,
      };

      if (i === 0) {
        res.encrypted = encrypted;
      }

      return res;
    });
  },

  async applications(root, args, context) {
    // const result = await kmd('apps', context)
    return [];
  },

  // seconds until the screen locks, -1 when it never locks or nothing could
  // be read. Never throws: an error here would fail the whole scan query.
  async screenLockDelay(root, args, context) {
    try {
      const settings = await kmd("screen-lock", context);
      return macScreenLock(settings && settings.screen).lockSeconds;
    } catch (e) {
      console.error("macDevice:screenLockDelay", e);
      return -1;
    }
  },

  async antivirus(root, args, context) {
    // Here check for XProtect antivirus
    const result = await kmd("antivirus", context);
    const XProtectVersion = parseInt(result?.xprotectVersion, 10);

    const response = await applicationRunningFilter(args.providers, context);

    if (XProtectVersion) {
      response.push({ name: "XProtect" });
    }

    return response;
  },
};

export default MacDevice;
