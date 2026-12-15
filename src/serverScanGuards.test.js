/**
 * @jest-environment node
 */
import { APP, appHeaders, ATTACKER, WEB_APP, createLocalApiClient, startLocalApi, stopLocalApi } from './testUtils/localApiServer'

jest.mock('./constants', () => ({ PORT: 38997 }))
jest.mock('kmd-script/src', () => ({ compile: jest.fn(), setKmdEnv: jest.fn(), run: jest.fn(async () => ({ device: { ok: true } })) }))
jest.mock('./lib/kmd', () => ({ __esModule: true, default: jest.fn() }))
jest.mock('./resolvers/', () => ({}))
jest.mock('@graphql-tools/schema', () => ({ makeExecutableSchema: jest.fn(() => ({})) }), { virtual: true })
jest.mock('graphql', () => ({ graphql: jest.fn() }))

const { graphql } = require('graphql')
const kmd = require('./lib/kmd').default
const { request } = createLocalApiClient(38997)

const scan = (origin, query) =>
  request({
    method: 'POST',
    urlPath: '/scan',
    headers: { 'Content-Type': 'application/json', ...(origin === APP ? appHeaders() : origin ? { Origin: origin } : {}) },
    body: JSON.stringify({ query })
  })

describe('the /scan route of the agent', () => {
  let server

  beforeAll(async () => {
    ({ server } = await startLocalApi())
  })

  afterAll(() => stopLocalApi(server))

  beforeEach(() => {
    // react-scripts resets mock implementations before every test
    kmd.mockResolvedValue({})
    graphql.mockReset()
    graphql.mockResolvedValue({ data: {} })
  })

  // V8-2600 / V8-2601: only the app and the regional app hosts may scan
  test.each([
    ['a sprinto.com subdomain that is not an app host', 'https://blog.sprinto.com'],
    ['a sprinto.in host', 'https://app.sprinto.in'],
    ['a look-alike host', ATTACKER],
    ['a local dev server', 'http://localhost:3000'],
    ['a local dev server by address', 'http://127.0.0.1:5000']
  ])('refuses %s', async (_label, origin) => {
    const response = await scan(origin, '{ device { id } }')

    expect(response.status).toBeGreaterThanOrEqual(400)
    expect(graphql).not.toHaveBeenCalled()
  })

  test.each([['the app', APP], ['a regional app host', WEB_APP]])('accepts %s', async (_label, origin) => {
    const response = await scan(origin, '{ device { id } }')

    expect(response.status).toBe(200)
    expect(graphql).toHaveBeenCalledTimes(1)
  })

  // V8-2296 item 10
  test.each(['{ __schema { types { name } } }', '{ __type(name: "Query") { name } }'])('still refuses introspection: %s', async (query) => {
    const response = await scan(APP, query)

    expect(response.status).toBe(400)
    expect(graphql).not.toHaveBeenCalled()
  })

  test('lets a query that selects __typename through', async () => {
    const response = await scan(APP, '{ device { __typename id } }')

    expect(response.status).toBe(200)
    expect(graphql).toHaveBeenCalledTimes(1)
  })
})
