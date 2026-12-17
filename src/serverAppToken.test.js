/**
 * @jest-environment node
 */
import { APP, appHeaders, createLocalApiClient, resetAppActions, startLocalApi, stopLocalApi } from './testUtils/localApiServer'

jest.mock('./constants', () => ({ PORT: 38996 }))
jest.mock('kmd-script/src', () => ({ compile: jest.fn(), setKmdEnv: jest.fn(), run: jest.fn(async () => ({ device: { ok: true } })) }))
jest.mock('./lib/kmd', () => ({ __esModule: true, default: jest.fn() }))
jest.mock('./resolvers/', () => ({}))
jest.mock('@graphql-tools/schema', () => ({ makeExecutableSchema: jest.fn(() => ({})) }), { virtual: true })
jest.mock('graphql', () => ({ graphql: jest.fn() }))

const { request, connect } = createLocalApiClient(38996)
const kmd = require('./lib/kmd').default
const { graphql } = require('graphql')
const { APP_TOKEN_HEADER } = require('./lib/appToken')

// V8-2582: "Origin: drsprinto://main" is only text. Any program on the machine
// can send it, so the app proves itself with a secret made at each launch.
describe('the app is told apart by a launch secret, not by its Origin', () => {
  let server
  let appActions

  beforeAll(async () => {
    ({ server, appActions } = await startLocalApi())
  })
  afterAll(() => stopLocalApi(server))
  beforeEach(() => {
    resetAppActions(appActions)
    appActions.requestLogPermission.mockImplementation(async () => {})
  })

  test('a program that sends only the app Origin is asked about, and named as unverified', async () => {
    const response = await request({ urlPath: '/debugger', headers: { Origin: APP } })

    expect(appActions.requestLogPermission).toHaveBeenCalledTimes(1)
    expect(appActions.requestLogPermission.mock.calls[0][0]).toMatch(/claiming to be DrSprinto/)
    expect(response.status).toBe(200)
  })

  test('a wrong secret is no better than none', async () => {
    await request({ urlPath: '/debugger', headers: { Origin: APP, [APP_TOKEN_HEADER]: 'guess' } })
    await request({ urlPath: '/debugger', headers: { Origin: APP, [APP_TOKEN_HEADER]: 'x'.repeat(64) } })

    expect(appActions.requestLogPermission).toHaveBeenCalledTimes(2)
  })

  test('the secret with another Origin is refused before it counts for anything', async () => {
    const response = await request({ urlPath: '/debugger', headers: { Origin: 'https://example.com', [APP_TOKEN_HEADER]: appHeaders()[APP_TOKEN_HEADER] } })

    expect(response.status).toBeGreaterThanOrEqual(400)
    expect(appActions.requestLogPermission).not.toHaveBeenCalled()
  })

  test('the secret with no Origin does not make a caller the app', async () => {
    const response = await request({ urlPath: '/debugger', headers: { [APP_TOKEN_HEADER]: appHeaders()[APP_TOKEN_HEADER] } })
    expect(response.status).toBe(500)
    expect(appActions.requestLogPermission).not.toHaveBeenCalled()
  })

  test('the app, with its secret, is not asked', async () => {
    const response = await request({ urlPath: '/debugger', headers: appHeaders() })

    expect(appActions.requestLogPermission).not.toHaveBeenCalled()
    expect(response.status).toBe(200)
  })

  test('a program claiming to be the app cannot disconnect the device without the user agreeing', async () => {
    appActions.confirmDisconnect.mockImplementation(async () => { throw new Error('declined') })

    const spoofed = await request({ method: 'POST', urlPath: '/disconnect', headers: { Origin: APP } })
    expect(spoofed.status).toBe(403)
    expect(appActions.confirmDisconnect).toHaveBeenCalledTimes(1)
    expect(appActions.confirmDisconnect.mock.calls[0][0]).toMatch(/claiming to be DrSprinto/)

    appActions.confirmDisconnect.mockClear()
    const real = await request({ method: 'POST', urlPath: '/disconnect', headers: appHeaders() })
    expect(real.status).toBe(200)
    expect(appActions.confirmDisconnect).not.toHaveBeenCalled()
  })

  test('/raw (the full device inventory) asks about a program that sends only the app Origin', async () => {
    appActions.requestDeviceDataPermission.mockImplementation(async () => { throw new Error('declined') })

    const spoofed = await request({ urlPath: '/raw', headers: { Origin: APP } })
    expect(spoofed.status).toBe(403)
    expect(appActions.requestDeviceDataPermission).toHaveBeenCalledTimes(1)
    expect(appActions.requestDeviceDataPermission.mock.calls[0][0]).toMatch(/claiming to be DrSprinto/)

    appActions.requestDeviceDataPermission.mockClear()
    await request({ urlPath: '/raw', headers: appHeaders() })
    expect(appActions.requestDeviceDataPermission).not.toHaveBeenCalled()
  })

  test('/scan counts a program that sends only the app Origin as remote: it is rate limited, the app is not', async () => {
    // react-scripts resets mock implementations before every test
    kmd.mockResolvedValue({})
    graphql.mockResolvedValue({ data: {} })
    const scan = (headers) => request({ method: 'POST', urlPath: '/scan', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify({ query: '{ device { id } }' }) })
    const statuses = async (headers) => {
      const out = []
      for (let i = 0; i < 12; i++) out.push((await scan(headers)).status)
      return out
    }

    expect(await statuses({ Origin: APP })).toContain(429)
    expect(await statuses(appHeaders())).not.toContain(429)
  })

  test('a program claiming to be the app cannot listen on the socket', async () => {
    const spoofed = await connect(APP)
    expect(spoofed.connected).toBe(false)

    const real = await connect(APP, appHeaders())
    expect(real.connected).toBe(true)
    real.socket.terminate()
  })
})
