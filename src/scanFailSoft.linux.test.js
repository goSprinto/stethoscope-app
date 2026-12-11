/**
 * @jest-environment node
 */
// A full scan through the local server, GraphQL schema, resolvers and the real
// src/sources/linux/*.sh readers. Only the commands are faked.
import { fakeShell, fixture, POLICY, pretendPlatform, scanAsApp } from './testUtils/fakeShell'
import { createLocalApiClient, startLocalApi, stopLocalApi } from './testUtils/localApiServer'

const mockShell = { run: () => '' }
jest.mock('kmd-script/src/commands/exec', () => (defaultShellStr) => async (shellStr) => mockShell.run(shellStr || defaultShellStr))
jest.mock('./constants', () => ({ ...jest.requireActual('./constants'), PORT: 38981 }))

const restorePlatform = pretendPlatform('linux')
const { request } = createLocalApiClient(38981)

// a Fedora 39 laptop with GNOME, LUKS and ClamAV; lsb_release is not
// installed by default on Fedora
const FEDORA = {
  'cat /etc/os-release': fixture('linux/os-release-fedora.txt'),
  'uname -r': '6.5.6-300.fc39.x86_64\n',
  // shelljs `cat` prints nothing for a missing file rather than failing
  'cat /etc/debian_version': '',
  'cat /sys/devices/virtual/dmi/id/board_vendor': fixture('linux/dmi-and-machine-id.txt'),
  'cat /etc/machine-id': '4f2a3b1c9d8e7f6a5b4c3d2e1f0a9b8c\n',
  'lsblk -f': fixture('linux/lsblk-f-luks.txt'),
  'gsettings list-recursively org.gnome.desktop.session': fixture('linux/gsettings-session.txt'),
  'gsettings list-recursively org.gnome.desktop.screensaver': fixture('linux/gsettings-screensaver.txt'),
  'gsettings list-recursively org.gnome.desktop.lockdown': 'org.gnome.desktop.lockdown disable-lock-screen false\n',
  'ps axh -o comm': fixture('linux/ps.txt'),
  hostname: 'fedora-laptop\n'
}

const without = (outputs, ...commands) => {
  const copy = { ...outputs }
  commands.forEach((command) => delete copy[command])
  return copy
}

describe('a Linux scan with a missing command', () => {
  let server
  // the screen lock reader picks the desktop from the session's environment
  const desktop = process.env.XDG_CURRENT_DESKTOP

  beforeAll(async () => {
    global.log = { info () {}, warn () {}, error () {}, debug () {} }
    ;({ server } = await startLocalApi())
  })

  beforeEach(() => { process.env.XDG_CURRENT_DESKTOP = 'GNOME' })

  afterAll(() => {
    stopLocalApi(server)
    restorePlatform()
    if (desktop === undefined) delete process.env.XDG_CURRENT_DESKTOP
    else process.env.XDG_CURRENT_DESKTOP = desktop
  })

  it('completes on Fedora without lsb_release, reading the version from /etc/os-release', async () => {
    mockShell.run = fakeShell(FEDORA)

    const scan = await scanAsApp(request)

    expect(scan.status).toBe(200)
    expect(scan.errors).toBeUndefined()
    expect(scan.data.policy.validate).toMatchObject({
      osVersion: 'PASS',
      diskEncryption: 'PASS',
      screenLock: 'PASS',
      screenIdle: 'PASS',
      antivirus: 'PASS'
    })
    expect(scan.data.device).toMatchObject({
      deviceId: '4f2a3b1c9d8e7f6a5b4c3d2e1f0a9b8c',
      deviceName: 'fedora-laptop',
      distroName: 'fedora',
      osVersion: '39.0.0',
      screenLockDelay: 300
    })
    // lsb_release failing does not matter when os-release has the version
    expect(scan.extensions.unreadable).toEqual([])
  })

  it('still reports the other checks when lsblk, gsettings, ps and hostname are missing', async () => {
    mockShell.run = fakeShell(without(FEDORA, 'lsblk -f', 'ps axh -o comm', 'hostname',
      'gsettings list-recursively org.gnome.desktop.session',
      'gsettings list-recursively org.gnome.desktop.screensaver'))

    const scan = await scanAsApp(request)

    expect(scan.status).toBe(200)
    expect(scan.errors).toBeUndefined()
    // unreadable checks fail as when nothing is read; never a pass
    expect(scan.data.policy.validate).toMatchObject({
      osVersion: 'PASS',
      stethoscopeVersion: 'PASS',
      diskEncryption: 'FAIL',
      screenLock: 'FAIL',
      screenIdle: 'FAIL',
      antivirus: 'NUDGE'
    })
    expect(scan.data.device.deviceId).toBe('4f2a3b1c9d8e7f6a5b4c3d2e1f0a9b8c')
    expect(scan.data.device.deviceName).toBeTruthy()
    expect(scan.data.device.screenLockDelay).toBe(-1)
    expect(scan.data.device.security).toMatchObject({ diskEncryption: 'OFF', screenLock: 'OFF', screenIdle: 'FAIL' })
    expect(scan.extensions.unreadable).toEqual(expect.arrayContaining([
      { check: 'diskEncryption', reason: 'lsblk not found' },
      { check: 'screenLock', reason: 'gsettings not found' },
      { check: 'screenIdle', reason: 'gsettings not found' },
      { check: 'antivirus', reason: 'ps not found' }
    ]))
  })

  it('fails screen lock on a desktop it has no reader for, and says so', async () => {
    process.env.XDG_CURRENT_DESKTOP = 'i3'
    mockShell.run = fakeShell(FEDORA)

    const scan = await scanAsApp(request)

    expect(scan.errors).toBeUndefined()
    expect(scan.data.policy.validate).toMatchObject({ screenLock: 'FAIL', screenIdle: 'FAIL', diskEncryption: 'PASS' })
    expect(scan.data.device.screenLockDelay).toBe(-1)
    expect(scan.extensions.unreadable).toEqual([
      { check: 'screenLock', reason: 'i3 is not a supported desktop' },
      { check: 'screenIdle', reason: 'i3 is not a supported desktop' }
    ])
  })

  it('reads Debian and Kali versions without the newline or closing quote', async () => {
    const debian = {
      ...FEDORA,
      'cat /etc/os-release': fixture('linux/os-release-debian-12.txt'),
      // as shelljs `cat` returns it, with the file's final newline
      'cat /etc/debian_version': '12.15\n'
    }
    mockShell.run = fakeShell(debian)
    const onDebian = await scanAsApp(request)
    expect(onDebian.data.device).toMatchObject({ distroName: 'debian', osVersion: '12.15.0' })

    const kali = fixture('linux/os-release-kali.txt')
    mockShell.run = fakeShell({ ...debian, 'cat /etc/os-release': kali })
    expect((await scanAsApp(request)).data.device).toMatchObject({ distroName: 'kali', osVersion: '2026.4.0' })

    // a quoted ID, as RHEL and Rocky write it
    mockShell.run = fakeShell({ ...debian, 'cat /etc/os-release': kali.replace('\nID=kali\n', '\nID="kali"\n') })
    expect((await scanAsApp(request)).data.device.distroName).toBe('kali')
  })

  it('fails the OS check on Manjaro when lsb_release, its only version source, is missing', async () => {
    const manjaro = { ...FEDORA, 'cat /etc/os-release': fixture('linux/os-release-manjaro.txt') }
    mockShell.run = fakeShell(manjaro)

    const scan = await scanAsApp(request)

    expect(scan.errors).toBeUndefined()
    expect(scan.data.policy.validate.osVersion).toBe('FAIL')
    expect(scan.data.policy.validate.diskEncryption).toBe('PASS')
    expect(scan.data.device.osVersion).toBeNull()
    expect(scan.extensions.unreadable).toEqual([{ check: 'osVersion', reason: 'lsb_release not found' }])

    mockShell.run = fakeShell({ ...manjaro, 'lsb_release -a': fixture('linux/lsb-release-manjaro.txt') })
    const withLsb = await scanAsApp(request)
    expect(withLsb.data.policy.validate.osVersion).toBe('PASS')
    expect(withLsb.extensions.unreadable).toEqual([])
  })
})
