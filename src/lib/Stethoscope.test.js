// the client the app uses for its own scans
window.require = () => ({ getGlobal: () => ({ error () {}, info () {} }) })
const { default: Stethoscope } = require('./Stethoscope')

const respond = (body) => {
  global.fetch = jest.fn(async () => ({ status: 200, json: async () => body }))
}

afterEach(() => {
  delete global.fetch
})

describe('Stethoscope.validate', () => {
  it('keeps a scan in which some fields failed, with the readings that failed', async () => {
    respond({
      data: { policy: { validate: { status: 'FAIL', diskEncryption: 'FAIL' } }, device: { deviceId: 'abc', osVersion: null } },
      errors: [{ message: 'boom', path: ['device', 'osVersion'] }],
      extensions: { timing: { total: 10 }, unreadable: [{ check: 'osVersion', reason: 'could not be checked' }] }
    })

    await expect(Stethoscope.validate({})).resolves.toEqual({
      result: { status: 'FAIL', diskEncryption: 'FAIL' },
      device: { deviceId: 'abc', osVersion: null },
      timing: { total: 10 },
      unreadable: [{ check: 'osVersion', reason: 'could not be checked' }]
    })
  })
})

describe('a scan that never answers', () => {
  afterEach(() => jest.useRealTimers())

  it.each([
    ['validate', () => Stethoscope.validate({})],
    ['getDeviceInfo', () => Stethoscope.getDeviceInfo()]
  ])('makes %s give up after 90 seconds', async (_, scan) => {
    jest.useFakeTimers()
    global.fetch = jest.fn((url, { signal }) => new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })))
    }))
    const result = expect(scan()).rejects.toThrow('Scan timed out')
    jest.advanceTimersByTime(90 * 1000)
    await result
  })
})
