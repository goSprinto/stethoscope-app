/**
 * Decides whether the AI sensor runs on this device, and switches it off.
 *
 * It runs only on a connected device whose token can be read, in the release Sprinto names. Whenever it is not wanted,
 * the downloaded copy is deleted too. The parts are passed in, so the rules have tests apart from start.js.
 */
export function aiSensorControl (options) {
  const { aiSensor, readToken, isConnected, wantedVersion, switchOff, removeHeldSensors, log } = options
  let keptVersion = null

  // A token the system can no longer decrypt is no token: it must not stop the app from starting.
  const hasToken = () => {
    try {
      const token = readToken()
      return token !== null && token !== undefined
    } catch (error) {
      log.warn('aiSensor: the stored token cannot be read', { err: error.message })
      return false
    }
  }

  const keepIfWanted = () => {
    const version = isConnected() && hasToken() ? wantedVersion() : null
    if (version !== keptVersion) {
      // Another release replaces the running one.
      aiSensor.stop()
      keptVersion = version
    }
    aiSensor.keep(Boolean(version))
    if (!version) {
      try {
        removeHeldSensors()
      } catch (error) {
        log.warn('aiSensor: the downloaded copy could not be removed yet', { err: error.message })
      }
    }
  }

  return {
    keepIfWanted,
    // On logout, or when Sprinto refuses the device, nothing of the org's last answer stays in force.
    turnOff () {
      switchOff()
      keepIfWanted()
    }
  }
}
