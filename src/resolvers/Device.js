import pkg from '../../package.json'
import NetworkInterface from '../lib/NetworkInterface'
import Security from './Security'
import os from 'os'
import kmd from '../lib/kmd'
import { markUnreadable, readErrorsOf, reasonFrom } from '../lib/readings'
import { ON, OFF, UNKNOWN, UNSUPPORTED, NUDGE, PASS, FAIL, READ_FAILURE_REASON, PLACEHOLDER_SERIAL } from '../constants'
import { PlatformDevice } from './platform/'
import { linuxScreenLockReport } from './platform/LinuxDevice'
import readings from './Readings'

const securityToDeviceStatus = status => {
  if (typeof status === 'boolean') {
    return status ? ON : OFF
  }

  if (status === NUDGE) {
    return OFF
  }

  return UNKNOWN
}

const securityToPassFailStatus = status => {
  if (typeof status === 'boolean') {
    return status ? PASS : FAIL
  }

  return UNKNOWN
}

// a reader that failed returns no `system` block at all
const systemOf = result => (result && result.system) || {}

const Device = {
  async deviceId (root, args, context) {
    const result = await kmd('hardware', context)
    const system = systemOf(result)
    const { platform = process.platform } = context
    // Both machineGuid and uuid can be duplicate in windows machines
    // so we use both.
    if (platform === 'win32') {
      // A failed PowerShell read used to fail the whole scan. Joining what is
      // left would give this PC a second ID on the server, so report no ID.
      // The registry read could already fail without failing the scan.
      const failed = readErrorsOf(result).filter(({ command }) => command !== 'reg')
      if (failed.length) {
        markUnreadable(context, 'deviceId', reasonFrom({ readErrors: failed }))
        return null
      }
      return [system.machineGuid, system.uuid, system.serialNumber].join('|')
    }

    if (!system.uuid) {
      markUnreadable(context, 'deviceId', reasonFrom(result))
      return null
    }
    return system.uuid
  },

  async serialNumber (root, args, context) {
    const result = await kmd('hardware', context)
    return systemOf(result).serialNumber
  },

  async deviceName (root, args, context) {
    const result = await kmd('hostname', context)
    // `hostname` is not installed by default on Arch; Node reads the same name
    return systemOf(result).hostname || os.hostname() || null
  },

  platform (root, args, context = {}) {
    const { platform = process.platform } = context
    return platform
  },

  async platformName (root, args, context) {
    const result = await kmd('os', context)
    return systemOf(result).platform
  },

  async osVersion (root, args, context) {
    const result = await kmd('os', context)
    const system = systemOf(result)
    const distroId = system.distroId || 'unknown';
    let version = system.version || system.lsb_version;
    if(distroId === 'debian'){
      version = system.debian_version;
    }

    if (!version) {
      markUnreadable(context, 'osVersion', reasonFrom(result))
      return null
    }

    // Fedora reports "39": without the default the version read "39.undefined.0"
    const [major, minor = 0, patch = 0] = String(version).split('.')
    return `${major}.${minor}.${patch}`
  },

  osqueryVersion (root, args, context) {
    return UNSUPPORTED
  },

  async osBuild (root, args, context) {
    const result = await kmd('os', context)
    return systemOf(result).build
  },

  async osName (root, args, context) {
    const result = await kmd('os', context)
    return systemOf(result).platform
  },

  async distroName (root, args, context) {
    const result = await kmd('os', context)
    const system = systemOf(result)
    if ('distroId' in system) {
      return system.distroId
    } else {
      return Device.platform(root, args.context)
    }
  },

  async distroIdLike (root, args, context) {
    const result = await kmd('os', context)
    return systemOf(result).distroIdLike || null
  },

  async ubuntuCodename (root, args, context) {
    const result = await kmd('os', context)
    return systemOf(result).ubuntuCodename || null
  },

  async debianCodename (root, args, context) {
    const result = await kmd('os', context)
    const system = systemOf(result)
    if (system.debianCodename) return system.debianCodename
    // VERSION_CODENAME is a Debian codename only on Debian itself; Kali's
    // "kali-rolling" or Mint's "virginia" would match no Debian release
    return system.distroId === 'debian' ? system.versionCodename || null : null
  },

  // false when the session's desktop has no screen-lock reader (i3, Sway,
  // LXQt...). Sprinto asks for evidence only then: a -1 screenLockDelay can
  // also mean the lock is off, which the employee has to fix instead
  async screenLockDesktopSupported (root, args, context) {
    if (process.platform !== 'linux') return null
    try {
      return Boolean((await linuxScreenLockReport(context)).kind)
    } catch (e) {
      return null
    }
  },

  async firmwareVersion (root, args, context) {
    const result = await kmd('hardware', context)
    return systemOf(result).firmwareVersion
  },

  friendlyName (root, args, context) {
    if ('friendlyName' in PlatformDevice) {
      return PlatformDevice.friendlyName(root, args, context)
    }

    return UNSUPPORTED
  },

  async hardwareModel (root, args, context) {
    const result = await kmd('hardware', context)
    return systemOf(result).hardwareVersion
  },

  async hardwareSerial (root, args, context) {
    const system = systemOf(await kmd('hardware', context))
    const { platform = process.platform } = context
    if (platform !== 'win32') return system.serialNumber
    // serialNumber is the Windows product ID, which PCs can share. It stays
    // part of deviceId: changing that would make every PC a new device.
    const serial = String(system.hardwareSerial || '').trim()
    return serial && !PLACEHOLDER_SERIAL.test(serial) ? serial : null
  },

  // await kmd('chrome-extensions', context)
  extensions (root, args, context) {
    // const { browser = 'all' } = args
    // let chrome = []
    // let firefox = []
    // let safari = []

    return []
  },

  applications (root, args, context) {
    if ('applications' in PlatformDevice) {
      return PlatformDevice.applications(root, args, context)
    }

    return UNSUPPORTED
  },

  policyResult (root, args, context) {
    return UNKNOWN
  },

  // TODO implement??
  // can/should these be filtered down?
  ipAddresses (root, args, context) {
    return []
  },

  async macAddresses (root, args, context) {
    const result = await kmd('mac-addresses', context)
    return result.macAddresses.filter(mac => mac.addr)
      .map((mac) => ({
        interface: mac.device,
        lastChange: null,
        mac: mac.addr,
        physicalAdapter: true,
        type: 6
      }))
      .filter(({ mac }) => !NetworkInterface.isLocal(mac))
      .filter(({ mac }) => !NetworkInterface.isMulticast(mac))
      .filter(({ mac }) => !NetworkInterface.isPlaceholder(mac))
  },

  stethoscopeVersion (root, args, context) {
    return pkg.version
  },

  async screenLockDelay (root, args, context) {
    if (!('screenLockDelay' in PlatformDevice)) return -1

    try {
      const delay = await PlatformDevice.screenLockDelay(root, args, context)
      // NaN (e.g. gsettings missing) is not a valid GraphQL Int and failed the
      // whole query; -1 is what every platform reports when nothing is read
      if (typeof delay === 'number' && !Number.isInteger(delay)) return -1
      return delay
    } catch (e) {
      console.error('device.screenLockDelay', e)
      markUnreadable(context, 'screenLock', READ_FAILURE_REASON.NOT_CHECKED)
      return -1
    }
  },

  readings (root, args, context) {
    return readings(root, args, context)
  },

  security (root, args, context) {
    // A check that throws here used to fail the whole scan, so nothing was
    // reported. Report it as off/fail, as when nothing is read, and say why.
    const guarded = (check, fallback, fn) => async () => {
      try {
        return await fn()
      } catch (e) {
        console.error(`device.security.${check}`, e)
        markUnreadable(context, check, READ_FAILURE_REASON.NOT_CHECKED)
        return fallback
      }
    }

    return {
      antivirus: guarded('antivirus', { status: OFF, activeProviders: [] }, async () => {
        const { status, activeProviders } = await Security.antivirus(root, args.policy, context)
        return {
          status: securityToDeviceStatus(status),
          activeProviders
        }
      }),

      async firewall () {
        const status = await Security.firewall(root, args, context)
        return securityToDeviceStatus(status)
      },

      async automaticUpdates () {
        const status = await Security.automaticUpdates(root, args, context)
        return securityToDeviceStatus(status)
      },

      async automaticSecurityUpdates () {
        const status = await Security.automaticSecurityUpdates(root, args, context)
        return securityToDeviceStatus(status)
      },

      async automaticOsUpdates () {
        const status = await Security.automaticOsUpdates(root, args, context)
        return securityToDeviceStatus(status)
      },

      async automaticConfigDataInstall () {
        const status = await Security.automaticConfigDataInstall(root, args, context)
        return securityToDeviceStatus(status)
      },

      async automaticDownloadUpdates () {
        const status = await Security.automaticDownloadUpdates(root, args, context)
        return securityToDeviceStatus(status)
      },

      async automaticAppUpdates () {
        const status = await Security.automaticAppUpdates(root, args, context)
        return securityToDeviceStatus(status)
      },

      async automaticCheckEnabled () {
        const status = await Security.automaticCheckEnabled(root, args, context)
        return securityToDeviceStatus(status)
      },

      diskEncryption: guarded('diskEncryption', OFF, async () => {
        const status = await Security.diskEncryption(root, args, context)
        return securityToDeviceStatus(status)
      }),

      screenLock: guarded('screenLock', OFF, async () => {
        const status = await Security.screenLock(root, args, context)
        return securityToDeviceStatus(status)
      }),

      screenIdle: guarded('screenIdle', FAIL, async () => {
        const status = await Security.screenIdle(root, args, context)
        return securityToPassFailStatus(status)
      }),

      async remoteLogin () {
        const status = await Security.remoteLogin(root, args, context)
        return securityToDeviceStatus(status)
      },

      async publicFirewall () {
        const status = await Security.publicFirewall(root, args, context)
        return securityToDeviceStatus(status)
      },

      async privateFirewall () {
        const status = await Security.privateFirewall(root, args, context)
        return securityToDeviceStatus(status)
      },

      async domainFirewall () {
        const status = await Security.domainFirewall(root, args, context)
        return securityToDeviceStatus(status)
      }
    }
  },

  disks (root, args, context) {
    if ('disks' in PlatformDevice) {
      return PlatformDevice.disks(root, args, context)
    }

    return UNSUPPORTED
  }
}

export default Device
