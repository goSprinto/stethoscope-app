/**
 * @jest-environment node
 */
// A full scan through the local server, GraphQL schema, resolvers and the real
// src/sources/darwin/*.sh readers. Only the commands are faked.
import { exitCode, fakeShell, fixture, pretendPlatform, scanAsApp } from './testUtils/fakeShell'
import { createLocalApiClient, startLocalApi, stopLocalApi } from './testUtils/localApiServer'

const mockShell = { run: () => '' }
jest.mock('kmd-script/src/commands/exec', () => (defaultShellStr) => async (shellStr) => mockShell.run(shellStr || defaultShellStr))
jest.mock('./constants', () => ({ ...jest.requireActual('./constants'), PORT: 38983 }))

const restorePlatform = pretendPlatform('darwin')
const { request } = createLocalApiClient(38983)

// a MacBook whose screen lock helper fails; the screen lock reads themselves
// are covered with the screen lock readers
const BROKEN_HELPER = {
  sw_vers: fixture('darwin/sw_vers.txt'),
  'system_profiler SPHardwareDataType': fixture('darwin/system_profiler-hardware.txt'),
  hostname: 'pats-macbook\n',
  '/usr/bin/fdesetup status': fixture('darwin/fdesetup-on.txt'),
  'XProtect.bundle': fixture('darwin/xprotect-version.txt'),
  'ps axc -o comm=': fixture('darwin/ps.txt'),
  'screenlock-check': exitCode(1),
  // `defaults` exits 1 for a domain that was never written
  defaults: exitCode(1),
  pmset: ''
}

describe('a macOS scan with a missing command', () => {
  let server

  beforeAll(async () => {
    global.log = { info () {}, warn () {}, error () {}, debug () {} }
    ;({ server } = await startLocalApi())
  })

  afterAll(() => {
    stopLocalApi(server)
    restorePlatform()
  })

  it('reports the other checks when the screen lock helper fails', async () => {
    mockShell.run = fakeShell(BROKEN_HELPER)

    const scan = await scanAsApp(request)

    expect(scan.status).toBe(200)
    expect(scan.errors).toBeUndefined()
    const { validate } = scan.data.policy
    expect(validate).toMatchObject({ osVersion: 'PASS', diskEncryption: 'PASS', antivirus: 'PASS' })
    // whatever the screen lock resolvers make of it, never a pass
    expect(validate.screenLock).not.toBe('PASS')
    expect(validate.screenIdle).not.toBe('PASS')
    expect(scan.data.device.screenLockDelay).toBe(-1)
    expect(scan.data.device).toMatchObject({
      deviceId: '6E5D4C3B-2A19-4807-B6A5-F4E3D2C1B0A9',
      osVersion: '27.2.1',
      friendlyName: 'MacBook Pro (Mac15,6)'
    })
  })

  it('fails disk encryption, and says why, when fdesetup fails', async () => {
    mockShell.run = fakeShell({ ...BROKEN_HELPER, '/usr/bin/fdesetup status': exitCode(1) })

    const scan = await scanAsApp(request)

    expect(scan.errors).toBeUndefined()
    expect(scan.data.policy.validate).toMatchObject({ osVersion: 'PASS', diskEncryption: 'FAIL', antivirus: 'PASS' })
    expect(scan.extensions.unreadable).toEqual(expect.arrayContaining([
      { check: 'diskEncryption', reason: 'fdesetup exited with code 1' }
    ]))
  })

  it('completes with no device ID when system_profiler fails', async () => {
    mockShell.run = fakeShell({ ...BROKEN_HELPER, 'system_profiler SPHardwareDataType': exitCode(1) })

    const scan = await scanAsApp(request)

    expect(scan.status).toBe(200)
    expect(scan.errors).toBeUndefined()
    expect(scan.data.device.deviceId).toBeNull()
    expect(scan.data.device.friendlyName).toBeNull()
    expect(scan.data.policy.validate.diskEncryption).toBe('PASS')
    expect(scan.extensions.unreadable).toEqual(expect.arrayContaining([
      { check: 'deviceId', reason: 'system_profiler exited with code 1' }
    ]))
  })
})
