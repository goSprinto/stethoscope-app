import { isAppDiscoveryOn, switchAiSensorOff, updateAiSensorSwitch, wantedAiSensorVersion } from './aiSensorSwitch'

jest.mock('electron-store', () => {
  const values = {}
  return jest.fn().mockImplementation(() => ({
    get: (key) => values[key],
    set: (key, value) => { values[key] = value },
    delete: (key) => { delete values[key] }
  }))
})

describe('aiSensorSwitch', () => {
  beforeEach(() => switchAiSensorOff())

  it('is off until Sprinto says otherwise', () => {
    expect(wantedAiSensorVersion()).toBe(null)
    expect(isAppDiscoveryOn()).toBe(false)
  })

  it('wants the release Sprinto names for an org on the AI Security plan', () => {
    updateAiSensorSwitch({ installedAppDiscovery: false, aiSensor: { version: '0.1.0' } })

    expect(wantedAiSensorVersion()).toBe('0.1.0')
    expect(isAppDiscoveryOn()).toBe(false)
  })

  // Fails when: one failed plan lookup on Sprinto's side stops the sensor until the next scan, hours later.
  it('keeps the release it has when Sprinto could not check the plan', () => {
    updateAiSensorSwitch({ aiSensor: { version: '0.1.0' } })

    updateAiSensorSwitch({ installedAppDiscovery: true, aiSensor: { unchanged: true } })

    expect(wantedAiSensorVersion()).toBe('0.1.0')
  })

  it('lists apps only for an org that opted in', () => {
    updateAiSensorSwitch({ installedAppDiscovery: true, aiSensor: { version: '0.1.0' } })

    expect(isAppDiscoveryOn()).toBe(true)
  })

  // Fails when: a device keeps or fetches a program after its org left the plan, or on an answer that names none.
  it.each([
    ['no settings from an older server', undefined],
    ['settings without the sensor', { installedAppDiscovery: true }],
    ['a sensor with no version', { aiSensor: {} }],
    ['a version that is not one', { aiSensor: { version: '../0.1.0' } }],
    ['a bare true', { aiSensor: true }]
  ])('switches the sensor off on %s', (_name, remoteSettings) => {
    updateAiSensorSwitch({ aiSensor: { version: '0.1.0' } })

    updateAiSensorSwitch(remoteSettings)

    expect(wantedAiSensorVersion()).toBe(null)
  })

  // Fails when: apps are listed for an org that turned the opt-in off, or on an answer that is not an explicit yes.
  it.each([
    ['no settings from an older server', undefined],
    ['an opt-in that is off', { installedAppDiscovery: false }],
    ['an opt-in that is not true', { installedAppDiscovery: 'true' }]
  ])('stops listing apps on %s', (_name, remoteSettings) => {
    updateAiSensorSwitch({ installedAppDiscovery: true, aiSensor: { version: '0.1.0' } })

    updateAiSensorSwitch(remoteSettings)

    expect(isAppDiscoveryOn()).toBe(false)
  })

  it('switches everything off when asked to, as on logout', () => {
    updateAiSensorSwitch({ installedAppDiscovery: true, aiSensor: { version: '0.1.0' } })

    switchAiSensorOff()

    expect(wantedAiSensorVersion()).toBe(null)
    expect(isAppDiscoveryOn()).toBe(false)
  })
})
