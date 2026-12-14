import Store from 'electron-store'
import { isSensorVersion } from './aiSensorDownload'

const VERSION_KEY = 'aiSensorVersion'
const APP_DISCOVERY_KEY = 'installedAppDiscoveryEnabled'

const settings = new Store({ name: 'settings' })

/**
 * What Sprinto wants the AI sensor to do on this device, from its answer next to the policy.
 *
 * `settings.aiSensor.version` names the release to run, for an org on the AI Security plan. `settings.installedAppDiscovery`
 * says whether the org opted in to having the apps on this device listed, which is when the sensor scans. An answer without
 * them, from an older server or for an org that left, switches them off, and so does logout. A failed request keeps the
 * last answer, so a device that is offline keeps its policies, and so does `settings.aiSensor.unchanged`, which Sprinto
 * sends when it could not check the org's plan.
 */
export const wantedAiSensorVersion = () => {
  const version = settings.get(VERSION_KEY)
  return isSensorVersion(version) ? version : null
}

export const isAppDiscoveryOn = () => settings.get(APP_DISCOVERY_KEY) === true

export const switchAiSensorOff = () => {
  settings.delete(VERSION_KEY)
  settings.delete(APP_DISCOVERY_KEY)
}

export const updateAiSensorSwitch = (remoteSettings) => {
  const aiSensor = remoteSettings && remoteSettings.aiSensor
  const version = aiSensor && aiSensor.version
  if (isSensorVersion(version)) {
    settings.set(VERSION_KEY, version)
  } else if (!(aiSensor && aiSensor.unchanged === true)) {
    settings.delete(VERSION_KEY)
  }
  settings.set(APP_DISCOVERY_KEY, Boolean(remoteSettings && remoteSettings.installedAppDiscovery === true))
}
