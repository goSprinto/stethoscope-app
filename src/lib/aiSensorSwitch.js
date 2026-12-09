import Store from 'electron-store'
import { isSensorVersion } from './aiSensorDownload'

const VERSION_KEY = 'aiSensorVersion'
const APP_DISCOVERY_KEY = 'installedAppDiscoveryEnabled'

const settings = new Store({ name: 'settings' })

// An answer without a version switches the sensor off; a failed fetch or `aiSensor.unchanged` keeps the last answer.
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
