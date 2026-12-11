// the client the app uses for its own scans
window.require = () => ({ getGlobal: () => ({ error () {}, info () {} }) })
const { default: Stethoscope, scanError } = require('./Stethoscope')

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

  it('names the failed fields when there is no result at all', async () => {
    respond({ data: null, errors: [{ message: 'boom', path: ['policy', 'validate'] }] })

    const error = await Stethoscope.validate({}).catch((e) => e)
    expect(error.message).toBe('Could not read: policy.validate')
    expect(error.unreadable).toEqual(['policy.validate'])
  })
})

describe('scanError', () => {
  it('falls back to the first message when no field is named', () => {
    expect(scanError([{ message: 'Scan timed out' }]).message).toBe('Scan timed out')
    expect(scanError([]).message).toBe('Scan failed')
  })
})
