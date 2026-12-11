/**
 * @jest-environment node
 */
// A full scan through the local server, GraphQL schema, resolvers and the real
// src/sources/win32/*.sh readers. Only the commands are faked; the shared
// PowerShell batch is off, as when it fails and each script runs on its own.
import { exitCode, fakeShell, fixture, POLICY, pretendPlatform, scanAsApp } from './testUtils/fakeShell'
import { createLocalApiClient, startLocalApi, stopLocalApi } from './testUtils/localApiServer'

const mockShell = { run: () => '' }
jest.mock('kmd-script/src/commands/exec', () => (defaultShellStr) => async (shellStr) => mockShell.run(shellStr || defaultShellStr))
jest.mock('./constants', () => ({ ...jest.requireActual('./constants'), PORT: 38982 }))
jest.mock('./lib/win32Batch', () => ({ WIN32_BATCHED_SCRIPTS: [], runBatched: async () => null }))

const restorePlatform = pretendPlatform('win32')
const { request } = createLocalApiClient(38982)

// a Windows 11 PC whose Security Center namespace is missing: the
// AntiVirusProduct query fails, everything else answers
const NO_SECURITY_CENTER = {
  'select Caption,Version': fixture('win32/os.txt'),
  Win32_ComputerSystemProduct: fixture('win32/csp.txt'),
  'select SerialNumber': fixture('win32/os-serial.txt'),
  CRYPTOGRAPHY: fixture('win32/reg-cryptography.txt'),
  hostname: 'DESKTOP-7Q2LK9M\r\n',
  'bitlocker-status.exe': fixture('win32/bitlocker-on.txt'),
  win32_desktop: fixture('win32/win32-desktop.txt'),
  // reg.exe exits 1 when a key does not exist: no lock policy is set
  'reg query': exitCode(1),
  powercfg: '',
  SecurityCenter2: exitCode(1)
}

const DEVICE_ID = '5d6c7b8a-1f2e-4d3c-9b8a-7f6e5d4c3b2a|4C4C4544-0042-3510-8052-B4C04F4E4D32|00330-80000-00000-AA123'

describe('a Windows scan with a missing command', () => {
  let server

  beforeAll(async () => {
    global.log = { info () {}, warn () {}, error () {}, debug () {} }
    ;({ server } = await startLocalApi())
  })

  afterAll(() => {
    stopLocalApi(server)
    restorePlatform()
  })

  it('reports the other checks when Security Center is missing', async () => {
    mockShell.run = fakeShell(NO_SECURITY_CENTER)

    const scan = await scanAsApp(request)

    expect(scan.status).toBe(200)
    expect(scan.errors).toBeUndefined()
    const { validate } = scan.data.policy
    expect(validate).toMatchObject({ osVersion: 'PASS', diskEncryption: 'PASS' })
    // the screen lock checks are read and scored by their own resolvers
    expect(['PASS', 'FAIL']).toContain(validate.screenLock)
    expect(['PASS', 'FAIL']).toContain(validate.screenIdle)
    // no antivirus read is a nudge (antivirus never fails a device), not a pass
    expect(validate.antivirus).toBe('NUDGE')
    expect(scan.data.device.security.antivirus).toEqual({ activeProviders: [] })
    expect(scan.data.device.deviceId).toBe(DEVICE_ID)
    expect(scan.data.device.osVersion).toBe('10.0.22631')
    expect(scan.extensions.unreadable).toEqual([
      { check: 'antivirus', reason: 'powershell exited with code 1' }
    ])
  })

  it('fails disk encryption, rather than passing it, when bitlocker-status.exe fails', async () => {
    mockShell.run = fakeShell({ ...NO_SECURITY_CENTER, 'bitlocker-status.exe': exitCode(3) })

    const scan = await scanAsApp(request)

    expect(scan.errors).toBeUndefined()
    expect(scan.data.policy.validate.diskEncryption).toBe('FAIL')
    expect(scan.data.device.security.diskEncryption).toBe('OFF')
    expect(scan.extensions.unreadable).toEqual(expect.arrayContaining([
      { check: 'diskEncryption', reason: 'bitlocker-status.exe exited with code 3' }
    ]))
  })

  it('reports no device ID, rather than a partial one, when the hardware query fails', async () => {
    mockShell.run = fakeShell({ ...NO_SECURITY_CENTER, Win32_ComputerSystemProduct: exitCode(1) })

    const scan = await scanAsApp(request)

    expect(scan.errors).toBeUndefined()
    expect(scan.data.device.deviceId).toBeNull()
    expect(scan.data.policy.validate.osVersion).toBe('PASS')
    expect(scan.extensions.unreadable).toEqual(expect.arrayContaining([
      { check: 'deviceId', reason: 'powershell exited with code 1' }
    ]))
  })

  it('keeps the device ID when only the registry GUID is missing, as before', async () => {
    mockShell.run = fakeShell({ ...NO_SECURITY_CENTER, CRYPTOGRAPHY: exitCode(1) })

    const scan = await scanAsApp(request)

    expect(scan.data.device.deviceId).toBe('|4C4C4544-0042-3510-8052-B4C04F4E4D32|00330-80000-00000-AA123')
  })

  it('completes when the OS query fails, failing only the OS check', async () => {
    mockShell.run = fakeShell({ ...NO_SECURITY_CENTER, 'select Caption,Version': exitCode(1) })

    const scan = await scanAsApp(request)

    expect(scan.status).toBe(200)
    expect(scan.errors).toBeUndefined()
    // no platform read: the OS check has no bracket to compare against
    expect(scan.data.policy.validate.osVersion).not.toBe('PASS')
    expect(scan.data.policy.validate.diskEncryption).toBe('PASS')
    expect(scan.data.device.osVersion).toBeNull()
    expect(scan.extensions.unreadable).toEqual(expect.arrayContaining([
      { check: 'osVersion', reason: 'powershell exited with code 1' }
    ]))
  })
})
