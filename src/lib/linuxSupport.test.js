import { saveLinuxSupport, getLinuxSupport, readingsLeftToExplain } from './linuxSupport'

const fakeSettings = () => {
  const values = {}
  return {
    get: (key, fallback) => (key in values ? values[key] : fallback),
    set: (key, value) => { values[key] = value },
    delete: (key) => { delete values[key] }
  }
}

it('keeps what Sprinto said about this system until a reply no longer says it', () => {
  const settings = fakeSettings()
  saveLinuxSupport(settings, { success: true, linuxSupport: { osSupport: 'UNSUPPORTED', screenLockUnreadable: false } })
  expect(getLinuxSupport(settings)).toEqual({ osSupport: 'UNSUPPORTED', screenLockUnreadable: false })

  // the org turned the check off, or the server predates it
  saveLinuxSupport(settings, { success: true, error: '' })
  expect(getLinuxSupport(settings)).toBeNull()
})

it('ignores a status it does not know', () => {
  const settings = fakeSettings()
  saveLinuxSupport(settings, { linuxSupport: { osSupport: 'UNKNOWN' } })
  expect(getLinuxSupport(settings)).toBeNull()
})

describe('readings the "couldn\'t check" notice still lists', () => {
  const unreadable = [
    { check: 'screenLock', reason: 'i3 is not a supported desktop' },
    { check: 'screenIdle', reason: 'i3 is not a supported desktop' },
    { check: 'antivirus', reason: 'could not be checked' }
  ]
  const checks = (linuxSupport) => readingsLeftToExplain(unreadable, linuxSupport).map(({ check }) => check)

  it('drops both screen lock readings when the Linux notice asks for screen lock evidence', () => {
    expect(checks({ osSupport: 'SUPPORTED', screenLockUnreadable: true })).toEqual(['antivirus'])
    expect(checks({ osSupport: 'UNSUPPORTED', screenLockUnreadable: false })).toEqual(['antivirus'])
  })

  it('keeps them when no Linux notice covers screen lock', () => {
    const all = ['screenLock', 'screenIdle', 'antivirus']
    expect(checks(null)).toEqual(all)
    expect(checks({ osSupport: 'SUPPORTED', screenLockUnreadable: false })).toEqual(all)
    expect(checks({ osSupport: 'PAST_SUPPORT', screenLockUnreadable: false })).toEqual(all)
  })
})
