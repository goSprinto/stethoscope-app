/**
 * @jest-environment node
 */
import fs from 'fs'
import net from 'net'
import os from 'os'
import path from 'path'
import readline from 'readline'
import { EventEmitter } from 'events'
import { PassThrough } from 'stream'
import {
  collectFromSensor,
  cortexPolicies,
  idleSettings,
  isRefusedToken,
  keepSensor,
  scanningSettings,
  sensorSocketPath,
  syncSensorPolicies,
  uploadCortexEvents
} from './aiSensor'

const socketPath = path.join(os.tmpdir(), `ai-sensor-test-${process.pid}.sock`)
const quietLog = { warn: jest.fn() }
const UPLOAD_INTERVAL_SECONDS = 600

let fakeSensor = null
let requests = []

// Answers each request line with the next scripted reply for that request type.
const startFakeSensor = (repliesByType) => new Promise((resolve) => {
  requests = []
  fakeSensor = net.createServer((caller) => {
    readline.createInterface({ input: caller }).on('line', (line) => {
      const request = JSON.parse(line)
      requests.push(request)
      const scripted = repliesByType[request.type]
      const reply = Array.isArray(scripted) ? (scripted.length > 1 ? scripted.shift() : scripted[0]) : scripted
      caller.write(JSON.stringify(reply || { ok: true }) + '\n')
    })
  })
  fakeSensor.listen(socketPath, resolve)
})

afterEach(() => new Promise((resolve) => {
  quietLog.warn.mockClear()
  if (!fakeSensor) {
    return resolve()
  }
  fakeSensor.close(() => {
    fakeSensor = null
    fs.rmSync(socketPath, { force: true })
    resolve()
  })
}))

describe('collectFromSensor', () => {
  it('switches the sensor on, takes the batch and confirms it after the upload', async () => {
    const report = { tools: [{ name: 'Claude Code' }, { name: 'Cursor' }] }
    await startFakeSensor({ collect: { ok: true, batch: { id: 'batch-1', report } } })

    const findings = await collectFromSensor(socketPath, quietLog, UPLOAD_INTERVAL_SECONDS)
    expect(findings.applications).toEqual([{ applicationName: 'Claude Code' }, { applicationName: 'Cursor' }])
    expect(findings.report).toEqual({ ...report, mcpServers: [], plugins: [], skills: [], models: [] })
    expect(requests.map((request) => request.type)).toEqual(['hello', 'configure', 'collect'])
    expect(requests[1].settings).toEqual({ enabled: true, scanIntervalMinutes: 5 })

    await findings.confirm()
    findings.close()
    expect(requests[3]).toEqual({ type: 'confirm', batchId: 'batch-1' })
  })

  it('waits for the first scan to finish', async () => {
    await startFakeSensor({
      collect: [{ ok: true }, { ok: true, batch: { id: 'batch-2', report: { tools: [{ name: 'Ollama' }] } } }],
      status: { ok: true, status: { scanning: true } }
    })

    const findings = await collectFromSensor(socketPath, quietLog, UPLOAD_INTERVAL_SECONDS)
    findings.close()
    expect(findings.applications).toEqual([{ applicationName: 'Ollama' }])
  })

  // Fails when: apps that are not on the sensor's AI list never reach Sprinto, which decides what is AI.
  it('gives every app the sensor saw by name, once each', async () => {
    const report = {
      tools: [{ name: 'Cursor', domain: 'cursor.com' }, { name: ' Cursor ' }],
      unknownApps: [{ name: 'Notion', bundleId: 'notion.id' }, { name: '' }, null]
    }
    await startFakeSensor({ collect: { ok: true, batch: { id: 'batch-3', report } } })

    const findings = await collectFromSensor(socketPath, quietLog, UPLOAD_INTERVAL_SECONDS)
    findings.close()
    expect(findings.applications).toEqual([{ applicationName: 'Cursor' }, { applicationName: 'Notion' }])
  })

  // Fails when: a secret in an MCP server's address, arguments or env, or a signed-in email, goes to Sprinto, which never uses them.
  it('sends Sprinto only the fields it keeps, and an address without its login, query or fragment', async () => {
    const report = {
      platform: 'darwin',
      tools: [{ id: 'cursor', name: 'Cursor', accountEmail: 'person@example.com', hosts: ['api.cursor.com'] }],
      mcpServers: [
        {
          name: 'search',
          url: 'https://user:secret@mcp.example.com/v1/?api_key=secret#secret',
          ownerTool: 'cursor',
          command: 'npx',
          arguments: ['--token', 'secret'],
          environmentNames: ['SECRET_KEY']
        },
        { name: 'local', command: 'node', url: 'not an address' }
      ],
      skills: [{ name: 'review', ownerTool: 'claude-code', project: '/Users/person/secret' }],
      models: [{ name: 'llama3', runtime: 'ollama', sizeBytes: 1 }],
      hooks: [{ command: 'secret' }],
      unknownApps: [{ name: 'Notion', bundleId: 'notion.id' }]
    }
    await startFakeSensor({ collect: { ok: true, batch: { id: 'batch-4', report } } })

    const findings = await collectFromSensor(socketPath, quietLog, UPLOAD_INTERVAL_SECONDS)
    findings.close()
    expect(JSON.parse(JSON.stringify(findings.report))).toStrictEqual({
      tools: [{ id: 'cursor', name: 'Cursor' }],
      mcpServers: [{ name: 'search', url: 'https://mcp.example.com/v1/', ownerTool: 'cursor' }, { name: 'local' }],
      plugins: [],
      skills: [{ name: 'review', ownerTool: 'claude-code' }],
      models: [{ name: 'llama3', runtime: 'ollama' }]
    })
    expect(findings.applications).toEqual([{ applicationName: 'Cursor' }, { applicationName: 'Notion' }])
  })

  it('collects nothing when no scan is running and nothing waits', async () => {
    await startFakeSensor({ collect: { ok: true }, status: { ok: true, status: { scanning: false } } })

    const findings = await collectFromSensor(socketPath, quietLog, UPLOAD_INTERVAL_SECONDS)
    expect(findings.applications).toEqual([])
    expect(quietLog.warn).not.toHaveBeenCalled()
  })

  it('collects nothing, without failing, when no sensor is installed', async () => {
    const findings = await collectFromSensor(socketPath, quietLog, UPLOAD_INTERVAL_SECONDS)
    expect(findings.applications).toEqual([])
    await findings.confirm()
    expect(quietLog.warn).not.toHaveBeenCalled()
  })

  it('collects nothing and says why when the sensor refuses the caller', async () => {
    await startFakeSensor({ hello: { ok: false, error: 'caller is not signed as required' } })

    const findings = await collectFromSensor(socketPath, quietLog, UPLOAD_INTERVAL_SECONDS)
    expect(findings.applications).toEqual([])
    expect(quietLog.warn).toHaveBeenCalledWith('aiSensor: nothing collected', { err: 'sensor refused hello: caller is not signed as required' })
  })
})

const SETTINGS = {
  settingsToken: 'header.settings.signature',
  apps: [{ applicationName: 'ChatGPT', domain: 'chatgpt.com' }],
  promptApps: ['ChatGPT']
}
const CORTEX = { ...SETTINGS, detectorSetToken: 'header.set.signature' }

describe('cortexPolicies', () => {
  it("joins Sprinto's two answers into the sensor's cortex settings", () => {
    expect(cortexPolicies({ settings: SETTINGS, detectorSetToken: 'header.set.signature' })).toEqual({ cortex: CORTEX })
  })

  // Fails when: a device with no signed settings still tells the sensor to mask or block.
  it('sends no policy without the signed settings, even with a detector set', () => {
    expect(cortexPolicies({ detectorSetToken: 'header.set.signature' })).toEqual({})
    expect(cortexPolicies()).toEqual({})
  })

  it('still applies the settings when the detector set could not be fetched', () => {
    expect(cortexPolicies({ settings: SETTINGS })).toEqual({ cortex: { ...SETTINGS, detectorSetToken: undefined } })
  })
})

describe('the policies on every configure', () => {
  // Fails when: a configure without the policies reaches the sensor, which switches masking and blocking off.
  it('carries them beside the scan settings', async () => {
    const policies = { cortex: CORTEX }
    await startFakeSensor({ collect: { ok: true, batch: { id: 'batch-1', report: { tools: [] } } } })

    const findings = await collectFromSensor(socketPath, quietLog, UPLOAD_INTERVAL_SECONDS, policies)
    findings.close()

    const configures = requests.filter((request) => request.type === 'configure')
    expect(configures.map((request) => request.settings)).toEqual([{ enabled: true, scanIntervalMinutes: 5, cortex: CORTEX }])
    expect(scanningSettings(UPLOAD_INTERVAL_SECONDS, policies)).toEqual({ enabled: true, scanIntervalMinutes: 5, cortex: CORTEX })
  })
})

describe('syncSensorPolicies', () => {
  const BLOCK = { id: 'block-1', policyId: 'policy-1', domain: 'chatgpt.com', applicationName: 'ChatGPT' }
  const PROMPT = { id: 'prompt-1', domain: 'claude.ai', applicationName: 'Claude', content: 'my card is [CARD]' }

  it('hands the sensor its settings and takes the apps it stopped and the prompts sent', async () => {
    const settings = scanningSettings(UPLOAD_INTERVAL_SECONDS, { cortex: CORTEX })
    await startFakeSensor({ collectCortexEvents: { ok: true, cortexEvents: { appBlocks: [BLOCK], prompts: [PROMPT] } } })

    const sync = await syncSensorPolicies(socketPath, quietLog, settings)

    expect(requests.map((request) => request.type)).toEqual(['hello', 'configure', 'collectCortexEvents'])
    expect(requests[1].settings).toEqual(settings)
    expect(sync.appBlocks).toEqual([BLOCK])
    expect(sync.prompts).toEqual([PROMPT])
    sync.close()
  })

  // Fails when: the sensor drops events before the upload, or keeps them and sends them twice.
  it('confirms every event it took, and only when asked to', async () => {
    await startFakeSensor({ collectCortexEvents: { ok: true, cortexEvents: { appBlocks: [BLOCK], prompts: [PROMPT] } } })

    const sync = await syncSensorPolicies(socketPath, quietLog, scanningSettings(UPLOAD_INTERVAL_SECONDS, {}))
    expect(requests.some((request) => request.type === 'confirmCortexEvents')).toBe(false)

    await sync.confirm()
    sync.close()

    expect(requests[requests.length - 1]).toEqual({ type: 'confirmCortexEvents', eventIds: ['block-1', 'prompt-1'] })
  })

  it('takes nothing from a sensor with nothing waiting', async () => {
    await startFakeSensor({ collectCortexEvents: { ok: true, cortexEvents: { appBlocks: [], prompts: [] } } })

    const sync = await syncSensorPolicies(socketPath, quietLog, scanningSettings(UPLOAD_INTERVAL_SECONDS, {}))
    sync.close()

    expect(sync.appBlocks).toEqual([])
    expect(sync.prompts).toEqual([])
  })

  it('takes nothing, without failing, when no sensor is installed or it refuses the settings', async () => {
    const withoutSensor = await syncSensorPolicies(socketPath, quietLog, scanningSettings(UPLOAD_INTERVAL_SECONDS, {}))
    expect(withoutSensor.appBlocks).toEqual([])
    expect(withoutSensor.prompts).toEqual([])

    await startFakeSensor({ configure: { ok: false, error: 'cortex: the token is not a JWT' } })
    const refused = await syncSensorPolicies(socketPath, quietLog, scanningSettings(UPLOAD_INTERVAL_SECONDS, {}))

    expect(refused.prompts).toEqual([])
    expect(quietLog.warn).toHaveBeenCalledWith('aiSensor: policies not synced', { err: 'sensor refused configure: cortex: the token is not a JWT' })
  })
})

describe('uploadCortexEvents', () => {
  const block = (number) => ({ id: `block-${number}`, policyId: 'policy-1', domain: 'chatgpt.com', applicationName: 'ChatGPT' })
  const prompt = (number, content) => ({ id: `prompt-${number}`, domain: 'claude.ai', applicationName: 'Claude', content })
  const range = (count) => [...Array(count).keys()]
  const httpError = (status) => Object.assign(new Error(`HTTP error ${status}`), { response: { status } })
  const waiting = (appBlocks, prompts) => ({ appBlocks, prompts, confirm: jest.fn(async () => {}) })

  // Fails when: a device with more than Sprinto takes in one report never gets any event through.
  it('sends at most 200 events at a time and confirms each part once Sprinto has it', async () => {
    const sync = waiting(range(250).map(block), [prompt(1, 'hi')])
    const upload = jest.fn(async () => {})

    await uploadCortexEvents(sync, upload, quietLog)

    expect(upload.mock.calls.map(([part]) => part.appBlocks.length + part.prompts.length)).toEqual([200, 51])
    expect(upload.mock.calls[1][0].prompts).toEqual([prompt(1, 'hi')])
    expect(sync.confirm.mock.calls.map(([eventIds]) => eventIds.length)).toEqual([200, 51])
    expect(sync.confirm.mock.calls[1][0]).toContain('prompt-1')
  })

  it('keeps each part well under the size Sprinto accepts', async () => {
    const sync = waiting([], range(100).map((number) => prompt(number, 'x'.repeat(4000))))
    const upload = jest.fn(async () => {})

    await uploadCortexEvents(sync, upload, quietLog)

    expect(upload.mock.calls.length).toBeGreaterThan(1)
    upload.mock.calls.forEach(([part]) => expect(Buffer.byteLength(JSON.stringify(part))).toBeLessThan(300 * 1024))
  })

  // Fails when: one event Sprinto refuses holds back every later event from the device.
  it('drops a part Sprinto refuses and goes on with the rest', async () => {
    const sync = waiting(range(201).map(block), [])
    const upload = jest.fn().mockRejectedValueOnce(httpError(400)).mockResolvedValue()

    await uploadCortexEvents(sync, upload, quietLog)

    expect(sync.confirm).toHaveBeenCalledTimes(2)
    expect(quietLog.warn).toHaveBeenCalledWith('aiSensor: Sprinto refused these events, dropping them', { count: 200, status: 400 })
  })

  // Fails when: events are lost because Sprinto could not be reached.
  it('confirms nothing more and fails when Sprinto cannot take them now', async () => {
    const sync = waiting(range(201).map(block), [])
    const upload = jest.fn().mockResolvedValueOnce().mockRejectedValueOnce(httpError(503))

    await expect(uploadCortexEvents(sync, upload, quietLog)).rejects.toThrow('HTTP error 503')

    expect(sync.confirm).toHaveBeenCalledTimes(1)
  })

  it('sends nothing when nothing waits', async () => {
    const upload = jest.fn()

    await uploadCortexEvents(waiting([], []), upload, quietLog)

    expect(upload).not.toHaveBeenCalled()
  })
})

describe('isRefusedToken', () => {
  it('is true only when Sprinto refuses the device', () => {
    const withStatus = (status) => ({ response: { status } })

    expect([401, 403].map((status) => isRefusedToken(withStatus(status)))).toEqual([true, true])
    expect([400, 500, 503].map((status) => isRefusedToken(withStatus(status)))).toEqual([false, false, false])
    expect(isRefusedToken(new Error('Request timeout'))).toBe(false)
  })
})

describe('idleSettings', () => {
  // Fails when: an org on the plan but without discovery gets its devices scanned.
  it('carries the policies and switches scanning off', () => {
    expect(idleSettings({ cortex: CORTEX })).toEqual({ enabled: false, cortex: CORTEX })
  })
})

describe('keepSensor', () => {
  const SENSOR_PATH = '/user-data/ai-sensor/0.1.0/sprinto-ai-sensor-darwin-universal'
  // Lets a start that waits on findSensor run to its end.
  const settled = () => new Promise((resolve) => setImmediate(resolve))

  // A sensor process that tests end by hand, and timers that tests fire by hand.
  const laptop = () => {
    const spawned = []
    const timers = []
    const clock = { now: 0 }
    const spawnSensor = jest.fn((binaryPath, args) => {
      const sensor = new EventEmitter()
      sensor.stderr = new EventEmitter()
      sensor.stdout = new PassThrough()
      sensor.kill = jest.fn()
      sensor.args = args
      spawned.push(sensor)
      return sensor
    })
    const setTimer = jest.fn((run, delay) => {
      const timer = { run, delay, cleared: false }
      timers.push(timer)
      return timer
    })
    const clearTimer = jest.fn((timer) => { timer.cleared = true })
    const findSensor = jest.fn(async () => SENSOR_PATH)
    const keeper = (options = {}) => keepSensor({
      findSensor,
      log: { info: jest.fn(), warn: jest.fn() },
      spawnSensor,
      setTimer,
      clearTimer,
      now: () => clock.now,
      ...options
    })
    return { spawned, timers, clock, spawnSensor, findSensor, keeper }
  }

  it('hands each notice line the sensor writes to onNotice, and skips any other line', async () => {
    const { spawned, keeper } = laptop()
    const onNotice = jest.fn()
    keeper({ onNotice }).keep(true)
    await settled()

    spawned[0].stdout.write('{"notice":"Masked 1 sensitive item(s) in what you pasted."}\n')
    spawned[0].stdout.write('not a notice\n{"other":1}\n')
    await settled()

    expect(onNotice.mock.calls).toEqual([['Masked 1 sensitive item(s) in what you pasted.']])
  })

  it('starts the sensor it was handed once it is wanted, and only once', async () => {
    const { spawned, spawnSensor, keeper } = laptop()
    const sensor = keeper()

    sensor.keep(true)
    sensor.keep(true)
    await settled()

    expect(spawnSensor).toHaveBeenCalledTimes(1)
    expect(spawnSensor).toHaveBeenCalledWith(SENSOR_PATH, ['run'], expect.anything())
    expect(spawned).toHaveLength(1)
    expect(sensor.isRunning()).toBe(true)
  })

  // Fails when: a released app starts the sensor without the check that only Dr. Sprinto may talk to it.
  it('skips the caller check only when told to, as a development run does', async () => {
    const { spawned, keeper } = laptop()

    keeper({ trustAnyCaller: true }).keep(true)
    await settled()

    expect(spawned[0].args).toEqual(['run', '-trust-any-caller'])
  })

  it('stops the sensor when it is no longer wanted, and does not start it again', async () => {
    const { spawned, timers, keeper } = laptop()
    const sensor = keeper()
    sensor.keep(true)
    await settled()

    sensor.keep(false)
    spawned[0].emit('exit', null)

    expect(spawned[0].kill).toHaveBeenCalledTimes(1)
    expect(sensor.isRunning()).toBe(false)
    expect(timers).toHaveLength(0)
  })

  // Fails when: a sensor swapped on disk between two starts runs without being checked.
  it('asks for a checked sensor again before every restart', async () => {
    const { spawned, timers, findSensor, keeper } = laptop()
    const sensor = keeper()
    sensor.keep(true)
    await settled()

    spawned[0].emit('exit', 1)
    timers[0].run()
    await settled()

    expect(findSensor).toHaveBeenCalledTimes(2)
    expect(spawned).toHaveLength(2)
  })

  // Fails when: a crashed sensor leaves the org's policies unenforced until the app is restarted.
  it('starts a sensor again when it stops on its own, waiting longer each time it fails at once', async () => {
    const { spawned, timers, keeper } = laptop()
    const sensor = keeper()
    sensor.keep(true)
    await settled()

    spawned[0].emit('exit', 1)
    expect(sensor.isRunning()).toBe(false)
    timers[0].run()
    await settled()
    spawned[1].emit('exit', 1)
    timers[1].run()
    await settled()
    spawned[2].emit('exit', 1)

    expect(timers.map((timer) => timer.delay)).toEqual([5000, 10000, 20000])
  })

  it('never waits longer than five minutes, and goes back to a short wait after a steady run', async () => {
    const { spawned, timers, clock, keeper } = laptop()
    const sensor = keeper()
    sensor.keep(true)
    await settled()
    for (let failures = 0; failures < 10; failures += 1) {
      spawned[spawned.length - 1].emit('exit', 1)
      timers[timers.length - 1].run()
      await settled()
    }
    expect(timers[timers.length - 1].delay).toBe(5 * 60 * 1000)

    clock.now += 60 * 1000
    spawned[spawned.length - 1].emit('exit', 1)

    expect(timers[timers.length - 1].delay).toBe(5000)
  })

  // Fails when: a download that failed once is never tried again, or a sensor that failed its checks is run anyway.
  it('runs nothing and tries again later when no checked sensor can be had', async () => {
    const { timers, spawnSensor, keeper } = laptop()
    const findSensor = jest.fn()
      .mockRejectedValueOnce(new Error('the release manifest is not signed by Sprinto'))
      .mockResolvedValue(SENSOR_PATH)
    const log = { info: jest.fn(), warn: jest.fn() }
    const sensor = keeper({ findSensor, log })

    sensor.keep(true)
    await settled()

    expect(spawnSensor).not.toHaveBeenCalled()
    expect(sensor.isRunning()).toBe(false)
    expect(log.warn).toHaveBeenCalledWith('aiSensor: not running, trying again', { err: 'the release manifest is not signed by Sprinto', inMilliseconds: 5000 })

    timers[0].run()
    await settled()

    expect(spawnSensor).toHaveBeenCalledTimes(1)
  })

  it('does not start a sensor that was found after it stopped being wanted', async () => {
    const { spawnSensor, timers, keeper } = laptop()
    const sensor = keeper()

    sensor.keep(true)
    sensor.keep(false)
    await settled()

    expect(spawnSensor).not.toHaveBeenCalled()
    expect(timers).toHaveLength(0)
  })

  // Fails when: a release Sprinto replaced while the old one was downloading is the one that runs.
  it('runs the newer release when it is asked for while the older one is still being found', async () => {
    const { spawnSensor, keeper } = laptop()
    let finishFirstFind = null
    const findSensor = jest.fn()
      .mockImplementationOnce(() => new Promise((resolve) => { finishFirstFind = resolve }))
      .mockResolvedValue('/user-data/ai-sensor/0.2.0/sensor')
    const sensor = keeper({ findSensor })

    sensor.keep(true)
    sensor.stop()
    sensor.keep(true)
    finishFirstFind('/user-data/ai-sensor/0.1.0/sensor')
    await settled()
    await settled()

    expect(spawnSensor.mock.calls.map(([binaryPath]) => binaryPath)).toEqual(['/user-data/ai-sensor/0.2.0/sensor'])
  })

  it('starts again when the sensor could not be started at all', async () => {
    const { spawned, timers, keeper } = laptop()
    const sensor = keeper()
    sensor.keep(true)
    await settled()

    spawned[0].emit('error', new Error('spawn EACCES'))
    spawned[0].emit('exit', null)

    expect(timers).toHaveLength(1)
    expect(sensor.isRunning()).toBe(false)
  })

  // Fails when: a restarted sensor enforces nothing until the next five-minute sync.
  it('says so on every start, the first and each one after a stop', async () => {
    const { spawned, timers, keeper } = laptop()
    const onStart = jest.fn()
    const sensor = keeper({ onStart })

    sensor.keep(true)
    await settled()
    expect(onStart).toHaveBeenCalledTimes(1)

    spawned[0].emit('exit', 1)
    timers[0].run()
    await settled()

    expect(onStart).toHaveBeenCalledTimes(2)
  })

  it('drops a waiting restart when the sensor is stopped', async () => {
    const { spawned, timers, spawnSensor, keeper } = laptop()
    const sensor = keeper()
    sensor.keep(true)
    await settled()
    spawned[0].emit('exit', 1)

    sensor.stop()

    expect(timers[0].cleared).toBe(true)
    expect(spawnSensor).toHaveBeenCalledTimes(1)
  })
})

describe('sensorSocketPath', () => {
  // Fails when: Dr. Sprinto looks for the sensor at a path the Windows sensor never listens on.
  it('names the same per-user pipe as the sensor on Windows', () => {
    expect(sensorSocketPath('C:\\Users\\ana\\AppData\\Roaming', 'win32', 'ana')).toBe('\\\\.\\pipe\\SprintoAISensor-ana')
  })

  it('keeps the socket in the settings folder elsewhere', () => {
    expect(sensorSocketPath('/Users/ana/Library/Application Support', 'darwin', 'ana')).toBe('/Users/ana/Library/Application Support/SprintoAISensor/sensor.sock')
  })
})
