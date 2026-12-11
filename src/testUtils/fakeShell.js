import fs from 'fs'
import path from 'path'
import shell from 'shelljs'

const FIXTURES = path.join(__dirname, '..', '__tests__', 'fixtures', 'readers')

export const fixture = (name) => fs.readFileSync(path.join(FIXTURES, name), 'utf8')

// what execa throws for a command that is not installed, and for one that ran
// and failed
export const notFound = (cmd) => Object.assign(new Error(`spawn ${cmd} ENOENT`), { code: 'ENOENT' })
export const exitCode = (code) => Object.assign(new Error(`Command failed with exit code ${code}`), { code })

/**
 * Stands in for kmd's exec: maps a command line to its output. Keys match the
 * start of the command line; a value that is an Error is thrown. A command
 * with no entry is "not found", as on a machine without it.
 */
export const fakeShell = (outputs) => (shellStr) => {
  const line = String(shellStr).trim()
  const key = Object.keys(outputs)
    .sort((a, b) => b.length - a.length)
    .find((k) => line.startsWith(k) || line.includes(k))
  if (key === undefined) throw notFound(line.split(/\s+/)[0])
  const output = outputs[key]
  if (output instanceof Error) throw output
  // kmd runs commands shelljs has (cat, ls, ...) through shelljs, which keeps
  // the output as is; execa, which runs the rest, strips one final newline
  if (typeof shell[line.split(/\s+/)[0]] === 'function') return String(output)
  return String(output).replace(/\r?\n$/, '')
}

// a policy like the one the Sprinto app sends
export const POLICY = {
  osVersion: {
    platforms: [
      { name: 'darwin', ok: '>=13.1' },
      { name: 'win32', ok: '>=10.0.22000' },
      { name: 'fedora', ok: '>=36' },
      { name: 'manjaro', ok: '>=22.0.0' },
      { name: 'ubuntu', ok: '>=22.4.1' }
    ]
  },
  diskEncryption: 'ALWAYS',
  screenLock: 'IF_SUPPORTED',
  screenIdle: '<=900',
  stethoscopeVersion: '>=2.3.0',
  antivirus: {
    providers: [
      { name: 'clamd', assertion: 'SUGGESTED', platform: { linux: '>=16.04' } },
      { name: 'Windows Defender', assertion: 'SUGGESTED', platform: { win32: '>=10' } }
    ]
  }
}

// runs the app's own scan query against the local server, as the app does.
// No `policy = POLICY` default: babel-minify (production build) crashes on a
// default parameter of an async arrow that names another export.
export const scanAsApp = async (request, policy) => {
  const { APP } = require('./localApiServer')
  const { VALIDATE_QUERY } = require('../lib/scanQueries')
  const res = await request({
    method: 'POST',
    urlPath: '/scan',
    headers: { Origin: APP, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: VALIDATE_QUERY, variables: { policy: policy || POLICY } })
  })
  return { status: res.status, ...JSON.parse(res.body) }
}

// the readers and resolvers pick their OS from process.platform when loaded
export const pretendPlatform = (platform) => {
  const original = Object.getOwnPropertyDescriptor(process, 'platform')
  Object.defineProperty(process, 'platform', { value: platform })
  return () => Object.defineProperty(process, 'platform', original)
}
