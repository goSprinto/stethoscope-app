/**
 * The report's readings block: for each check, what the scan read and where
 * it came from, next to the verdict the policy gives. The server stores it
 * so it can count devices by cause; verdicts are still decided here.
 *
 * Each reading is { ok, value, unit, source, managed, error }. ok is false
 * when a value that decides the check couldn't be read; error then says why
 * and the other fields are null. Values are settings and timings only: no
 * command output, file names or user names.
 */
import kmd from '../lib/kmd'
import { readErrorsOf, readingErrorCode, reasonFrom } from '../lib/readings'
import { READING_ERROR, READING_SOURCE, UNSUPPORTED } from '../constants'
import { PlatformDevice } from './platform/'
import Security, { readOsVersion, sourcesFor, unreadableLockReason } from './Security'

const read = (value, fields = {}) => ({
  ok: true,
  value: value === undefined ? null : value,
  unit: null,
  source: null,
  managed: null,
  error: null,
  ...fields
})

const unread = (reason) => ({
  ok: false,
  value: null,
  unit: null,
  source: null,
  managed: null,
  error: readingErrorCode(reason)
})

const DISK = {
  darwin: { source: READING_SOURCE.FILEVAULT, value: (r) => r && r.fileVaultEnabled },
  win32: { source: READING_SOURCE.BITLOCKER, value: (r) => r && r.bitlockerStatus },
  linux: { source: READING_SOURCE.DM_CRYPT, value: (r) => r && r.disks && r.disks.encryption }
}

const ANTIVIRUS_SOURCE = {
  darwin: READING_SOURCE.PROCESS_LIST,
  win32: READING_SOURCE.SECURITY_CENTER,
  linux: READING_SOURCE.PROCESS_LIST
}

const hasValue = (value) => value !== undefined && value !== null && String(value).trim() !== ''

export async function screenLockReading (root, args, context) {
  if (!('screenLockReading' in PlatformDevice)) return null
  const { value, source, managed, readable } = await PlatformDevice.screenLockReading(root, args, context)
  if (readable && value > 0) {
    return read(value, { unit: 'seconds', source, managed })
  }
  // -1 is "never locks" only when everything that could lock was read
  const reason = await unreadableLockReason(context)
  if (reason || !readable) return unread(reason)
  return read(value, { unit: 'seconds' })
}

export async function diskEncryptionReading (root, args, context) {
  const disk = DISK[process.platform]
  if (!disk) return null
  const system = ((await kmd('os', context)) || {}).system || {}
  if (system.platform === 'awsWorkspace') {
    return read(null, { source: READING_SOURCE.AWS_WORKSPACE })
  }
  const passing = await Security.diskEncryption(root, args, context)
  if (passing === UNSUPPORTED) return null
  const [file] = sourcesFor('diskEncryption')
  const result = await kmd(file, context)
  if (!hasValue(disk.value(result)) || readErrorsOf(result).length) {
    return unread(reasonFrom(result))
  }
  return read(passing === true, { source: disk.source })
}

export async function antivirusReading (root, policy, context) {
  const antivirus = await Security.antivirus(root, policy || {}, context)
  if (!antivirus || antivirus === UNSUPPORTED) return null
  const count = (antivirus.activeProviders || []).length
  if (count === 0) {
    // none running is a reading unless a command it needs failed
    const results = await Promise.all(sourcesFor('antivirus').map((file) => kmd(file, context)))
    const reason = reasonFrom(...results)
    if (reason) return unread(reason)
  }
  return read(count, { unit: 'products', source: ANTIVIRUS_SOURCE[process.platform] || null })
}

export async function osVersionReading (root, args, context) {
  const { result, platform, version, source } = await readOsVersion(context)
  if (!platform || !hasValue(version)) return unread(reasonFrom(result))
  return read(String(version).trim(), { source })
}

// a reading that throws is reported as not checked, never as a failed scan
const guarded = (fn) => async () => {
  try {
    return await fn()
  } catch (e) {
    console.error('device.readings', e)
    return { ...unread(), error: READING_ERROR.NOT_CHECKED }
  }
}

export default function readings (root, args, context) {
  const policy = (args && args.policy) || {}
  return {
    screenLock: guarded(() => screenLockReading(root, policy, context)),
    diskEncryption: guarded(() => diskEncryptionReading(root, policy, context)),
    antivirus: guarded(() => antivirusReading(root, policy, context)),
    osVersion: guarded(() => osVersionReading(root, policy, context))
  }
}
