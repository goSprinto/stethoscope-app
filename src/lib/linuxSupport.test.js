import { saveLinuxSupport, getLinuxSupport } from './linuxSupport'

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
