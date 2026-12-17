// The query the app sends for each scan. Kept apart from Stethoscope.js, which
// needs Electron, so tests can run the same query against the local server.
export const VALIDATE_QUERY = `query ValidateDevice($policy: DevicePolicy!) {
      policy {
        validate(policy: $policy) {
          status
          osVersion
          diskEncryption
          screenLock
          screenIdle
          antivirus
          stethoscopeVersion
        }
      }

      device {
        deviceId
        deviceName
        serialNumber
        platform
        platformName
        distroName
        distroIdLike
        ubuntuCodename
        debianCodename
        screenLockDesktopSupported
        osVersion
        osName
        firmwareVersion
        hardwareModel
        friendlyName
        hardwareSerial
        stethoscopeVersion
        screenLockDelay
        readings (policy: $policy) {
          screenLock { ...reading }
          diskEncryption { ...reading }
          antivirus { ...reading }
          osVersion { ...reading }
        }
        security (policy: $policy) {
          diskEncryption
          screenLock
          screenIdle
          antivirus {
             activeProviders {
               name
             }
           }
        }
      }
    }

    fragment reading on Reading {
      ok
      value
      unit
      source
      managed
      error
    }`;
