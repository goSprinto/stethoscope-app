import semver from '../lib/patchedSemver'
import pkg from '../../package.json'
import {
  NUDGE,
  UNSUPPORTED,
  UNKNOWN,
  ALWAYS,
  NEVER,
  SUGGESTED,
  IF_SUPPORTED,
  INVALID_INSTALL_STATE,
  INVALID_VERSION,
  VALID,
  SUGGESTED_INSTALL,
  SUGGESTED_UPGRADE,
  READING_SOURCE
} from '../constants'
import kmd from '../lib/kmd'
import { markUnreadable, missingCommandsReason, noteFailedReads, reasonFrom } from '../lib/readings'
import { PlatformSecurity } from './platform/'
import { linuxScreenLockReport } from './platform/LinuxDevice'
import config from '../config'
import applicationPlatformFilter from '../lib/applicationPlatformFilter'

// the scripts each check reads from, so a fail can say which command failed
const SOURCES = {
  diskEncryption: { darwin: ['file-vault'], linux: ['encryption'], win32: ['bitlocker'] },
  antivirus: { darwin: ['antivirus', 'process-list'], linux: ['process-list'], win32: ['antivirus'] }
}
export const sourcesFor = (check) => SOURCES[check][process.platform] || []

// the screen lock readers give -1 both for "never locks" and for "could not
// read", so a failing lock is only marked unreadable for a cause they can't
// read past: no supported desktop on Linux, or a lock command not installed
const LOCK_SCRIPTS = { darwin: ['screen-lock'], win32: ['screensaver', 'screen-lock'] }
async function noteUnreadableLock (context, check) {
  const reason = await unreadableLockReason(context)
  if (reason) markUnreadable(context, check, reason)
}

// why the screen lock couldn't be read, or null (see noteUnreadableLock)
export async function unreadableLockReason (context) {
  if (process.platform !== 'linux') {
    return missingCommandsReason(context, LOCK_SCRIPTS[process.platform] || [])
  }
  const { desktop, kind } = await linuxScreenLockReport(context)
  if (!kind) {
    return desktop ? `${desktop} is not a supported desktop` : 'no desktop session found'
  }
  return missingCommandsReason(context, ['session-desktop', `screen-lock/${kind}`])
}

// the OS version the policy compares, the platform name its brackets use,
// and where the version was read. platform is null when a Linux distro ID
// could not be read.
export async function readOsVersion (context) {
  const result = await kmd('os', context)
  const system = (result && result.system) || {}
  let { platform, version } = system
  let source = READING_SOURCE.SW_VERS
  // aws workspaces are on a different version than Windows 10
  if (platform === 'awsWorkspace') {
    platform = 'awsWorkspace'
  } else {
    platform = process.platform
  }
  if (process.platform === 'win32') source = READING_SOURCE.WIN32_OPERATING_SYSTEM

  // For linux, use the distro id to get the correct version
  // to compare against
  if (platform === 'linux') {
    source = READING_SOURCE.OS_RELEASE
    platform = system.distroId || null
    if (platform === 'manjaro') {
      version = system.lsb_version
      source = READING_SOURCE.LSB_RELEASE
    }
    if (platform === 'debian') {
      version = system.debian_version
      source = READING_SOURCE.DEBIAN_VERSION
    }
  }
  return { result, platform, version, source }
}

export default {
  async automaticAppUpdates (root, args, context) {
    if ('automaticAppUpdates' in PlatformSecurity) {
      return PlatformSecurity.automaticAppUpdates(root, args, context)
    }

    return UNSUPPORTED
  },

  async automaticDownloadUpdates (root, args, context) {
    if ('automaticDownloadUpdates' in PlatformSecurity) {
      return PlatformSecurity.automaticDownloadUpdates(root, args, context)
    }

    return UNSUPPORTED
  },

  async automaticConfigDataInstall (root, args, context) {
    if ('automaticConfigDataInstall' in PlatformSecurity) {
      return PlatformSecurity.automaticConfigDataInstall(root, args, context)
    }

    return UNSUPPORTED
  },

  async automaticCheckEnabled (root, args, context) {
    if ('automaticCheckEnabled' in PlatformSecurity) {
      return PlatformSecurity.automaticCheckEnabled(root, args, context)
    }

    return UNSUPPORTED
  },

  async automaticSecurityUpdates (root, args, context) {
    if ('automaticSecurityUpdates' in PlatformSecurity) {
      return PlatformSecurity.automaticSecurityUpdates(root, args, context)
    }

    return UNSUPPORTED
  },

  async automaticOsUpdates (root, args, context) {
    if ('automaticOsUpdates' in PlatformSecurity) {
      return PlatformSecurity.automaticOsUpdates(root, args, context)
    }

    return UNSUPPORTED
  },

  async automaticUpdates (root, args, context) {
    if ('automaticUpdates' in PlatformSecurity) {
      return PlatformSecurity.automaticUpdates(root, args, context)
    }

    return UNSUPPORTED
  },

  async remoteLogin (root, args, context) {
    if ('remoteLogin' in PlatformSecurity) {
      return PlatformSecurity.remoteLogin(root, args, context)
    }

    return UNSUPPORTED
  },

  async diskEncryption (root, args, context) {
    if ('diskEncryption' in PlatformSecurity) {
      const passing = await PlatformSecurity.diskEncryption(root, args, context)
      if (passing !== true) await noteFailedReads(context, 'diskEncryption', sourcesFor('diskEncryption'))
      return passing
    }

    return UNSUPPORTED
  },

  async stethoscopeVersion (root, args, context) {
    return semver.satisfies(pkg.version, args.stethoscopeVersion, { includePrerelease: config.allowPrerelease })
  },

  async screenLock (root, args, context) {
    if ('screenLock' in PlatformSecurity) {
      const passing = await PlatformSecurity.screenLock(root, args, context)
      if (passing !== true) await noteUnreadableLock(context, 'screenLock')
      return passing
    }

    return UNSUPPORTED
  },

  async screenIdle (root, args, context) {
    if ('screenIdle' in PlatformSecurity) {
      const passing = await PlatformSecurity.screenIdle(root, args, context)
      if (passing !== true) await noteUnreadableLock(context, 'screenIdle')
      return passing
    }

    return UNSUPPORTED
  },

  async osVersion (root, args, context) {
    const { result, platform, version } = await readOsVersion(context)

    // no distro ID means /etc/os-release could not be read; without this the
    // 'unknown' platform below returns UNKNOWN, which the policy rolls up as
    // a pass. Distros we read but don't score still return UNKNOWN.
    if (!platform) {
      markUnreadable(context, 'osVersion', reasonFrom(result))
      return false
    }

    const platformBracket = args.osVersion.platforms.find(
        (p) => p.name === platform
      );
   
    if (!platformBracket) return UNKNOWN;

    // String(undefined) used to be coerced to a version; no version is a fail
    if (!version) {
      markUnreadable(context, 'osVersion', reasonFrom(result))
      return false
    }

    const { ok, nudge } = Object(platformBracket);
    // Ubuntu versions look like 18.04.5. Convert it to
    // 18.4.5 so that semver likes it.
    const semverVersion = String(version)
      .split(".")
      .map((i) => parseInt(i))
      .join(".");

    if (semver.satisfies(semver.coerce(semverVersion), ok)) {
      return true;
    } else if (semver.satisfies(semver.coerce(semverVersion), nudge)) {
      return NUDGE;
    } else {
      return false;
    }
  },

  async publicFirewall (root, args, context) {
    if ('publicFirewall' in PlatformSecurity) {
      return PlatformSecurity.publicFirewall(root, args, context)
    }

    return UNSUPPORTED
  },

  async privateFirewall (root, args, context) {
    if ('privateFirewall' in PlatformSecurity) {
      return PlatformSecurity.privateFirewall(root, args, context)
    }

    return UNSUPPORTED
  },

  async domainFirewall (root, args, context) {
    if ('domainFirewall' in PlatformSecurity) {
      return PlatformSecurity.domainFirewall(root, args, context)
    }

    return UNSUPPORTED
  },

  async firewall (root, args, context) {
    if ('firewall' in PlatformSecurity) {
      return PlatformSecurity.firewall(root, args, context)
    }

    return UNSUPPORTED
  },

  async applications (root, args, context, osPlatform, osVersion) {
    if ('applications' in PlatformSecurity) {
      const platformApps = await applicationPlatformFilter(args.applications, context, osPlatform, osVersion)

      const results = await PlatformSecurity.applications(root, platformApps, context)

      return results.map((data, idx) => {
        const config = args.applications[idx]
        const installed = Boolean(data.version)
        const versionSatisfied = config.version ? semver.satisfies(semver.coerce(data.version), config.version) : true

        let validInstall
        switch (config.assertion) {
          case ALWAYS:
            validInstall = installed
            break
          case NEVER:
            validInstall = !installed
            break
          case SUGGESTED:
          case IF_SUPPORTED:
          default:
            validInstall = true
            break
        }

        let validVersion
        switch (config.assertion) {
          case ALWAYS:
            validVersion = versionSatisfied
            break
          case NEVER:
            validVersion = !installed
            break
          case IF_SUPPORTED:
            validVersion = installed ? versionSatisfied : true
            break
          case SUGGESTED:
          default:
            validVersion = true
            break
        }

        let state
        if (config.assertion === SUGGESTED) {
          state = !installed ? SUGGESTED_INSTALL : !versionSatisfied ? SUGGESTED_UPGRADE : VALID
        } else {
          state = !validInstall ? INVALID_INSTALL_STATE : !validVersion ? INVALID_VERSION : VALID
        }

        return {
          name: data.name,
          version: installed ? data.version : undefined,
          installed,
          passing: state === VALID,
          reason: data.reason,
          state
        }
      })
    }

    return UNSUPPORTED
  },

  async openWifiConnections (root, args, context) {
    if ('openWifiConnections' in PlatformSecurity) {
      return PlatformSecurity.openWifiConnections(root, args, context)
    }
    return UNSUPPORTED
  },

  async antivirus (root, policy, context) {
    if ('antivirus' in PlatformSecurity) {
      const activeProviders = (await PlatformSecurity.antivirus(root, policy.antivirus, context)) || []
      if (activeProviders.length === 0) await noteFailedReads(context, 'antivirus', sourcesFor('antivirus'))
      return {
        status: activeProviders.length > 0,
        activeProviders
      }
    }
    return UNSUPPORTED
  }
}
