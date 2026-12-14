import { spawn } from 'child_process'
import net from 'net'
import os from 'os'
import path from 'path'
import readline from 'readline'

const PROTOCOL_VERSION = 1
const REPLY_TIMEOUT_MILLISECONDS = 5000
const SCAN_WAIT_MILLISECONDS = 45000
const SCAN_POLL_MILLISECONDS = 1000

/**
 * Talks to the AI sensor, a separate program that finds the AI tools on this device.
 *
 * The sensor listens on a private local socket and holds no login. This app switches it on or off,
 * takes what it found, and tells it once the upload reached Sprinto so it can drop that batch.
 * A missing or failing sensor never stops the existing application report.
 */
// On Windows a named pipe per user, named as the sensor names it; elsewhere a socket in the user's settings folder.
export const sensorSocketPath = (appDataFolder, platform = process.platform, userName) =>
  platform === 'win32' ? `\\\\.\\pipe\\SprintoAISensor-${userName || os.userInfo().username}` : path.join(appDataFolder, 'SprintoAISensor', 'sensor.sock')

const pause = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds))

const openSocket = (socketPath) => new Promise((resolve) => {
  const socket = net.connect(socketPath)
  socket.once('connect', () => resolve(socket))
  socket.once('error', () => resolve(null))
})

const withTimeout = (promise, description) => {
  let timer = null
  const timeout = new Promise((resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`sensor did not answer ${description}`)), REPLY_TIMEOUT_MILLISECONDS)
  })
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer))
}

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

// What Sprinto last answered becomes the sensor's `cortex` settings. Without the signed settings there is no policy to
// apply, so nothing is sent and the sensor switches every policy off.
export const cortexPolicies = ({ settings, detectorSetToken } = {}) =>
  settings ? { cortex: { ...settings, detectorSetToken } } : {}

// `policies` ride on every configure, since configure replaces all settings and a missing one switches it off.
// Two scans per upload cycle, so a fresh batch is always waiting when this app collects.
export const scanningSettings = (uploadIntervalSeconds, policies) => ({
  enabled: true,
  scanIntervalMinutes: Math.floor(uploadIntervalSeconds / 120),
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
  const names = [...(report.tools || []), ...(report.unknownApps || [])].map((found) => ((found && found.name) || '').trim())
  return [...new Set(names.filter(Boolean))].map((applicationName) => ({ applicationName }))
}

// The fields Sprinto keeps, so the rest of the report (an MCP server's command, arguments or env names, a signed-in email) stays on the device.
const FIELDS_SPRINTO_KEEPS = {
  tools: ['id', 'name'],
  mcpServers: ['name', 'url', 'version', 'ownerTool'],
  plugins: ['name', 'url', 'version', 'ownerTool'],
  skills: ['name', 'url', 'version', 'ownerTool'],
  models: ['name', 'url', 'version', 'runtime']
}

// Sprinto knows a remote MCP server by its host and path, so a login, a key in the query or a fragment never leaves.
const addressOf = (url) => {
  if (!URL.canParse(url)) {
    return undefined
  }
  const { protocol, host, pathname } = new URL(url)
  return `${protocol}//${host}${pathname}`
}

const keptFields = (entry, fields) =>
  Object.fromEntries(fields.filter((field) => field in entry).map((field) => [field, field === 'url' ? addressOf(entry[field]) : entry[field]]))

const inventoryIn = (report) =>
  Object.fromEntries(Object.entries(FIELDS_SPRINTO_KEEPS).map(([list, fields]) => [
    list,
    (report[list] || []).filter((entry) => entry && typeof entry === 'object').map((entry) => keptFields(entry, fields))
  ]))

const NOTHING_COLLECTED = { applications: [], report: null, confirm: async () => {}, close: () => {} }

export async function collectFromSensor (socketPath, log, uploadIntervalSeconds, policies) {
  let sensor = null
  try {
    sensor = await connectToSensor(socketPath)
    if (!sensor) {
      return NOTHING_COLLECTED
    }
    const batch = await takeBatch(sensor, uploadIntervalSeconds, policies)
    if (!batch) {
      sensor.close()
      return NOTHING_COLLECTED
    }
    const connectedSensor = sensor
    return {
      applications: batch.report ? applicationsIn(batch.report) : [],
      report: batch.report ? inventoryIn(batch.report) : null,
      confirm: () => connectedSensor.ask({ type: 'confirm', batchId: batch.id }),
      close: connectedSensor.close
    }
  } catch (error) {
    log.warn('aiSensor: nothing collected', { err: error.message })
    if (sensor) {
      sensor.close()
    }
    return NOTHING_COLLECTED
  }
}

const NO_CORTEX_EVENTS = { appBlocks: [], prompts: [], confirm: async () => {}, close: () => {} }

// Between scans: hands the sensor fresh settings and takes what the policies did since the last call, the apps it
// stopped and the prompts sent. The sensor keeps them until `confirm`, so call it only after the upload succeeded.
export async function syncSensorPolicies (socketPath, log, settings) {
  let sensor = null
  try {
    sensor = await connectToSensor(socketPath)
    if (!sensor) {
      return NO_CORTEX_EVENTS
    }
    await sensor.ask({ type: 'configure', settings })
    const { cortexEvents = {} } = await sensor.ask({ type: 'collectCortexEvents' })
    const appBlocks = cortexEvents.appBlocks || []
    const prompts = cortexEvents.prompts || []
    const allEventIds = [...appBlocks, ...prompts].map((event) => event.id)
    const connectedSensor = sensor
    return {
      appBlocks,
      prompts,
      // With no list, every event taken; with a list, only those, as one part of the upload goes through.
      confirm: (eventIds) => connectedSensor.ask({ type: 'confirmCortexEvents', eventIds: eventIds || allEventIds }),
      close: connectedSensor.close
    }
  } catch (error) {
    log.warn('aiSensor: policies not synced', { err: error.message })
    if (sensor) {
      sensor.close()
    }
    return NO_CORTEX_EVENTS
  }
}

const responseStatus = (error) => error && error.response && error.response.status

// Sprinto refuses this device's token: it was revoked, or the person left. The sensor must stop.
export const isRefusedToken = (error) => [401, 403].includes(responseStatus(error))

// Sprinto takes at most 200 events in one report and refuses a large body, so a long spell offline goes up in parts.
const MOST_EVENTS_PER_UPLOAD = 200
const MOST_BYTES_PER_UPLOAD = 200 * 1024

const inParts = (events) => events.reduce((parts, event) => {
  const last = parts[parts.length - 1]
  const bytes = Buffer.byteLength(JSON.stringify(event.event))
  if (last && last.events.length < MOST_EVENTS_PER_UPLOAD && last.bytes + bytes <= MOST_BYTES_PER_UPLOAD) {
    return [...parts.slice(0, -1), { events: [...last.events, event], bytes: last.bytes + bytes }]
  }
  return [...parts, { events: [event], bytes }]
}, [])

const ofKind = (part, kind) => part.events.filter((event) => event.kind === kind).map((event) => event.event)

/**
 * Sends what the policies did, part by part, and confirms each part to the sensor once Sprinto has it.
 *
 * A part Sprinto refuses as invalid is dropped, so it cannot hold back every later event. Any other failure stops the
 * upload with the rest unconfirmed, and the next sync sends it again.
 */
export async function uploadCortexEvents (sync, upload, log) {
  const events = [
    ...sync.appBlocks.map((event) => ({ kind: 'appBlocks', event })),
    ...sync.prompts.map((event) => ({ kind: 'prompts', event }))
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
    await sync.confirm(part.events.map((event) => event.event.id))
    return send(rest)
  }
  return send(inParts(events))
}

const FIRST_RESTART_MILLISECONDS = 5000
const LONGEST_RESTART_MILLISECONDS = 5 * 60 * 1000
const STEADY_RUN_MILLISECONDS = 60 * 1000

const noticeIn = (line) => {
  try {
    const { notice } = JSON.parse(line)
    return typeof notice === 'string' ? notice : null
  } catch (error) {
    return null
  }
}

/**
 * Runs the sensor as this app's child while it is wanted, and starts it again when it stops on its own.
 *
 * `findSensor` is asked before every start, the first and each restart, for the path of a sensor that passed its
 * checks; it may download one, and it throws when there is none. The sensor holds the org's policies in memory
 * only, so `onStart` is called on every start for this app to configure it again. As a child of this app, macOS
 * asks for Accessibility for this app and not for a separate program. The sensor shows no notice itself: it writes each
 * one as a `{"notice": "..."}` line on its output, and `onNotice` shows it, so the notice comes from this app on every OS.
 */
export function keepSensor (options) {
  const { findSensor, log, trustAnyCaller, onStart, onNotice } = options
  // Tests pass their own; the production minifier fails on defaults written in the parameter list.
  const spawnSensor = options.spawnSensor || spawn
  const setTimer = options.setTimer || setTimeout
  const clearTimer = options.clearTimer || clearTimeout
  const now = options.now || Date.now
  let sensor = null
  let wanted = false
  let finding = false
  let restartTimer = null
  let restartDelay = FIRST_RESTART_MILLISECONDS
  // Counts stops, so a start that was finding a sensor when one came knows its find is stale.
  let stops = 0

  // A sensor that ran for a while starts again soon; one that cannot be had or keeps failing waits twice as long each time.
  const tryAgain = (reason, ranForMilliseconds, start) => {
    const delay = ranForMilliseconds >= STEADY_RUN_MILLISECONDS ? FIRST_RESTART_MILLISECONDS : restartDelay
    restartDelay = Math.min(delay * 2, LONGEST_RESTART_MILLISECONDS)
    log.warn('aiSensor: not running, trying again', { ...reason, inMilliseconds: delay })
    restartTimer = setTimer(start, delay)
  }

  const start = async () => {
    restartTimer = null
    finding = true
    const stopsBefore = stops
    let binaryPath = null
    let findError = null
    try {
      binaryPath = await findSensor()
    } catch (error) {
      findError = error
    }
    finding = false
    if (stops !== stopsBefore) {
      // Stopped while finding, maybe for another release: what was found is not run, and a newer wish starts afresh.
      if (wanted) {
        start()
      }
      return
    }
    if (!wanted) {
      return
    }
    if (findError || !binaryPath) {
      tryAgain({ err: findError ? findError.message : 'no sensor to run' }, 0, start)
      return
    }

    const startedAt = now()
    const started = spawnSensor(binaryPath, ['run', ...(trustAnyCaller ? ['-trust-any-caller'] : [])], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    sensor = started
    const ended = (reason) => {
      if (sensor !== started) {
        return
      }
      sensor = null
      if (wanted) {
        tryAgain(reason, now() - startedAt, start)
      }
    }
    started.stderr.on('data', (output) => log.info('aiSensor', { output: output.toString().trim() }))
    readline.createInterface({ input: started.stdout }).on('line', (line) => {
      const notice = noticeIn(line)
      if (notice && onNotice) {
        onNotice(notice)
      }
    })
    started.on('error', (error) => ended({ err: error.message }))
    started.on('exit', (code) => ended({ code }))
    if (onStart) {
      onStart()
    }
  }

  const stop = () => {
    wanted = false
    stops += 1
    if (restartTimer) {
      clearTimer(restartTimer)
      restartTimer = null
    }
    if (sensor) {
      const stopping = sensor
      sensor = null
      stopping.kill()
    }
  }

  return {
    keep (shouldRun) {
      if (!shouldRun) {
        stop()
        return
      }
      wanted = true
      if (!sensor && !finding && !restartTimer) {
        start()
      }
    },
    stop,
    isRunning: () => Boolean(sensor)
  }
}
