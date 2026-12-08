import MacSecurity from './MacSecurity'
import MacDevice from './MacDevice'
import { DEFAULT_DARWIN_APP_PATH } from '../../constants'
import kmd from '../../lib/kmd'

jest.mock('../../lib/kmd')

afterEach(() => {
  kmd.mockReset()
})

describe('MacOS applications resolver', () => {
  it('should pass name and path to kmd', async () => {
    const name = 'Super Cool App'
    const path = 'super/cool/app'
    await MacSecurity.applications(
      null,
      [
        {
          name,
          paths: {
            darwin: path
          },
          platform: {
            darwin: ">=10.12.0"
          }
        }
      ],
      {}
    )
    expect(kmd.mock.calls[0][2]).toEqual({ NAME: name, PATH: path })
  })

  it('should set a default path when not present', async () => {
    const name = 'Super Cool App'
    await MacSecurity.applications(
      null,
      [
        {
          name,
          platform: {
            darwin: ">=10.12.0"
          }
        }
      ],
      {}
    )
    expect(kmd.mock.calls[0][2]).toEqual({ NAME: name, PATH: DEFAULT_DARWIN_APP_PATH })
  })
})

describe('MacOS screen lock resolvers', () => {
  const fs = require('fs')
  const path = require('path')
  const fixture = (name) =>
    fs.readFileSync(path.join(__dirname, '../../__tests__/fixtures/screen-lock/darwin', name), 'utf8')

  const mdmMac = {
    screen: {
      helper: fixture('helper-immediate.txt'),
      prefs: fixture('cfprefs-mdm-300.json'),
      pmsetCustom: fixture('pmset-custom-laptop-120.txt')
    }
  }

  it('passes a Mac locked by an MDM profile', async () => {
    kmd.mockResolvedValue(mdmMac)
    expect(await MacSecurity.screenLock(null, {}, {})).toBe(true)
    expect(await MacSecurity.screenIdle(null, { screenIdle: '<=300' }, {})).toBe(true)
    expect(await MacSecurity.screenIdle(null, { screenIdle: '<=120' }, {})).toBe(false)
  })

  it('fails, without throwing, when the script could not run', async () => {
    // compileAndRun returns `true` when a kmd script throws
    kmd.mockResolvedValue(true)
    expect(await MacDevice.screenLockDelay(null, {}, {})).toBe(-1)
    expect(await MacSecurity.screenLock(null, {}, {})).toBe(false)
    expect(await MacSecurity.screenIdle(null, { screenIdle: '<=900' }, {})).toBe(false)

    kmd.mockRejectedValue(new Error('boom'))
    expect(await MacDevice.screenLockDelay(null, {}, {})).toBe(-1)
    expect(await MacSecurity.screenLock(null, {}, {})).toBe(false)
    expect(await MacSecurity.screenIdle(null, { screenIdle: '<=900' }, {})).toBe(false)
  })
})
