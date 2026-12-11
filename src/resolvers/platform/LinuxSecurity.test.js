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
  const LinuxDevice = require('./LinuxDevice').default
  const { linuxFixture } = require('../../__tests__/fixtures/screen-lock/linux')

  // kmd answers per script name; any other script is unexpected
  const scripts = (byFile) => {
    kmd.mockImplementation(async (file) => {
      if (!(file in byFile)) throw new Error(`unexpected script ${file}`)
      return byFile[file]
    })
  }
  const ranScripts = () => kmd.mock.calls.map(([file]) => file)

  const DESKTOP_VARS = ['XDG_CURRENT_DESKTOP', 'XDG_SESSION_DESKTOP', 'DESKTOP_SESSION']
  const savedEnv = {}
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

  it("runs only the desktop's own script and passes when it locks in time", async () => {
    process.env.XDG_CURRENT_DESKTOP = 'KDE'
    scripts({ 'screen-lock/kde': { screen: linuxFixture('kde', 'plasma6-timeout-10-grace-30') } })
    expect(await verdicts()).toEqual({ delay: 630, lock: true, idle900: true })
    expect(await LinuxSecurity.screenIdle(null, { screenIdle: '<=300' }, {})).toBe(false)
    expect(new Set(ranScripts())).toEqual(new Set(['screen-lock/kde']))
  })

  it('fails when the desktop never locks, or its script fails', async () => {
    process.env.XDG_CURRENT_DESKTOP = 'ubuntu:GNOME'
    scripts({ 'screen-lock/gnome': { screen: linuxFixture('gnome', 'idle-never') } })
    expect(await verdicts()).toEqual({ delay: -1, lock: false, idle900: false })

    // kmd answers `true` when a script fails
    kmd.mockResolvedValue(true)
    expect(await verdicts()).toEqual({ delay: -1, lock: false, idle900: false })

    jest.spyOn(console, 'error').mockImplementation(() => {})
    kmd.mockRejectedValue(new Error('boom'))
    expect(await verdicts()).toEqual({ delay: -1, lock: false, idle900: false })
    console.error.mockRestore()
  })

  it('reports the desktop and the values behind the verdict, for debug info', async () => {
    const { linuxScreenLockReport } = require('./LinuxDevice')
    process.env.XDG_CURRENT_DESKTOP = 'MATE'
    scripts({ 'screen-lock/mate': { screen: linuxFixture('mate', 'lock-off') } })
    expect(await linuxScreenLockReport()).toMatchObject({
      desktop: 'MATE', kind: 'mate', lockSeconds: -1, lockEnabled: false
    })
  })

  it('fails an unknown desktop without reading anything', async () => {
    process.env.XDG_CURRENT_DESKTOP = 'Unity:Unity7:ubuntu'
    scripts({})
    expect(await verdicts()).toEqual({ delay: -1, lock: false, idle900: false })
    expect(ranScripts()).toEqual([])
  })

  it('asks logind only when the environment names no desktop', async () => {
    scripts({
      'session-desktop': { session: { desktop: 'cinnamon' } },
      'screen-lock/cinnamon': { screen: linuxFixture('cinnamon', '6.6-defaults') }
    })
    expect(await LinuxDevice.screenLockDelay(null, {}, {})).toBe(900)
    expect(ranScripts()).toEqual(['session-desktop', 'screen-lock/cinnamon'])
  })
})
