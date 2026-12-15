/**
 * @jest-environment node
 */
import { startLocalApi, stopLocalApi } from './testUtils/localApiServer'

jest.mock('./constants', () => ({ PORT: 38995 }))
jest.mock('kmd-script/src', () => ({ compile: jest.fn(), setKmdEnv: jest.fn(), run: jest.fn(async () => ({})) }))
jest.mock('./lib/kmd', () => ({}))
jest.mock('./resolvers/', () => ({}))
jest.mock('@graphql-tools/schema', () => ({ makeExecutableSchema: jest.fn(() => ({})) }), { virtual: true })
jest.mock('graphql', () => ({ graphql: jest.fn() }))

const readyWithin = (server, ms) =>
  new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), ms)
    server.once('server:ready', () => { clearTimeout(timer); resolve(true) })
  })

// V8-2296 item 11: the app loads its page into a window when the server says
// "server:ready". A window created while the server was already up never heard
// it, and stayed blank.
describe('server:ready', () => {
  let server
  let appActions

  beforeAll(async () => {
    ({ server, appActions } = await startLocalApi())
    // the first start returns before the port is bound
    await new Promise((resolve) => (server.listening ? resolve() : server.once('listening', resolve)))
  })
  afterAll(() => stopLocalApi(server))

  test('is said again when the app asks for the server while it is already listening', async () => {
    const startServer = require('./server').default
    const again = await startServer({}, { info () {}, warn () {}, error () {}, debug () {} }, 'en-US', appActions)
    expect(again).toBe(server)
    expect(again.listening).toBe(true)
    // the caller attaches its listener only after the call returns
    expect(await readyWithin(again, 1000)).toBe(true)
  })

  test('each call says it once, so a window loads its page once', async () => {
    const startServer = require('./server').default
    const again = await startServer({}, { info () {}, warn () {}, error () {}, debug () {} }, 'en-US', appActions)
    let count = 0
    again.on('server:ready', () => count++)
    await new Promise((resolve) => setTimeout(resolve, 200))
    expect(count).toBe(1)
  })
})
