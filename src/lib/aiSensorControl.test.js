import { aiSensorControl } from './aiSensorControl'

const device = (overrides = {}) => {
  const aiSensor = { keep: jest.fn(), stop: jest.fn() }
  const parts = {
    aiSensor,
    readToken: jest.fn(() => 'device-token'),
    isConnected: jest.fn(() => true),
    wantedVersion: jest.fn(() => '0.1.0'),
    switchOff: jest.fn(),
    removeHeldSensors: jest.fn(),
    log: { warn: jest.fn() },
    ...overrides
  }
  return { ...parts, control: aiSensorControl(parts) }
}

describe('aiSensorControl', () => {
  it('runs the release Sprinto names on a connected device, and keeps the downloaded copy', () => {
    const { aiSensor, removeHeldSensors, control } = device()

    control.keepIfWanted()

    expect(aiSensor.keep).toHaveBeenLastCalledWith(true)
    expect(removeHeldSensors).not.toHaveBeenCalled()
  })

  // Fails when: logout leaves the sensor running, or its download on the device.
  it('stops the sensor and deletes its copy when turned off', () => {
    const wanted = { version: '0.1.0' }
    const { aiSensor, switchOff, removeHeldSensors, control } = device({
      wantedVersion: () => wanted.version,
      switchOff: jest.fn(() => { wanted.version = null })
    })
    control.keepIfWanted()

    control.turnOff()

    expect(switchOff).toHaveBeenCalledTimes(1)
    expect(aiSensor.stop).toHaveBeenCalled()
    expect(aiSensor.keep).toHaveBeenLastCalledWith(false)
    expect(removeHeldSensors).toHaveBeenCalledTimes(1)
  })

  // Fails when: a token the system cannot decrypt crashes the app at launch.
  it('treats a token that cannot be read as no token, without throwing', () => {
    const { aiSensor, log, control } = device({ readToken: () => { throw new Error('Error while decrypting the ciphertext') } })

    expect(() => control.keepIfWanted()).not.toThrow()

    expect(aiSensor.keep).toHaveBeenLastCalledWith(false)
    expect(log.warn).toHaveBeenCalledWith('aiSensor: the stored token cannot be read', { err: 'Error while decrypting the ciphertext' })
  })

  // Fails when: a device that shows "Connect" still runs the sensor on a token left in the keychain.
  it('runs nothing on a device that is not connected, even with a token', () => {
    const { aiSensor, control } = device({ isConnected: () => false })

    control.keepIfWanted()

    expect(aiSensor.keep).toHaveBeenLastCalledWith(false)
  })

  it('stops the running release before keeping another', () => {
    const wanted = { version: '0.1.0' }
    const { aiSensor, control } = device({ wantedVersion: () => wanted.version })
    control.keepIfWanted()
    aiSensor.stop.mockClear()

    wanted.version = '0.2.0'
    control.keepIfWanted()
    control.keepIfWanted()

    expect(aiSensor.stop).toHaveBeenCalledTimes(1)
    expect(aiSensor.keep).toHaveBeenLastCalledWith(true)
  })

  it('tries the removal again later when the copy is still in use', () => {
    const { log, control } = device({
      wantedVersion: () => null,
      removeHeldSensors: () => { throw new Error('EBUSY: resource busy or locked') }
    })

    expect(() => control.keepIfWanted()).not.toThrow()

    expect(log.warn).toHaveBeenCalledWith('aiSensor: the downloaded copy could not be removed yet', { err: 'EBUSY: resource busy or locked' })
  })
})
