/**
 * @jest-environment node
 */
import crypto from 'crypto'
import fs from 'fs'
import http from 'http'
import os from 'os'
import path from 'path'
import { downloadOver, installedSensor, isSensorVersion, readManifest, releaseTarget, removeInstalledSensors } from './aiSensorDownload'

const RELEASE_URL = 'https://releases.example/ai-sensor'
const SENSOR_NAME = 'sprinto-ai-sensor-darwin-universal'
const SENSOR_BYTES = Buffer.from('#!/bin/sh\necho the sensor\n')

const newKey = () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519')
  return { privateKey, publicKey: publicKey.export({ format: 'der', type: 'spki' }).toString('base64') }
}
const sprinto = newKey()
const sha256 = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex')

// A release folder as scripts/release.go in the sensor repository writes it.
const release = (options = {}) => {
  const version = options.version || '0.1.0'
  const sensorBytes = options.sensorBytes || SENSOR_BYTES
  const signer = options.signer || sprinto
  const manifest = Buffer.from(JSON.stringify({
    version,
    files: options.files || { darwin: { name: SENSOR_NAME, sha256: sha256(sensorBytes), size: sensorBytes.length } }
  }))
  return {
    'manifest.json': manifest,
    'manifest.json.sig': Buffer.from(crypto.sign(null, manifest, signer.privateKey).toString('base64')),
    [SENSOR_NAME]: sensorBytes
  }
}

let folder = null
beforeEach(() => { folder = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-sensor-')) })
afterEach(() => fs.rmSync(folder, { recursive: true, force: true }))

const published = (releases) => jest.fn(async (address) => {
  const [version, name] = address.slice(RELEASE_URL.length + 1).split('/')
  const file = releases[version] && releases[version][name]
  if (!file) {
    throw new Error(`404 ${address}`)
  }
  return file
})

const install = (download, overrides = {}) => installedSensor({
  folder,
  version: '0.1.0',
  releaseUrl: RELEASE_URL,
  publicKeys: [sprinto.publicKey],
  target: 'darwin',
  download,
  log: { warn: jest.fn() },
  ...overrides
})

describe('installedSensor', () => {
  it('downloads the release Sprinto named, checks it and leaves a sensor the user can run', async () => {
    const download = published({ '0.1.0': release() })

    const binaryPath = await install(download)

    expect(binaryPath).toBe(path.join(folder, '0.1.0', SENSOR_NAME))
    expect(fs.readFileSync(binaryPath)).toEqual(SENSOR_BYTES)
    expect(fs.statSync(binaryPath).mode & 0o100).toBe(0o100)
    expect(download.mock.calls.map(([address]) => address)).toEqual([
      `${RELEASE_URL}/0.1.0/manifest.json`,
      `${RELEASE_URL}/0.1.0/manifest.json.sig`,
      `${RELEASE_URL}/0.1.0/${SENSOR_NAME}`
    ])
  })

  it('never asks for more bytes than the manifest allows the sensor to be', async () => {
    const download = published({ '0.1.0': release() })

    await install(download)

    expect(download.mock.calls[2][1]).toBe(SENSOR_BYTES.length)
  })

  // Fails when: every start downloads again.
  it('runs the copy it holds without downloading', async () => {
    const firstPath = await install(published({ '0.1.0': release() }))
    const download = jest.fn()

    const binaryPath = await install(download)

    expect(download).not.toHaveBeenCalled()
    expect(binaryPath).toBe(firstPath)
  })

  // Fails when: a program swapped in for the sensor on disk is run.
  it('replaces a held copy whose bytes changed', async () => {
    const binaryPath = await install(published({ '0.1.0': release() }))
    fs.writeFileSync(binaryPath, 'something else')
    const download = published({ '0.1.0': release() })

    await install(download)

    expect(download).toHaveBeenCalledTimes(3)
    expect(fs.readFileSync(binaryPath)).toEqual(SENSOR_BYTES)
  })

  it.each([
    ['whose manifest someone else signed', release({ signer: newKey() }), 'not signed by Sprinto'],
    ['whose manifest is for another version', release({ version: '0.2.0' }), 'is for 0.2.0, not 0.1.0'],
    ['with no sensor for this kind of device', release({ files: { 'win32-x64': { name: 'sensor.exe', sha256: sha256(SENSOR_BYTES), size: 4 } } }), 'no sensor for darwin'],
    ['whose file name climbs out of its folder', release({ files: { darwin: { name: '../../sensor', sha256: sha256(SENSOR_BYTES), size: SENSOR_BYTES.length } } }), 'no sensor for darwin'],
    ['whose sensor is not the one its manifest describes', { ...release(), [SENSOR_NAME]: Buffer.from('#!/bin/sh\necho not sensor\n') }, 'does not match its manifest']
  ])('refuses a release %s, and leaves nothing to run', async (_name, files, message) => {
    await expect(install(published({ '0.1.0': files }))).rejects.toThrow(message)

    expect(fs.existsSync(path.join(folder, '0.1.0'))).toBe(false)
  })

  // Fails when: a manifest edited after signing is believed.
  it('refuses a manifest changed after it was signed', async () => {
    const files = release()
    files['manifest.json'] = Buffer.from(files['manifest.json'].toString().replace(sha256(SENSOR_BYTES), sha256(Buffer.from('other'))))

    await expect(install(published({ '0.1.0': files }))).rejects.toThrow('not signed by Sprinto')
  })

  it('refuses every release while the app trusts no release key', async () => {
    await expect(install(published({ '0.1.0': release() }), { publicKeys: [] })).rejects.toThrow('not signed by Sprinto')
  })

  it('without release keys, runs a release that has no signature, and still refuses a sensor its manifest does not name', async () => {
    const { 'manifest.json.sig': signature, ...unsigned } = release()
    const download = published({ '0.1.0': unsigned, '0.2.0': { ...release({ version: '0.2.0' }), [SENSOR_NAME]: Buffer.from('other') } })

    const binaryPath = await install(download, { publicKeys: null })

    expect(fs.readFileSync(binaryPath)).toEqual(SENSOR_BYTES)
    expect(await install(download, { publicKeys: null })).toBe(binaryPath)
    expect(download).toHaveBeenCalledTimes(2)
    await expect(install(download, { publicKeys: null, version: '0.2.0' })).rejects.toThrow('does not match its manifest')
  })

  it('removes the older release once a newer one is in place, and leaves other files alone', async () => {
    await install(published({ '0.1.0': release() }))
    fs.writeFileSync(path.join(folder, 'notes.txt'), 'kept')

    const binaryPath = await install(published({ '0.2.0': release({ version: '0.2.0' }) }), { version: '0.2.0' })

    expect(binaryPath).toBe(path.join(folder, '0.2.0', SENSOR_NAME))
    expect(fs.readdirSync(folder).sort()).toEqual(['0.2.0', 'notes.txt'])
  })

  // Fails when: a server answer can steer the app to another folder or address.
  it.each([undefined, null, '', '1.0', 'latest', '../0.1.0', '0.1.0/../../x', '0.1.0?x=1'])('downloads nothing for the version %p', async (version) => {
    const download = jest.fn()

    await expect(install(download, { version })).rejects.toThrow('no usable sensor version')

    expect(download).not.toHaveBeenCalled()
  })
})

describe('readManifest', () => {
  it('accepts a manifest signed by any one of the trusted keys', () => {
    const files = release()

    const file = readManifest(files['manifest.json'], files['manifest.json.sig'].toString(), [newKey().publicKey, sprinto.publicKey], '0.1.0', 'darwin')

    expect(file).toEqual({ name: SENSOR_NAME, sha256: sha256(SENSOR_BYTES), size: SENSOR_BYTES.length })
  })

  it('does not fail on a trusted key that is not a key', () => {
    const files = release()

    expect(() => readManifest(files['manifest.json'], files['manifest.json.sig'].toString(), ['not-a-key'], '0.1.0', 'darwin')).toThrow('not signed by Sprinto')
  })
})

describe('downloadOver', () => {
  it.each([
    ['http from a packaged app', false, 'http://static.sprinto.com/drsprinto/ai-sensor/0.1.0/manifest.json'],
    ['a file address', true, 'file:///tmp/manifest.json'],
    ['another scheme', false, 'ftp://static.sprinto.com/manifest.json']
  ])('refuses %s before any request is made', async (_name, allowsHttp, address) => {
    await expect(downloadOver(allowsHttp)(address, 1024)).rejects.toThrow('HTTPS only')
  })
})

describe('downloadOver, against a server on this machine', () => {
  let server = null
  let address = null
  beforeAll(() => new Promise((resolve) => {
    server = http.createServer((request, response) => {
      if (request.url === '/moved') {
        response.writeHead(302, { Location: '/sensor' })
        return response.end()
      }
      if (request.url === '/cut') {
        response.writeHead(200, { 'Content-Length': SENSOR_BYTES.length })
        response.write(SENSOR_BYTES.subarray(0, 5))
        return setTimeout(() => response.socket.destroy(), 20)
      }
      if (request.url !== '/sensor') {
        response.writeHead(404)
        return response.end()
      }
      response.end(SENSOR_BYTES)
    })
    server.listen(0, '127.0.0.1', () => {
      address = `http://127.0.0.1:${server.address().port}`
      resolve()
    })
  }))
  afterAll(() => new Promise((resolve) => server.close(resolve)))

  it('returns the bytes of a file within its limit', async () => {
    expect(await downloadOver(true)(`${address}/sensor`, SENSOR_BYTES.length)).toEqual(SENSOR_BYTES)
  })

  it('drops a file larger than it may be', async () => {
    await expect(downloadOver(true)(`${address}/sensor`, SENSOR_BYTES.length - 1)).rejects.toThrow('larger than')
  })

  it('refuses a missing file', async () => {
    await expect(downloadOver(true)(`${address}/absent`, 1024)).rejects.toThrow('answered 404')
  })

  // Fails when: a release address that redirects can send the app to another host.
  it('does not follow a redirect', async () => {
    await expect(downloadOver(true)(`${address}/moved`, 1024)).rejects.toThrow('answered 302')
  })

  // Fails when: a connection dropped halfway leaves the download waiting forever, so the sensor never starts.
  it('fails a download whose connection drops halfway', async () => {
    await expect(downloadOver(true)(`${address}/cut`, 1024)).rejects.toThrow('was cut short')
  })
})

describe('removeInstalledSensors', () => {
  // Fails when: a device keeps the sensor on disk after its org stops wanting it.
  it('deletes every release the device holds', async () => {
    await install(published({ '0.1.0': release() }))

    removeInstalledSensors(folder)

    expect(fs.existsSync(folder)).toBe(false)
  })

  it('does nothing when the device holds none', () => {
    fs.rmSync(folder, { recursive: true, force: true })

    expect(() => removeInstalledSensors(folder)).not.toThrow()
  })
})

describe('isSensorVersion and releaseTarget', () => {
  it('takes only three numbers with dots as a version', () => {
    expect(['0.1.0', '12.0.3'].every(isSensorVersion)).toBe(true)
    expect(['0.1', 'v0.1.0', '0.1.0-beta', ' 0.1.0', 1].some(isSensorVersion)).toBe(false)
  })

  it('names one release for both Mac chips and one per chip elsewhere', () => {
    expect(releaseTarget('darwin', 'arm64')).toBe('darwin')
    expect(releaseTarget('darwin', 'x64')).toBe('darwin')
    expect(releaseTarget('win32', 'x64')).toBe('win32-x64')
  })
})
