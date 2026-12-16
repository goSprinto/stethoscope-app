/**
 * @jest-environment node
 */
// The report's readings block from a full scan: local server, GraphQL schema,
// resolvers and the real src/sources/darwin/*.sh readers. Only the commands
// are faked.
import fs from 'fs'
import path from 'path'
import { exitCode, fakeShell, fixture, pretendPlatform, scanAsApp } from './testUtils/fakeShell'
import { createLocalApiClient, startLocalApi, stopLocalApi } from './testUtils/localApiServer'

const mockShell = { run: () => '' }
jest.mock('kmd-script/src/commands/exec', () => (defaultShellStr) => async (shellStr) => mockShell.run(shellStr || defaultShellStr))
jest.mock('./constants', () => ({ ...jest.requireActual('./constants'), PORT: 38984 }))

const restorePlatform = pretendPlatform('darwin')
const { request } = createLocalApiClient(38984)
const lockFixture = (name) =>
  fs.readFileSync(path.join(__dirname, '__tests__', 'fixtures', 'screen-lock', 'darwin', name), 'utf8')

// a managed MacBook: the MDM profile forces the screen saver to 5 minutes,
// display sleep is 2 hours, the password is asked for straight away
const MDM_MAC = {
  sw_vers: fixture('darwin/sw_vers.txt'),
  'system_profiler SPHardwareDataType': fixture('darwin/system_profiler-hardware.txt'),
  hostname: 'pats-macbook\n',
  '/usr/bin/fdesetup status': fixture('darwin/fdesetup-on.txt'),
  'XProtect.bundle': fixture('darwin/xprotect-version.txt'),
  'ps axc -o comm=': fixture('darwin/ps.txt'),
  'screenlock-check': lockFixture('helper-immediate.txt'),
  '/usr/bin/perl': lockFixture('sysadminctl-immediate.txt'),
  osascript: lockFixture('cfprefs-mdm-300.json'),
  'pmset -g custom': lockFixture('pmset-custom-laptop-120.txt'),
  'pmset -g': lockFixture('pmset-g.txt')
}

describe('the readings a macOS scan reports', () => {
  let server

  beforeAll(async () => {
    global.log = { info () {}, warn () {}, error () {}, debug () {} }
    ;({ server } = await startLocalApi())
  })

  afterAll(() => {
    stopLocalApi(server)
    restorePlatform()
  })

  it('names the MDM-forced screen saver as what locks the screen', async () => {
    mockShell.run = fakeShell(MDM_MAC)

    const scan = await scanAsApp(request)

    expect(scan.errors).toBeUndefined()
    expect(scan.data.device.screenLockDelay).toBe(300)
    expect(scan.data.device.readings).toEqual({
      screenLock: { ok: true, value: 300, unit: 'seconds', source: 'screen_saver', managed: true, error: null },
      diskEncryption: { ok: true, value: true, unit: null, source: 'filevault', managed: null, error: null },
      antivirus: expect.objectContaining({ ok: true, unit: 'products', source: 'process_list' }),
      osVersion: { ok: true, value: '27.2.1', unit: null, source: 'sw_vers', managed: null, error: null }
    })
  })

  it('names display sleep when no screen saver is set', async () => {
    mockShell.run = fakeShell({ ...MDM_MAC, osascript: lockFixture('cfprefs-never.json') })

    const scan = await scanAsApp(request)

    expect(scan.data.device.readings.screenLock).toEqual({
      ok: true, value: 7200, unit: 'seconds', source: 'display_sleep', managed: null, error: null
    })
  })

  it('tells an unread password setting apart from a screen that never locks, verdict unchanged', async () => {
    mockShell.run = fakeShell({ ...MDM_MAC, 'screenlock-check': exitCode(1), '/usr/bin/perl': '' })

    const scan = await scanAsApp(request)

    expect(scan.data.device.screenLockDelay).toBe(-1)
    expect(scan.data.policy.validate.screenLock).toBe('FAIL')
    expect(scan.data.device.readings.screenLock).toEqual({
      ok: false, value: null, unit: null, source: null, managed: null, error: 'no_value'
    })
  })
})
