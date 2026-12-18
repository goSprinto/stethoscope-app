import crypto from 'crypto'
import fs from 'fs'
import http from 'http'
import https from 'https'
import path from 'path'

/**
 * Gets the AI sensor onto this device when Sprinto asks for it, and proves it is Sprinto's before it may run.
 *
 * Sprinto only names a version. Where releases live and the keys that sign them are part of this app, so a
 * compromised or mistaken server cannot point the app at another program. A release is a folder holding the sensor,
 * a manifest with the sensor's hash, and Sprinto's signature over the manifest. Every check runs again before each
 * start, on the copy this device holds.
 */

const MANIFEST = 'manifest.json'
const SIGNATURE = 'manifest.json.sig'
const VERSION_PATTERN = /^\d+\.\d+\.\d+$/
const FILE_NAME_PATTERN = /^[A-Za-z0-9._-]+$/
const SHA256_PATTERN = /^[0-9a-f]{64}$/
const LARGEST_MANIFEST_BYTES = 64 * 1024
const LARGEST_SIGNATURE_BYTES = 1024
const LARGEST_SENSOR_BYTES = 200 * 1024 * 1024

// Where Sprinto publishes sensor releases. Part of the app, never taken from a server answer.
export const SENSOR_RELEASE_URL = 'https://static.sprinto.com/drsprinto/ai-sensor'

// The public halves of Sprinto's release signing keys (base64 SPKI), as scripts/release.go in the sensor repository
// prints them. None yet: until Sprinto creates its release key, no sensor can be installed outside a development run.
export const SPRINTO_RELEASE_KEYS = []

const DOWNLOAD_TIMEOUT_MILLISECONDS = 2 * 60 * 1000

// Releases come over HTTPS and from the release address itself, never from where a redirect points. A development
// run may read a folder served on this machine.
export const downloadOver = (allowsHttp) => (address, largestBytes) => new Promise((resolve, reject) => {
  const { protocol } = new URL(address)
  if (protocol !== 'https:' && !(allowsHttp && protocol === 'http:')) {
    reject(new Error('sensor releases are downloaded over HTTPS only'))
    return
  }
  // Refuses first and hangs up after, so an answer that ends in the same moment cannot still count.
  const refuse = (message) => {
    reject(new Error(message))
    request.destroy()
  }
  const request = (protocol === 'https:' ? https : http).get(address, { timeout: DOWNLOAD_TIMEOUT_MILLISECONDS }, (response) => {
    // Anything but the file itself is refused, a redirect included.
    if (response.statusCode !== 200) {
      refuse(`the release server answered ${response.statusCode} for ${address}`)
      return
    }
    const pieces = []
    let received = 0
    response.on('data', (piece) => {
      received += piece.length
      if (received > largestBytes) {
        refuse(`${address} is larger than the ${largestBytes} bytes it may be`)
        return
      }
      pieces.push(piece)
    })
    response.on('end', () => resolve(Buffer.concat(pieces)))
    response.on('error', (error) => refuse(`the download of ${address} was cut short: ${error.message}`))
    // A connection dropped halfway ends with neither 'end' nor an error, so the download would wait forever.
    response.on('close', () => {
      if (!response.complete) {
        refuse(`the download of ${address} was cut short`)
      }
    })
  })
  request.on('timeout', () => refuse(`the release server did not answer in time for ${address}`))
  request.on('error', reject)
})

// A version becomes a folder name and part of an address, so only digits and dots pass.
export const isSensorVersion = (version) => typeof version === 'string' && VERSION_PATTERN.test(version)

// The release a device runs: one binary for both Mac chips, one per chip elsewhere.
export const releaseTarget = (platform, architecture) => (platform === 'darwin' ? 'darwin' : `${platform}-${architecture}`)

const sha256 = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex')

const isSignedBy = (publicKey, manifestBytes, signature) => {
  try {
    const key = crypto.createPublicKey({ key: Buffer.from(publicKey, 'base64'), format: 'der', type: 'spki' })
    return crypto.verify(null, manifestBytes, key, signature)
  } catch (error) {
    return false
  }
}

// The manifest counts only when one of Sprinto's release keys signed exactly these bytes, and it is read only after.
// publicKeys null takes a manifest no key signed: only the build for testing unsigned sensors passes it.
export function readManifest (manifestBytes, signatureText, publicKeys, version, target) {
  const signature = Buffer.from(String(signatureText).trim(), 'base64')
  if (publicKeys !== null && !publicKeys.some((publicKey) => isSignedBy(publicKey, manifestBytes, signature))) {
    throw new Error('the release manifest is not signed by Sprinto')
  }
  const manifest = JSON.parse(manifestBytes.toString('utf8'))
  // A signed manifest of another release must not stand in for this one.
  if (manifest.version !== version) {
    throw new Error(`the release manifest is for ${manifest.version}, not ${version}`)
  }
  const file = manifest.files && manifest.files[target]
  const isUsable = file && FILE_NAME_PATTERN.test(file.name) && SHA256_PATTERN.test(file.sha256) &&
    Number.isInteger(file.size) && file.size > 0 && file.size <= LARGEST_SENSOR_BYTES
  if (!isUsable) {
    throw new Error(`the release has no sensor for ${target}`)
  }
  return file
}

// The copy this device holds, checked again from its files alone. Null when there is none or it no longer checks out.
function heldSensor (home, options) {
  const { version, publicKeys, target, log } = options
  try {
    const file = readManifest(fs.readFileSync(path.join(home, MANIFEST)), fs.readFileSync(path.join(home, SIGNATURE), 'utf8'), publicKeys, version, target)
    const binaryPath = path.join(home, file.name)
    if (sha256(fs.readFileSync(binaryPath)) !== file.sha256) {
      throw new Error('the sensor on this device does not match its manifest')
    }
    return binaryPath
  } catch (error) {
    if (error.code !== 'ENOENT') {
      log.warn('aiSensor: the held copy was refused', { version, err: error.message })
    }
    return null
  }
}

const removeOtherVersions = (folder, version) => {
  fs.readdirSync(folder)
    .filter((name) => name !== version && isSensorVersion(name))
    .forEach((name) => fs.rmSync(path.join(folder, name), { recursive: true, force: true }))
}

// Once the sensor is not wanted, no copy of it stays on the device.
export const removeInstalledSensors = (folder) => fs.rmSync(folder, { recursive: true, force: true })

/**
 * Returns the path of a sensor that passed every check, downloading the release first when this device does not
 * hold it. Throws when no such sensor can be had, and leaves nothing runnable behind.
 */
export async function installedSensor (options) {
  const { folder, version, releaseUrl, publicKeys, target, download } = options
  if (!isSensorVersion(version)) {
    throw new Error('Sprinto named no usable sensor version')
  }
  const home = path.join(folder, version)
  const held = heldSensor(home, options)
  if (held) {
    return held
  }

  const release = `${String(releaseUrl).replace(/\/+$/, '')}/${version}`
  const manifestBytes = await download(`${release}/${MANIFEST}`, LARGEST_MANIFEST_BYTES)
  const signatureText = publicKeys === null ? '' : (await download(`${release}/${SIGNATURE}`, LARGEST_SIGNATURE_BYTES)).toString('utf8')
  const file = readManifest(manifestBytes, signatureText, publicKeys, version, target)
  const sensorBytes = await download(`${release}/${file.name}`, file.size)
  if (sensorBytes.length !== file.size || sha256(sensorBytes) !== file.sha256) {
    throw new Error('the downloaded sensor does not match its manifest')
  }

  fs.rmSync(home, { recursive: true, force: true })
  fs.mkdirSync(home, { recursive: true, mode: 0o700 })
  const binaryPath = path.join(home, file.name)
  try {
    fs.writeFileSync(binaryPath, sensorBytes, { mode: 0o700 })
    fs.writeFileSync(path.join(home, MANIFEST), manifestBytes)
    fs.writeFileSync(path.join(home, SIGNATURE), signatureText)
  } catch (error) {
    fs.rmSync(home, { recursive: true, force: true })
    throw error
  }
  removeOtherVersions(folder, version)
  return binaryPath
}
