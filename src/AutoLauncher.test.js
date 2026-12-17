// Runs the real auto-launch library against a temporary home folder: it names entries
// in its own way, which a stand-in for it would hide.
const fs = require('fs')
const os = require('os')
const path = require('path')

const mockStore = new Map()
jest.mock('electron-store', () =>
  function FakeStore () {
    return {
      has: (key) => mockStore.has(key),
      get: (key) => mockStore.get(key),
      set: (key, value) => mockStore.set(key, value)
    }
  }
)

const APPIMAGE_408 = '/home/staff/DrSprinto-4.0.8.AppImage'
const APPIMAGE_409 = '/home/staff/DrSprinto-4.0.9.AppImage'
const DEB_PROGRAM = '/opt/DrSprinto/drsprinto'

const realEnv = { HOME: process.env.HOME, APPIMAGE: process.env.APPIMAGE }
const realPlatform = process.platform
const realExecPath = process.execPath
let autostart
let AutoLauncher

const setProcess = (key, value) => Object.defineProperty(process, key, { value, configurable: true })

const runFrom = (programFile) => {
  if (programFile.endsWith('.AppImage')) {
    process.env.APPIMAGE = programFile
  } else {
    delete process.env.APPIMAGE
    setProcess('execPath', programFile)
  }
}

// what auto-launch 5.0.6 writes, under the name app 4.0.8 gets from it
const oldEntry = (programFile) => {
  const name = path.basename(programFile)
  fs.writeFileSync(
    path.join(autostart, `${name}.desktop`),
    `[Desktop Entry]\nType=Application\nName=${name}\nComment=${name}startup script\nExec=${programFile} --hidden\n`
  )
}

// the entry this version writes, as an earlier 4.0.9 run left it
const currentEntry = (programFile) => fs.writeFileSync(
  path.join(autostart, 'DrSprinto.desktop'),
  `[Desktop Entry]\nType=Application\nName=DrSprinto\nComment=DrSprintostartup script\nExec=${programFile} --hidden\n`
)

const entries = () => fs.readdirSync(autostart).sort()
const execLine = () => fs.readFileSync(path.join(autostart, 'DrSprinto.desktop'), 'utf8').match(/^Exec=.*$/m)[0]

const waitFor = async (check) => {
  for (let i = 0; i < 100 && !check(); i++) await new Promise((resolve) => setTimeout(resolve, 10))
  expect(check()).toBe(true)
}

beforeEach(() => {
  mockStore.clear()
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'drsprinto-autostart-'))
  autostart = path.join(home, '.config', 'autostart')
  fs.mkdirSync(autostart, { recursive: true })
  process.env.HOME = home
  setProcess('platform', 'linux')
  Object.defineProperty(process.versions, 'electron', { value: '44.0.0', configurable: true })
  jest.resetModules()
  jest.doMock('os', () => ({ ...jest.requireActual('os'), platform: () => 'linux', homedir: () => home }))
  AutoLauncher = require('./AutoLauncher').default
})

afterEach(() => {
  fs.rmSync(process.env.HOME, { recursive: true, force: true })
  setProcess('platform', realPlatform)
  setProcess('execPath', realExecPath)
  delete process.versions.electron
  for (const key of Object.keys(realEnv)) {
    if (realEnv[key] === undefined) delete process.env[key]
    else process.env[key] = realEnv[key]
  }
})

describe('AutoLauncher on Linux', () => {
  it.each([APPIMAGE_409, DEB_PROGRAM])('turns one DrSprinto entry on and off: %s', async (programFile) => {
    runFrom(programFile)
    new AutoLauncher({}, 'DrSprinto').enable({})
    await waitFor(() => entries().length === 1)
    expect(entries()).toEqual(['DrSprinto.desktop'])
    expect(execLine()).toBe(`Exec=${programFile} --hidden`)

    new AutoLauncher({}).disable({})
    await waitFor(() => entries().length === 0)
    expect(mockStore.get('autoLaunch')).toBe('false')
  })

  it.each([APPIMAGE_409, DEB_PROGRAM])('replaces the 4.0.8 entry after moving to %s', async (programFile) => {
    oldEntry(APPIMAGE_408)
    mockStore.set('autoLaunch', 'true')
    runFrom(programFile)

    await new AutoLauncher({}, 'DrSprinto').syncLinuxEntry()

    expect(entries()).toEqual(['DrSprinto.desktop'])
    expect(execLine()).toBe(`Exec=${programFile} --hidden`)
  })

  it('points an existing DrSprinto entry at the program file now running', async () => {
    currentEntry(APPIMAGE_408)
    mockStore.set('autoLaunch', 'true')
    runFrom(APPIMAGE_409)

    await new AutoLauncher({}, 'DrSprinto').syncLinuxEntry()

    expect(entries()).toEqual(['DrSprinto.desktop'])
    expect(execLine()).toBe(`Exec=${APPIMAGE_409} --hidden`)
  })

  it('still updates the entry when an old one cannot be read', async () => {
    fs.symlinkSync(path.join(autostart, 'missing'), path.join(autostart, 'drsprinto-broken.desktop'))
    oldEntry(APPIMAGE_408)
    mockStore.set('autoLaunch', 'true')
    runFrom(APPIMAGE_409)

    await new AutoLauncher({}, 'DrSprinto').syncLinuxEntry()

    expect(entries()).toEqual(['DrSprinto.desktop', 'drsprinto-broken.desktop'])
    expect(execLine()).toBe(`Exec=${APPIMAGE_409} --hidden`)
  })

  it('removes every entry of ours when startup is off', async () => {
    oldEntry(APPIMAGE_408)
    oldEntry(DEB_PROGRAM)
    mockStore.set('autoLaunch', 'false')
    runFrom(APPIMAGE_409)

    await new AutoLauncher({}, 'DrSprinto').syncLinuxEntry()

    expect(entries()).toEqual([])
  })

  it("keeps other programs' entries and one the user wrote", async () => {
    fs.writeFileSync(path.join(autostart, 'slack.desktop'), '[Desktop Entry]\nComment=slackstartup script\n')
    fs.writeFileSync(path.join(autostart, 'drsprinto-custom.desktop'), '[Desktop Entry]\nExec=/home/staff/run.sh\n')
    mockStore.set('autoLaunch', 'false')
    runFrom(APPIMAGE_409)

    await new AutoLauncher({}, 'DrSprinto').syncLinuxEntry()

    expect(entries()).toEqual(['drsprinto-custom.desktop', 'slack.desktop'])
  })

  it('keeps a DrSprinto.desktop the user wrote when startup is off', async () => {
    fs.writeFileSync(path.join(autostart, 'DrSprinto.desktop'), '[Desktop Entry]\nExec=/home/staff/run.sh\n')
    mockStore.set('autoLaunch', 'false')
    runFrom(APPIMAGE_409)

    await new AutoLauncher({}, 'DrSprinto').syncLinuxEntry()

    expect(entries()).toEqual(['DrSprinto.desktop'])
  })

  it('leaves entries alone when the user has not chosen yet', async () => {
    oldEntry(APPIMAGE_408)
    runFrom(APPIMAGE_409)

    await new AutoLauncher({}, 'DrSprinto').syncLinuxEntry()

    expect(entries()).toEqual(['DrSprinto-4.0.8.AppImage.desktop'])
  })

  it('copes with a home folder that has no autostart folder', async () => {
    fs.rmSync(autostart, { recursive: true })
    mockStore.set('autoLaunch', 'false')
    runFrom(APPIMAGE_409)

    await new AutoLauncher({}, 'DrSprinto').syncLinuxEntry()

    expect(fs.existsSync(autostart)).toBe(false)
  })
})
