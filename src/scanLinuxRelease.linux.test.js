/**
 * @jest-environment node
 */
// Sprinto decides whether a Linux system is supported from what the scan
// reports: the os-release ID, ID_LIKE and release codenames, and whether the
// desktop has a screen-lock reader. A full scan through the real os.sh reader.
import { fakeShell, fixture, pretendPlatform, scanAsApp } from './testUtils/fakeShell'
import { createLocalApiClient, startLocalApi, stopLocalApi } from './testUtils/localApiServer'

const mockShell = { run: () => '' }
jest.mock('kmd-script/src/commands/exec', () => (defaultShellStr) => async (shellStr) => mockShell.run(shellStr || defaultShellStr))
jest.mock('./constants', () => ({ ...jest.requireActual('./constants'), PORT: 38984 }))

const restorePlatform = pretendPlatform('linux')
const { request } = createLocalApiClient(38984)

const laptop = (osRelease, debianVersion = '') => fakeShell({
  'cat /etc/os-release': fixture(`linux/${osRelease}`),
  'uname -r': '6.8.0-49-generic\n',
  'cat /etc/debian_version': debianVersion,
  'cat /sys/devices/virtual/dmi/id/board_vendor': fixture('linux/dmi-and-machine-id.txt'),
  'cat /etc/machine-id': '4f2a3b1c9d8e7f6a5b4c3d2e1f0a9b8c\n',
  'lsblk -f': fixture('linux/lsblk-f-luks.txt'),
  'gsettings list-recursively org.gnome.desktop.session': fixture('linux/gsettings-session.txt'),
  'gsettings list-recursively org.gnome.desktop.screensaver': fixture('linux/gsettings-screensaver.txt'),
  'gsettings list-recursively org.gnome.desktop.lockdown': 'org.gnome.desktop.lockdown disable-lock-screen false\n',
  'ps axh -o comm': fixture('linux/ps.txt'),
  hostname: 'laptop\n'
})

describe('what a Linux scan tells Sprinto about the release', () => {
  let server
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

  it('names the Ubuntu release a derivative is built on', async () => {
    mockShell.run = laptop('os-release-mint-22.txt')
    const { data } = await scanAsApp(request)
    expect(data.device).toMatchObject({
      distroName: 'linuxmint',
      distroIdLike: 'ubuntu debian',
      ubuntuCodename: 'noble',
      debianCodename: null,
      screenLockDesktopSupported: true
    })
  })

  it("sends Debian's own codename, but not a derivative's", async () => {
    mockShell.run = laptop('os-release-debian-12.txt', '12.8\n')
    expect((await scanAsApp(request)).data.device).toMatchObject({ distroName: 'debian', debianCodename: 'bookworm' })

    mockShell.run = laptop('os-release-kali.txt', 'kali-rolling\n')
    expect((await scanAsApp(request)).data.device).toMatchObject({ distroName: 'kali', distroIdLike: 'debian', debianCodename: null })
  })

  it('says when the desktop has no screen-lock reader, so Sprinto can ask for evidence', async () => {
    process.env.XDG_CURRENT_DESKTOP = 'i3'
    mockShell.run = laptop('os-release-debian-12.txt', '12.8\n')
    const { data } = await scanAsApp(request)
    expect(data.device.screenLockDesktopSupported).toBe(false)
    expect(data.device.screenLockDelay).toBe(-1)
  })
})
