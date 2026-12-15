/**
 * @jest-environment node
 */
// The report's readings block from a full scan through the real
// src/sources/win32/*.sh readers. Only the commands are faked; the shared
// PowerShell batch is off, as when each script runs on its own.
import fs from 'fs'
import path from 'path'
import { exitCode, fakeShell, fixture, pretendPlatform, scanAsApp } from './testUtils/fakeShell'
import { createLocalApiClient, startLocalApi, stopLocalApi } from './testUtils/localApiServer'

const mockShell = { run: () => '' }
jest.mock('kmd-script/src/commands/exec', () => (defaultShellStr) => async (shellStr) => mockShell.run(shellStr || defaultShellStr))
jest.mock('./constants', () => ({ ...jest.requireActual('./constants'), PORT: 38985 }))
jest.mock('./lib/win32Batch', () => ({ WIN32_BATCHED_SCRIPTS: [], runBatched: async () => null }))

const restorePlatform = pretendPlatform('win32')
const { request } = createLocalApiClient(38985)
const lockFixture = (name) =>
  fs.readFileSync(path.join(__dirname, '__tests__', 'fixtures', 'screen-lock', 'win32', name), 'utf8')
const consoleLockOn = lockFixture('powercfg-consolelock-on.txt')
const sleepNever = consoleLockOn.replace(/0x00000001/g, '0x00000000')

// a desktop PC under Intune: the machine inactivity limit is 15 minutes, the
// user has no screen saver and the PC never sleeps
const INTUNE_PC = {
  'select Caption,Version': fixture('win32/os.txt'),
  Win32_ComputerSystemProduct: fixture('win32/csp.txt'),
  'select SerialNumber': fixture('win32/os-serial.txt'),
  CRYPTOGRAPHY: fixture('win32/reg-cryptography.txt'),
  hostname: 'DESKTOP-7Q2LK9M\r\n',
  'bitlocker-status.exe': fixture('win32/bitlocker-on.txt'),
  win32_desktop: fixture('win32/win32-desktop.txt'),
  'reg query': exitCode(1),
  InactivityTimeoutSecs: lockFixture('reg-inactivity-900.txt'),
  CONSOLELOCK: consoleLockOn,
  STANDBYIDLE: sleepNever,
  VIDEOIDLE: sleepNever,
  'powercfg /a': lockFixture('powercfg-a-s3.txt'),
  SecurityCenter2: exitCode(1)
}

describe('the readings a Windows scan reports', () => {
  let server

  beforeAll(async () => {
    global.log = { info () {}, warn () {}, error () {}, debug () {} }
    ;({ server } = await startLocalApi())
  })

  afterAll(() => {
    stopLocalApi(server)
    restorePlatform()
  })

  it('names the policy inactivity limit as what locks the session', async () => {
    mockShell.run = fakeShell(INTUNE_PC)

    const scan = await scanAsApp(request)

    expect(scan.errors).toBeUndefined()
    expect(scan.data.device.screenLockDelay).toBe(900)
    expect(scan.data.device.readings.screenLock).toEqual({
      ok: true, value: 900, unit: 'seconds', source: 'inactivity_limit', managed: true, error: null
    })
    expect(scan.data.device.readings.diskEncryption).toMatchObject({ ok: true, value: true, source: 'bitlocker' })
    // the Security Center query failed, so no antivirus is not a reading
    expect(scan.data.device.readings.antivirus).toMatchObject({ ok: false, error: 'command_failed' })
  })

  // no inactivity limit: the screen saver or sleep decides
  const userScreenSaver = fixture('win32/win32-desktop.txt')
    .replace('SettingID', 'ScreenSaverExecutable : C:\\Windows\\system32\\scrnsave.scr\r\nSettingID')
  const sleepAfter600 = lockFixture('powercfg-videoidle-600-300.txt')
  const sleepPolicy = lockFixture('reg-power-policy.txt')

  it.each([
    ['the screen saver the user picked', { win32_desktop: userScreenSaver }, 600, 'screen_saver', false],
    ['a Group Policy screen saver', { 'Windows\\Control Panel': lockFixture('reg-desktop-policy-600.txt') }, 600, 'screen_saver', true],
    // policy asks for sign-in on wake and sets the battery timer, but a desktop sleeps by the user's own timer
    ['the sleep timer the user picked', { STANDBYIDLE: sleepAfter600, PowerSettings: sleepPolicy.replace(/.*0x4b0\r?\n/, '') }, 600, 'sleep', false],
    ['a Group Policy sleep timer', { STANDBYIDLE: sleepAfter600, PowerSettings: sleepPolicy }, 1200, 'sleep', true]
  ])('says whether IT or the user set the lock: %s', async (_, settings, value, source, managed) => {
    mockShell.run = fakeShell({ ...INTUNE_PC, InactivityTimeoutSecs: exitCode(1), ...settings })

    const { device } = (await scanAsApp(request)).data

    expect(device.readings.screenLock).toEqual({ ok: true, value, unit: 'seconds', source, managed, error: null })
  })

  it.each([
    ['the serial on the PC', '7XK2M44', '7XK2M44'],
    ['no serial when the maker left it blank', '', null],
    ['no serial when the maker left a placeholder', 'To Be Filled By O.E.M.', null],
    ['no serial when the maker left another placeholder', 'SystemSerialNumber', null]
  ])('sends %s, and the same device ID', async (_, onPc, sent) => {
    const csp = fixture('win32/csp.txt').replace('7XK2M44', onPc)
    mockShell.run = fakeShell({ ...INTUNE_PC, Win32_ComputerSystemProduct: csp })

    const { device } = (await scanAsApp(request)).data

    expect(device.hardwareSerial).toBe(sent)
    expect(device.hardwareModel).toBe('Latitude 7440')
    expect(device.deviceId).toBe('5d6c7b8a-1f2e-4d3c-9b8a-7f6e5d4c3b2a|4C4C4544-0042-3510-8052-B4C04F4E4D32|00330-80000-00000-AA123')
  })
})
