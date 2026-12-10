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
  const read = (dir, name) => fs.readFileSync(path.join(FIXTURES, dir, name), 'utf8')
  const scan = (dir) => ({
    screen: {
      session: read(dir, 'session.txt'),
      screensaver: read(dir, 'screensaver.txt'),
      lockdown: read(dir, 'lockdown.txt')
    }
  })

  const DESKTOP_VARS = ['XDG_CURRENT_DESKTOP', 'XDG_SESSION_DESKTOP', 'DESKTOP_SESSION']
  const savedEnv = {}
  const setDesktop = (dir) => {
    Object.assign(process.env, JSON.parse(read(dir, 'env.json')))
  }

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

  it('passes Ubuntu GNOME locking within the policy', async () => {
    setDesktop('ubuntu-gnome')
    kmd.mockResolvedValue(scan('ubuntu-gnome'))
    expect(await LinuxDevice.screenLockDelay(null, {}, {})).toBe(300)
    expect(await LinuxSecurity.screenLock(null, {}, {})).toBe(true)
    expect(await LinuxSecurity.screenIdle(null, { screenIdle: '<=900' }, {})).toBe(true)
    expect(await LinuxSecurity.screenIdle(null, { screenIdle: '<=120' }, {})).toBe(false)
  })

  it('passes Debian GNOME on idle-delay + lock-delay', async () => {
    setDesktop('debian-gnome')
    kmd.mockResolvedValue(scan('debian-gnome'))
    expect(await LinuxDevice.screenLockDelay(null, {}, {})).toBe(630)
    expect(await LinuxSecurity.screenIdle(null, { screenIdle: '<=900' }, {})).toBe(true)
  })

  it('fails idle "never" instead of reporting lock-delay alone', async () => {
    setDesktop('gnome-idle-never')
    kmd.mockResolvedValue(scan('gnome-idle-never'))
    expect(await LinuxDevice.screenLockDelay(null, {}, {})).toBe(-1)
    expect(await LinuxSecurity.screenLock(null, {}, {})).toBe(false)
    expect(await LinuxSecurity.screenIdle(null, { screenIdle: '<=900' }, {})).toBe(false)
  })

  it('fails KDE that has GNOME defaults installed', async () => {
    setDesktop('kde-gnome-defaults')
    kmd.mockResolvedValue(scan('kde-gnome-defaults'))
    expect(await LinuxDevice.screenLockDelay(null, {}, {})).toBe(-1)
    expect(await LinuxSecurity.screenLock(null, {}, {})).toBe(false)
    expect(await LinuxSecurity.screenIdle(null, { screenIdle: '<=900' }, {})).toBe(false)
  })

  it('fails, without throwing, when the script could not run', async () => {
    setDesktop('ubuntu-gnome')
    jest.spyOn(console, 'error').mockImplementation(() => {})
    // compileAndRun returns `true` when a kmd script throws
    kmd.mockResolvedValue(true)
    expect(await LinuxDevice.screenLockDelay(null, {}, {})).toBe(-1)
    expect(await LinuxSecurity.screenLock(null, {}, {})).toBe(false)

    kmd.mockRejectedValue(new Error('boom'))
    expect(await LinuxDevice.screenLockDelay(null, {}, {})).toBe(-1)
    expect(await LinuxSecurity.screenLock(null, {}, {})).toBe(false)
    expect(await LinuxSecurity.screenIdle(null, { screenIdle: '<=900' }, {})).toBe(false)
    console.error.mockRestore()
  })
})
