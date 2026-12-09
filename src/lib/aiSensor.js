import { spawn } from 'child_process'
import net from 'net'
import path from 'path'
import readline from 'readline'
import _ from 'lodash'

const PROTOCOL_VERSION = 1
const REPLY_TIMEOUT_MILLISECONDS = 5000
const SCAN_WAIT_MILLISECONDS = 45000
const SCAN_POLL_MILLISECONDS = 1000

// The sensor holds no login: it listens on a private socket, and a missing or failing one never stops the app report.
export const sensorSocketPath = (appDataFolder) => path.join(appDataFolder, 'SprintoAISensor', 'sensor.sock')

const pause = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds))

const openSocket = (socketPath) => new Promise((resolve) => {
  const socket = net.connect(socketPath)
  socket.once('connect', () => resolve(socket))
  socket.once('error', () => resolve(null))
})

const withTimeout = (promise, description) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error(`sensor did not answer ${description}`)), REPLY_TIMEOUT_MILLISECONDS)
  promise.finally(() => clearTimeout(timer)).then(resolve, reject)
})

export async function connectToSensor (socketPath) {
  const socket = await openSocket(socketPath)
  if (!socket) {
    return null
  }
  socket.on('error', () => {})
  const replyLines = readline.createInterface({ input: socket })[Symbol.asyncIterator]()

  const ask = async (request) => {
    socket.write(JSON.stringify(request) + '\n')
    const { value: line, done: connectionClosed } = await withTimeout(replyLines.next(), request.type)
    if (connectionClosed) {
      throw new Error(`sensor closed the connection on ${request.type}`)
    }
    const reply = JSON.parse(line)
    if (!reply.ok) {
      throw new Error(`sensor refused ${request.type}: ${reply.error}`)
    }
    return reply
  }
  const close = () => socket.destroy()

  try {
    await ask({ type: 'hello', protocolVersion: PROTOCOL_VERSION })
  } catch (error) {
    close()
    throw error
  }
  return { ask, close }
}

// Without Sprinto's signed settings nothing is sent, and the sensor switches every policy off.
export const cortexPolicies = ({ settings, detectorSetToken } = {}) =>
  settings ? { cortex: { ...settings, detectorSetToken } } : {}

// Two scans per upload cycle keep a batch waiting; policies ride along, since configure replaces every setting.
export const scanningSettings = (uploadIntervalSeconds, policies) => ({
  enabled: true,
  scanIntervalMinutes: _.floor(uploadIntervalSeconds / 120),
  ...policies
})

// For an org whose policies apply but which has not opted in to installed-application discovery: no scans.
export const idleSettings = (policies) => ({ enabled: false, ...policies })

// The first scan starts when the sensor is switched on, so a batch may need a short wait.
async function takeBatch (sensor, uploadIntervalSeconds, policies) {
  await sensor.ask({ type: 'configure', settings: scanningSettings(uploadIntervalSeconds, policies) })
  const deadline = Date.now() + SCAN_WAIT_MILLISECONDS
  while (Date.now() < deadline) {
    const { batch } = await sensor.ask({ type: 'collect' })
    if (batch) {
      return batch
    }
    const { status } = await sensor.ask({ type: 'status' })
    if (!status.scanning) {
      return null
    }
    await pause(SCAN_POLL_MILLISECONDS)
  }
  return null
}

// Every app the sensor saw, AI tools and the rest, by name only: Sprinto decides which ones are AI.
const applicationsIn = (report) => {
  const names = _.map([...(report.tools || []), ...(report.unknownApps || [])], (found) => _.trim(_.get(found, 'name')))
  return _.map(_.uniq(_.compact(names)), (applicationName) => ({ applicationName }))
}

const NOTHING_COLLECTED = { applications: [], report: null, confirm: async () => {}, close: () => {} }

const connectOrWarn = (socketPath, log, warning) => connectToSensor(socketPath).catch((error) => {
  log.warn(warning, { err: error.message })
  return null
})

export async function collectFromSensor (socketPath, log, uploadIntervalSeconds, policies) {
  const sensor = await connectOrWarn(socketPath, log, 'aiSensor: nothing collected')
  if (!sensor) {
    return NOTHING_COLLECTED
  }
  try {
    const batch = await takeBatch(sensor, uploadIntervalSeconds, policies)
    if (!batch) {
      sensor.close()
      return NOTHING_COLLECTED
    }
    return {
      applications: batch.report ? applicationsIn(batch.report) : [],
      report: batch.report || null,
      confirm: () => sensor.ask({ type: 'confirm', batchId: batch.id }),
      close: sensor.close
    }
  } catch (error) {
    log.warn('aiSensor: nothing collected', { err: error.message })
    sensor.close()
    return NOTHING_COLLECTED
  }
}

const NO_CORTEX_EVENTS = { appBlocks: [], prompts: [], confirm: async () => {}, close: () => {} }

// The sensor keeps the apps it stopped and the prompts sent until `confirm`, so confirm only after the upload succeeded.
export async function syncSensorPolicies (socketPath, log, settings) {
  const sensor = await connectOrWarn(socketPath, log, 'aiSensor: policies not synced')
  if (!sensor) {
    return NO_CORTEX_EVENTS
  }
  try {
    await sensor.ask({ type: 'configure', settings })
    const { cortexEvents = {} } = await sensor.ask({ type: 'collectCortexEvents' })
    const appBlocks = cortexEvents.appBlocks || []
    const prompts = cortexEvents.prompts || []
    const allEventIds = _.map([...appBlocks, ...prompts], 'id')
    return {
      appBlocks,
      prompts,
      // With no list, every event taken; with a list, only those, as one part of the upload goes through.
      confirm: (eventIds) => sensor.ask({ type: 'confirmCortexEvents', eventIds: eventIds || allEventIds }),
      close: sensor.close
    }
  } catch (error) {
    log.warn('aiSensor: policies not synced', { err: error.message })
    sensor.close()
    return NO_CORTEX_EVENTS
  }
}

const responseStatus = (error) => _.get(error, 'response.status')

// Sprinto refuses this device's token: it was revoked, or the person left. The sensor must stop.
export const isRefusedToken = (error) => [401, 403].includes(responseStatus(error))

// Sprinto takes at most 200 events in one report and refuses a large body, so a long spell offline goes up in parts.
const MOST_EVENTS_PER_UPLOAD = 200
const MOST_BYTES_PER_UPLOAD = 200 * 1024

const inParts = (events) => _.reduce(events, (parts, event) => {
  const last = _.last(parts)
  const bytes = Buffer.byteLength(JSON.stringify(event.event))
  if (last && last.events.length < MOST_EVENTS_PER_UPLOAD && last.bytes + bytes <= MOST_BYTES_PER_UPLOAD) {
    return [..._.initial(parts), { events: [...last.events, event], bytes: last.bytes + bytes }]
  }
  return [...parts, { events: [event], bytes }]
}, [])

const ofKind = (part, kind) => _.map(_.filter(part.events, { kind }), 'event')

// A part Sprinto refuses as invalid is dropped so it cannot hold back later events; any other failure stops the upload.
export async function uploadCortexEvents (sync, upload, log) {
  const events = [
    ..._.map(sync.appBlocks, (event) => ({ kind: 'appBlocks', event })),
    ..._.map(sync.prompts, (event) => ({ kind: 'prompts', event }))
  ]
  const send = async (parts) => {
    if (!parts.length) {
      return
    }
    const [part, ...rest] = parts
    try {
      await upload({ appBlocks: ofKind(part, 'appBlocks'), prompts: ofKind(part, 'prompts') })
    } catch (error) {
      if (![400, 413].includes(responseStatus(error))) {
        throw error
      }
      log.warn('aiSensor: Sprinto refused these events, dropping them', { count: part.events.length, status: responseStatus(error) })
    }
    await sync.confirm(_.map(part.events, 'event.id'))
    return send(rest)
  }
  return send(inParts(events))
}

const FIRST_RESTART_MILLISECONDS = 5000
const LONGEST_RESTART_MILLISECONDS = 5 * 60 * 1000
const STEADY_RUN_MILLISECONDS = 60 * 1000

// The sensor runs as this app's child, so macOS asks Accessibility for this app and not for a separate program.
export function keepSensor (options) {
  const { findSensor, log, trustAnyCaller, onStart } = options
  // Tests pass their own; the production minifier fails on defaults written in the parameter list.
  const spawnSensor = options.spawnSensor || spawn
  const setTimer = options.setTimer || setTimeout
  const clearTimer = options.clearTimer || clearTimeout
  const now = options.now || Date.now
  // `stops` counts stops, so a start that was finding a sensor when one came knows its find is stale.
  const state = { sensor: null, wanted: false, finding: false, restartTimer: null, restartDelay: FIRST_RESTART_MILLISECONDS, stops: 0 }

  // A sensor that ran for a while starts again soon; one that cannot be had or keeps failing waits twice as long each time.
  const tryAgain = (reason, ranForMilliseconds, start) => {
    const delay = ranForMilliseconds >= STEADY_RUN_MILLISECONDS ? FIRST_RESTART_MILLISECONDS : state.restartDelay
    state.restartDelay = _.min([delay * 2, LONGEST_RESTART_MILLISECONDS])
    log.warn('aiSensor: not running, trying again', { ...reason, inMilliseconds: delay })
    state.restartTimer = setTimer(start, delay)
  }

  const start = async () => {
    state.restartTimer = null
    state.finding = true
    const stopsBefore = state.stops
    // `findSensor` checks the sensor before every start; it may download one, and it throws when there is none.
    const found = await findSensor().then((binaryPath) => ({ binaryPath }), (error) => ({ error }))
    state.finding = false
    if (state.stops !== stopsBefore) {
      // Stopped while finding, maybe for another release: what was found is not run, and a newer wish starts afresh.
      if (state.wanted) {
        start()
      }
      return
    }
    if (!state.wanted) {
      return
    }
    if (found.error || !found.binaryPath) {
      tryAgain({ err: found.error ? found.error.message : 'no sensor to run' }, 0, start)
      return
    }

    const startedAt = now()
    const started = spawnSensor(found.binaryPath, ['run', ...(trustAnyCaller ? ['-trust-any-caller'] : [])], { stdio: ['ignore', 'ignore', 'pipe'] })
    state.sensor = started
    const ended = (reason) => {
      if (state.sensor !== started) {
        return
      }
      state.sensor = null
      if (state.wanted) {
        tryAgain(reason, now() - startedAt, start)
      }
    }
    started.stderr.on('data', (output) => log.info('aiSensor', { output: output.toString().trim() }))
    started.on('error', (error) => ended({ err: error.message }))
    started.on('exit', (code) => ended({ code }))
    // The sensor holds the org's policies in memory only, so every start is configured again.
    if (onStart) {
      onStart()
    }
  }

  const stop = () => {
    state.wanted = false
    state.stops += 1
    if (state.restartTimer) {
      clearTimer(state.restartTimer)
      state.restartTimer = null
    }
    if (state.sensor) {
      const stopping = state.sensor
      state.sensor = null
      stopping.kill()
    }
  }

  return {
    keep (shouldRun) {
      if (!shouldRun) {
        stop()
        return
      }
      state.wanted = true
      if (!state.sensor && !state.finding && !state.restartTimer) {
        start()
      }
    },
    stop,
    isRunning: () => Boolean(state.sensor)
  }
}
