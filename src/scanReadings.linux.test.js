/**
 * @jest-environment node
 */
// The report's readings block from a full scan through the real
// src/sources/linux/*.sh readers. Only the commands are faked.
import { fakeShell, fixture, pretendPlatform, scanAsApp } from './testUtils/fakeShell'
import { createLocalApiClient, startLocalApi, stopLocalApi } from './testUtils/localApiServer'

const mockShell = { run: () => '' }
jest.mock('kmd-script/src/commands/exec', () => (defaultShellStr) => async (shellStr) => mockShell.run(shellStr || defaultShellStr))
jest.mock('./constants', () => ({ ...jest.requireActual('./constants'), PORT: 38986 }))

const restorePlatform = pretendPlatform('linux')
const { request } = createLocalApiClient(38986)

// a Fedora 39 laptop with GNOME and LUKS
const FEDORA = {
  'cat /etc/os-release': fixture('linux/os-release-fedora.txt'),
  'uname -r': '6.5.6-300.fc39.x86_64\n',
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

describe('the readings a Linux scan reports', () => {
  let server
  const desktop = process.env.XDG_CURRENT_DESKTOP

  beforeAll(async () => {
    global.log = { info () {}, warn () {}, error () {}, debug () {} }
    ;({ server } = await startLocalApi())
  })

  afterAll(() => {
    stopLocalApi(server)
    restorePlatform()
    if (desktop === undefined) delete process.env.XDG_CURRENT_DESKTOP
    else process.env.XDG_CURRENT_DESKTOP = desktop
  })

  it('names the desktop whose settings lock the screen', async () => {
    process.env.XDG_CURRENT_DESKTOP = 'GNOME'
    mockShell.run = fakeShell(FEDORA)

    const scan = await scanAsApp(request)

    expect(scan.errors).toBeUndefined()
    expect(scan.data.device.readings).toMatchObject({
      screenLock: { ok: true, value: 300, unit: 'seconds', source: 'gnome', managed: null },
      diskEncryption: { ok: true, value: true, source: 'dm_crypt' },
      osVersion: { ok: true, value: '39', source: 'os_release' }
    })
  })

  it('reports an unsupported desktop as an unread screen lock', async () => {
    process.env.XDG_CURRENT_DESKTOP = 'LXQt'
    mockShell.run = fakeShell(FEDORA)

    const scan = await scanAsApp(request)

    expect(scan.data.device.screenLockDelay).toBe(-1)
    expect(scan.data.device.readings.screenLock).toMatchObject({ ok: false, error: 'unsupported_desktop' })
  })
})
