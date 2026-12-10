import LinuxSecurity from './LinuxSecurity'
import kmd from '../../lib/kmd'

jest.mock('../../lib/kmd')

afterEach(() => {
  kmd.mockReset()
})

describe('Linux applications resolver', () => {
  it('specifies reason when not installed', async () => {
    const name = 'fooApp'

    kmd.mockResolvedValue({
      apps: [
        {name: 'barSuite', version: '10.0.3'}
      ]
    })

    const result = await LinuxSecurity.applications(
      null,
      [
        {
          name,
          platform: {
            linux: ">=14.04"
          }
        }
      ],
      {}
    )

    expect(result[0].reason).toEqual("NOT_INSTALLED")
 })

  it('specifies reason when out of date', async () => {
    const name = 'fooApp'

    kmd.mockResolvedValue({
      apps: [
        {name: 'fooApp', version: '1.0.0'}
      ]
    })

    const result = await LinuxSecurity.applications(
      null,
      [
        {
          name,
          version: ">=2.0.0",
          platform: {
            linux: ">=14.04"
          }
        }
      ],
      {}
    )

    expect(result[0].reason).toEqual("OUT_OF_DATE")
 })

 it('ignores debian version epoch', async () => {
   // see https://manpages.debian.org/stretch/dpkg-dev/deb-version.5.en.html
    const name = 'fooApp'
    const versionWithEpoch = '3:2.0.4'

    kmd.mockResolvedValue({
      apps: [
        {name: 'fooApp', version: versionWithEpoch}
      ]
    })

    const result = await LinuxSecurity.applications(
      null,
      [
        {
          name,
          version: ">=2.0.0",
          platform: {
            linux: ">=14.04"
          }
        }
      ],
      {}
    )

    expect(result[0].version).toEqual(versionWithEpoch)
 })

 it('ignores trailing debian revisions', async () => {
   // see https://manpages.debian.org/stretch/dpkg-dev/deb-version.5.en.html
    const name = 'fooApp'
    const debianVersion = '3.28.0.2-1ubuntu1.18.04.1'

    kmd.mockResolvedValue({
      apps: [
        {name: 'fooApp', version: debianVersion}
      ]
    })

    const result = await LinuxSecurity.applications(
      null,
      [
        {
          name,
          version: "=3.28.0",
          platform: {
            linux: ">=14.04"
          }
        }
      ],
      {}
    )

    expect(result[0].version).toEqual(debianVersion)
 })

})

describe('Linux screen lock resolvers', () => {
  const fs = require('fs')
  const path = require('path')
  const LinuxDevice = require('./LinuxDevice').default
  const FIXTURES = path.join(__dirname, '../../__tests__/fixtures/screen-lock/linux')
  // what kmd returns for a script: { screen: { <key>: <raw output> } }
  const scan = (kind, name) => {
    const dir = path.join(FIXTURES, kind, name)
    const screen = {}
    fs.readdirSync(dir).forEach((file) => {
      screen[path.basename(file, '.txt')] = fs.readFileSync(path.join(dir, file), 'utf8')
    })
    return { screen }
  }
  // kmd answers per script name; anything else is unexpected
  const scripts = (byFile) => {
    kmd.mockImplementation(async (file) => {
      if (!(file in byFile)) throw new Error(`unexpected script ${file}`)
      return byFile[file]
    })
  }
  const ranScripts = () => kmd.mock.calls.map(([file]) => file)

  const DESKTOP_VARS = ['XDG_CURRENT_DESKTOP', 'XDG_SESSION_DESKTOP', 'DESKTOP_SESSION']
  const savedEnv = {}
  const setEnv = (vars) => Object.assign(process.env, vars)

  beforeEach(() => {
    DESKTOP_VARS.forEach((name) => {
      savedEnv[name] = process.env[name]
      delete process.env[name]
    })
  })

  afterEach(() => {
    DESKTOP_VARS.forEach((name) => {
      if (savedEnv[name] === undefined) delete process.env[name]
      else process.env[name] = savedEnv[name]
    })
  })

  const verdicts = async () => ({
    delay: await LinuxDevice.screenLockDelay(null, {}, {}),
    lock: await LinuxSecurity.screenLock(null, {}, {}),
    idle900: await LinuxSecurity.screenIdle(null, { screenIdle: '<=900' }, {})
  })

  it.each([
    ['ubuntu:GNOME', 'gnome', 'ubuntu-24.04', 300],
    ['GNOME', 'gnome', 'debian-12-idle-600-delay-30', 630],
    ['KDE', 'kde', 'plasma6-defaults', 305],
    ['X-Cinnamon', 'cinnamon', '6.6-defaults', 900],
    ['MATE', 'mate', '1.28-defaults', 300],
    ['XFCE', 'xfce', 'xfce4-screensaver-defaults', 300],
    ['XFCE', 'xfce', 'light-locker-300', 305],
    ['COSMIC', 'cosmic', 'defaults', 900]
  ])('%s passes when it locks in time (%s %s)', async (desktop, kind, name, seconds) => {
    setEnv({ XDG_CURRENT_DESKTOP: desktop })
    scripts({ [`screen-lock/${kind}`]: scan(kind, name) })
    expect(await verdicts()).toEqual({ delay: seconds, lock: true, idle900: true })
    expect(await LinuxSecurity.screenIdle(null, { screenIdle: '<=120' }, {})).toBe(false)
    expect(new Set(ranScripts())).toEqual(new Set([`screen-lock/${kind}`]))
  })

  it.each([
    ['ubuntu:GNOME', 'gnome', 'idle-never'],
    ['KDE', 'kde', 'plasma5-autolock-off'],
    ['KDE', 'kde', 'tools-missing'],
    ['X-Cinnamon', 'cinnamon', 'lock-off'],
    ['MATE', 'mate', 'idle-activation-off'],
    ['XFCE', 'xfce', 'no-locker'],
    ['COSMIC', 'cosmic', 'user-never']
  ])('%s fails when it never locks (%s %s)', async (desktop, kind, name) => {
    setEnv({ XDG_CURRENT_DESKTOP: desktop })
    scripts({ [`screen-lock/${kind}`]: scan(kind, name) })
    expect(await verdicts()).toEqual({ delay: -1, lock: false, idle900: false })
  })

  it('fails an unknown desktop without reading anything', async () => {
    setEnv({ XDG_CURRENT_DESKTOP: 'Unity:Unity7:ubuntu', DESKTOP_SESSION: 'ubuntu' })
    scripts({})
    expect(await verdicts()).toEqual({ delay: -1, lock: false, idle900: false })
    expect(ranScripts()).toEqual([])
  })

  it("asks logind only when the environment names no desktop", async () => {
    scripts({
      'session-desktop': { session: { desktop: 'plasmawayland' } },
      'screen-lock/kde': scan('kde', 'plasma5-timeout-10-grace-30')
    })
    expect(await LinuxDevice.screenLockDelay(null, {}, {})).toBe(630)
    expect(ranScripts()).toEqual(['session-desktop', 'screen-lock/kde'])

    kmd.mockReset()
    scripts({ 'session-desktop': true })
    expect(await LinuxDevice.screenLockDelay(null, {}, {})).toBe(-1)
  })

  it('fails, without throwing, when the script could not run', async () => {
    setEnv({ XDG_CURRENT_DESKTOP: 'ubuntu:GNOME' })
    jest.spyOn(console, 'error').mockImplementation(() => {})
    // compileAndRun returns `true` when a kmd script throws
    kmd.mockResolvedValue(true)
    expect(await verdicts()).toEqual({ delay: -1, lock: false, idle900: false })

    kmd.mockRejectedValue(new Error('boom'))
    expect(await verdicts()).toEqual({ delay: -1, lock: false, idle900: false })
    console.error.mockRestore()
  })
})
