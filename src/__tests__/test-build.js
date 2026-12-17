// A simple test to verify a visible window is opened with a title
const { chromium } = require('playwright-core')
const { spawn } = require('child_process')
const os = require('os')
const yaml = require('js-yaml')
const fs = require('fs')
const path = require('path')
const assert = require('assert')
const pkg = require('../../package.json')

const configHandle = fs.readFileSync(path.resolve(__dirname, '../practices/config.yaml'), 'utf8')
const config = yaml.load(configHandle)

const policyHandle = fs.readFileSync(path.resolve(__dirname, '../__tests__/policy-test.yaml'), 'utf8')
const policy = yaml.load(policyHandle)

policy.stethoscopeVersion = `>=${pkg.version}`

// electron-builder only suffixes the output dir with the arch for non-x64 builds
const archSuffix = process.arch === 'x64' ? '' : `-${process.arch}`
const paths = {
  darwin: `dist/mac${archSuffix}/${pkg.name}.app/Contents/MacOS/${pkg.name}`,
  win32: `dist/win${archSuffix}-unpacked/${pkg.name}.exe`,
  linux: `dist/linux${archSuffix}-unpacked/${pkg.name.toLowerCase()}`
}
const executablePath = path.resolve(__dirname, '../..', paths[process.platform])

// a cross-platform build (e.g. build:linux on macOS) can't be launched on this host
if (!fs.existsSync(executablePath)) {
  const hostPrefix = { darwin: 'mac', win32: 'win', linux: 'linux' }[process.platform]
  const builds = fs.existsSync('dist')
    ? fs.readdirSync('dist').filter(f => /^(mac|win|linux)(-|$)/.test(f))
    : []
  if (builds.length && !builds.some(f => f.startsWith(hostPrefix))) {
    console.log(`Skipping smoke test: dist only has ${builds.join(', ')}, which can't run on ${process.platform}-${process.arch}`)
    process.exit(0)
  }
}

const appName = fs.readFileSync(path.resolve(__dirname, '../../.env'), 'utf8')
  .match(/^REACT_APP_NAME=(.*)$/m)[1].trim()

let child
let browser
const DEBUG_PORT = 9339

// DevicePolicy.osVersion is a list of named brackets, the yaml is keyed by platform
policy.osVersion = {
  platforms: Object.entries(policy.osVersion).map(([name, bracket]) => ({ name, ...bracket }))
}

const VALIDATE_DEVICE = `query ValidateDevice($policy: DevicePolicy!) {
  policy {
    validate(policy: $policy) {
      status
      osVersion
      diskEncryption
      screenLock
      screenIdle
      antivirus
      stethoscopeVersion
    }
  }
  device {
    deviceId
    deviceName
    platform
    platformName
    osVersion
    osName
    hardwareModel
    hardwareSerial
    stethoscopeVersion
    security(policy: $policy) {
      diskEncryption
      screenLock
      screenIdle
    }
  }
}`

// resolves to the graphql response, or false if the request was rejected or errored
async function scan (origin, window) {
  try {
    if (window) {
      // the app page itself: the main process adds the per-launch secret
      return await window.evaluate(async ({ query, variables }) => {
        const res = await fetch('http://127.0.0.1:37370/graphql', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ query, variables })
        })
        if (!res.ok) return false
        const response = await res.json()
        return response.errors ? false : response
      }, { query: VALIDATE_DEVICE, variables: { policy } })
    }
    const res = await fetch('http://127.0.0.1:37370/graphql', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: origin },
      body: JSON.stringify({ query: VALIDATE_DEVICE, variables: { policy } }),
      signal: AbortSignal.timeout(10000)
    })
    if (!res.ok) return false
    const response = await res.json()
    return response.errors ? false : response
  } catch (e) {
    return false
  }
}

function round (n) {
  return Math.round(n * 100) / 100
}

function standardDeviation (values) {
  const avg = average(values)
  const squareDiffs = values.map(value => {
    const diff = value - avg
    return diff * diff
  })

  const avgSquareDiff = average(squareDiffs)

  return Math.sqrt(avgSquareDiff)
}

function average (data) {
  const sum = data.reduce((sum, value) => sum + value, 0)
  return sum / data.length
}

console.log('\n========================== STETHOSCOPE SMOKE TEST ==========================')

async function stop () {
  try { if (browser) await browser.close() } catch (e) {}
  if (child) child.kill()
}

async function main () {
  try {
    // the build turns off Node's inspector (an Electron fuse), so Playwright's
    // electron.launch can't attach; drive the page over the remote debugging port
    const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'drsprinto-smoke-'))
    // the packaged app refuses a debugging port unless this is set
    child = spawn(executablePath, ['testMode', `--remote-debugging-port=${DEBUG_PORT}`, `--user-data-dir=${userData}`], { stdio: 'ignore', env: { ...process.env, DRSPRINTO_ALLOW_DEBUG_PORT: '1' } })
    let window
    for (let i = 0; i < 60 && !window; i++) {
      await new Promise(resolve => setTimeout(resolve, 1000))
      try {
        browser = browser || await chromium.connectOverCDP(`http://127.0.0.1:${DEBUG_PORT}`)
        window = browser.contexts()[0] && browser.contexts()[0].pages()[0]
      } catch (e) { browser = null }
    }
    assert.ok(window, 'the app did not open a window')
    await window.waitForLoadState('domcontentloaded')

    console.log('\n============================ STANDALONE TESTS ============================\n')

    const isVisible = await window.evaluate(() => document.visibilityState === 'visible')
    assert.strict.equal(isVisible, true)
    console.log('✓', 'app is visible')

    const title = await window.title()
    assert.strict.equal(title, `${appName} (v${pkg.version})`)
    console.log('✓', 'correct version in title')

    const targets = await (await fetch(`http://127.0.0.1:${DEBUG_PORT}/json`)).json()
    assert.strict.equal(targets.some(t => /devtools/i.test(t.url)), false)
    console.log('✓', 'dev tools are closed')

    // a device connected to Sprinto shows the Scan button; one that isn't
    // (a fresh build machine) shows the connect screen. Either means the app
    // loaded its policy and rendered
    const mainScreen = window.getByRole('button', { name: /^(Scan|Share device info)$/ }).first()
    await mainScreen.waitFor({ timeout: 30000 })
    const connected = (await mainScreen.innerText()).trim() === 'Scan'
    console.log('✓', connected ? 'app scan successful' : 'app loaded (device not connected to Sprinto, showing the connect screen)')

    // the app's CSP blocks inline <script> tags but allows eval
    await window.evaluate(require('axe-core').source)
    const { violations } = await window.evaluate(() => window.axe.run())
    violations.forEach(v => console.log(`  [${v.impact}] ${v.id}: ${v.help} (${v.nodes.length})`))
    // only critical violations fail the build, the rest are reported above
    const critical = violations.filter(v => v.impact === 'critical')
    assert.strict.equal(critical.length, 0, `${critical.length} critical accessibility violation(s)`)
    console.log('✓', 'app passes accessibility audit')

    console.log('\n============================ REMOTE SCANNING ============================\n')

    // a program that only copies the app's Origin is not the app: it is held
    // on a consent prompt, so it is not run here. The page is the trusted caller
    const response = await scan(null, window)
    assert.ok(response, "scan from the app's own page failed")
    {
      const timing = Math.round(response.extensions.timing.total / 1000 * 100) / 100
      console.log('✓', `[Remote:Application]\tscan from the app page successful\t${`${timing} seconds`}`)
    }

    assert.strict.equal(await scan('https://malicious.ru'), false, "scan from untrusted 'https://malicious.ru' succeeded")
    {
      console.log('✓', '[Remote:Untrusted]\tscan from untrusted \'https://malicious.ru\' failed')
    }

    if (config.testHosts && Array.isArray(config.testHosts)) {
      for (const { url, label } of config.testHosts) {
        const response = await scan(url)
        if (response !== false) {
          const timing = Math.round(response.extensions.timing.total / 1000 * 100) / 100
          console.log('✓', `[Remote:${label}]\tscan from test URL '${url}' successful\t${`${timing} seconds`}`)
        } else {
          console.log('x', `${url} - ${label} failed`)
        }
      }
    }

    const LOAD = 30
    const timings = []

    console.log('\n============================ LOAD TESTS ============================\n')

    for (let i = 0; i < LOAD; i++) {
      const response = await scan(null, window)
      assert.ok(response, `load test scan ${i + 1} failed`)
      const timing = Math.round(response.extensions.timing.total / 1000 * 100) / 100
      timings.push(timing)
      console.log('✓', `[LOADTEST ${i + 1}]\tscan took ${timing} seconds`)
      // await sleep(.5)
    }

    timings.sort()

    const totalProcessingTime = timings.reduce((p, c) => p + parseFloat(c), 0)

    console.log('\n', '✓', 'load test passed\n')
    console.log(`Load timing (seconds) for ${LOAD} requests:\n`)

    console.log('\t', 'Average:\t', round(average(timings)))
    console.log('\t', 'SD:\t\t', round(standardDeviation(timings)))
    console.log('\t', 'Longest:\t', timings[timings.length - 1])
    console.log('\t', 'Shortest:\t', timings[0])
    console.log('\t', 'Total:\t\t', round(totalProcessingTime))

    console.log('\n', '✓', 'ALL TESTS PASSED!')

    await stop()
    process.exit(0)
  } catch (e) {
    console.error('X', 'Test failed', e.message)
    await stop()
    process.exit(1)
  }
}

main()
