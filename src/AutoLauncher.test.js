// Startup entries on Linux are files in ~/.config/autostart named after the entry,
// so the fake below keeps a set of entry names to stand in for that folder. Plain
// functions, not jest.fn, because this project's jest config resets mocks per test.
const mockEntries = new Set()
const mockStore = new Map()
const mockLaunchers = []

jest.mock('os', () => ({ platform: () => 'linux' }))
jest.mock('electron-store', () =>
  function FakeStore() {
    return {
      has: (key) => mockStore.has(key),
      get: (key) => mockStore.get(key),
      set: (key, value) => mockStore.set(key, value),
    }
  }
)
jest.mock('auto-launch', () =>
  function FakeAutoLaunch({ name }) {
    const launcher = {
      name,
      enableCalls: 0,
      isEnabled: async () => mockEntries.has(name),
      enable: async () => {
        launcher.enableCalls += 1
        mockEntries.add(name)
      },
      disable: async () => {
        mockEntries.delete(name)
      },
    }
    mockLaunchers.push(launcher)
    return launcher
  }
)

const AutoLauncher = require('./AutoLauncher').default

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

beforeEach(() => {
  mockEntries.clear()
  mockStore.clear()
  mockLaunchers.length = 0
})

describe('AutoLauncher on Linux', () => {
  it('uses the DrSprinto entry when no name is given, as the menu does', () => {
    new AutoLauncher({})
    expect(mockLaunchers.map((l) => l.name)).toEqual(['DrSprinto'])
  })

  it('turning startup off from the menu removes the entry the first-launch prompt made', async () => {
    const prompt = new AutoLauncher({}, 'DrSprinto')
    prompt.enable({})
    await flush()
    expect(mockEntries.has('DrSprinto')).toBe(true)

    new AutoLauncher({}).disable({})
    await flush()
    expect(mockEntries.size).toBe(0)
    expect(mockStore.get('autoLaunch')).toBe('false')
  })

  it('replaces a legacy Stethoscope entry with a DrSprinto entry when startup is on', async () => {
    mockEntries.add('Stethoscope')
    mockStore.set('autoLaunch', 'true')

    await new AutoLauncher({}, 'DrSprinto').syncLinuxEntry()

    expect([...mockEntries]).toEqual(['DrSprinto'])
  })

  it('removes a DrSprinto entry the old menu toggle could not remove when startup is off', async () => {
    mockEntries.add('DrSprinto')
    mockStore.set('autoLaunch', 'false')

    await new AutoLauncher({}, 'DrSprinto').syncLinuxEntry()

    expect(mockEntries.size).toBe(0)
  })

  it('re-writes the entry when startup is on, so it follows an AppImage renamed by an update', async () => {
    mockEntries.add('DrSprinto')
    mockStore.set('autoLaunch', 'true')
    const launcher = new AutoLauncher({}, 'DrSprinto')

    await launcher.syncLinuxEntry()

    expect(launcher.stethoscopeAutoLauncher.enableCalls).toBe(1)
  })

  it('leaves entries alone when the user has not chosen yet', async () => {
    mockEntries.add('DrSprinto')

    await new AutoLauncher({}, 'DrSprinto').syncLinuxEntry()

    expect([...mockEntries]).toEqual(['DrSprinto'])
  })
})
