import { UNKNOWN } from '../../constants'
import semver from 'semver'
import kmd from '../../lib/kmd'
import sanitizeDebianVersionString from '../../lib/sanitizeDebianVersionString'
import LinuxDevice from './LinuxDevice'
import { appNameMatches } from '../../lib/appPolicy'
import { lockSecondsWithin } from '../../lib/screenLock/common'

export default {
  async firewall (root, args, context) {
    const result = await kmd('firewall', context)
    return result.firewallEnabled === '1'
  },

  async diskEncryption (root, args, context) {
    const result = await kmd('encryption', context)
    return result?.disks?.encryption === 'true'
  },

  async remoteLogin (root, args, context) {
    const result = await kmd('remote-login', context)
    return result.remoteLogin !== 'false'
  },

  async automaticUpdates (root, args, context) {
    const device = await kmd('os', context)

    if (String(device?.system?.platform || '').toLowerCase().trim() === 'ubuntu') {
      const settings = await kmd('ubuntu/critical-updates', context)
      if (settings?.updates) {
        return settings.updates.criticalUpdateInstall === '1'
      }
    }

    return UNKNOWN
  },

  async screenLock (root, args, context) {
    const lockSeconds = await LinuxDevice.screenLockDelay(root, args, context)
    return lockSeconds > 0
  },

  async screenIdle (root, args, context) {
    const lockSeconds = await LinuxDevice.screenLockDelay(root, args, context)
    return lockSecondsWithin(lockSeconds, args.screenIdle)
  },

  async applications (root, appsToValidate, context) {

    const foundApps = (await kmd('apps', context))?.apps || []

    return appsToValidate.map(({
      exactMatch = false,
      name,
      version: versionRequirement
    }) => {
      let userApp = false

      if (!exactMatch) {
        userApp = foundApps.find((app) => appNameMatches(name, app.name))
      } else {
        userApp = foundApps.find((app) => app.name === name)
      }

      // app isn't installed
      if (!userApp) return { name, reason: 'NOT_INSTALLED' }

      // try to massage Debian package versions into something semver-compatible
      // NOTE: this is a "best effort" attempt--do not be surprised if comparing the
      // Debian 'upstream-version' portion of the package version to a semver requirement
      // string does something other than what you expect
      const sanitizedAppVersion = sanitizeDebianVersionString(userApp.version)

      // app is out of date
      if (versionRequirement && !semver.satisfies(sanitizedAppVersion, versionRequirement)) {
        return { name, version: userApp.version, reason: 'OUT_OF_DATE' }
      }

      return { name, version: userApp.version }
    })
  },

  async antivirus (root, args, context) {
    return await LinuxDevice.antivirus(root, args, context)
  }
}
