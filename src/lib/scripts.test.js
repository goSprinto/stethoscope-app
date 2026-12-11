/**
 * @jest-environment node
 */
import fs from 'fs'
import os from 'os'
import path from 'path'
import { commandName, describeFailure, runScriptFile } from './scripts'
import { exitCode, fakeShell, notFound } from '../testUtils/fakeShell'

const mockShell = { run: () => '' }
jest.mock('kmd-script/src/commands/exec', () => (defaultShellStr) => async (shellStr) => mockShell.run(shellStr || defaultShellStr))

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kmd-readers-'))
const script = (name, source) => {
  const file = path.join(dir, `${name}.sh`)
  fs.writeFileSync(file, source)
  return file
}

beforeAll(() => jest.spyOn(console, 'error').mockImplementation(() => {}))
afterAll(() => console.error.mockRestore())

describe('tryExec in reader scripts', () => {
  const twoReads = script('two-reads', [
    'tryExec first-tool --flag',
    'save one',
    'remove buffer',
    'tryExec second-tool',
    'save two'
  ].join('\n'))

  it('keeps the other reads and records why one failed', async () => {
    mockShell.run = fakeShell({ 'second-tool': 'value two' })

    expect(await runScriptFile(twoReads)).toEqual({
      two: 'value two',
      readErrors: [{ command: 'first-tool', reason: 'not found' }]
    })
  })

  it('adds no readErrors when every command works', async () => {
    mockShell.run = fakeShell({ 'first-tool': 'value one', 'second-tool': 'value two' })

    expect(await runScriptFile(twoReads)).toEqual({ one: 'value one', two: 'value two' })
  })

  it('returns an object, never true, when every read fails', async () => {
    mockShell.run = fakeShell({ 'second-tool': exitCode(2) })

    expect(await runScriptFile(twoReads)).toEqual({
      readErrors: [
        { command: 'first-tool', reason: 'not found' },
        { command: 'second-tool', reason: 'exited with code 2' }
      ]
    })
  })
})

describe('runScriptFile', () => {
  it('does not throw when the script itself cannot run', async () => {
    expect(await runScriptFile(path.join(dir, 'missing.sh'))).toEqual({
      readErrors: [{ command: 'missing', reason: 'failed' }]
    })
    expect(await runScriptFile(script('bad', 'notACommand x'))).toEqual({
      readErrors: [{ command: 'bad', reason: 'failed' }]
    })
  })

  it('does not throw when a script still uses exec', async () => {
    mockShell.run = () => { throw notFound('helper') }
    expect(await runScriptFile(script('uses-exec', 'exec helper\nsave value'))).toEqual({
      readErrors: [{ command: 'uses-exec', reason: 'failed' }]
    })
  })
})

describe('commandName', () => {
  it.each([
    ['lsb_release -a', 'lsb_release'],
    ["'C:\\Program Files\\Dr Sprinto\\resources\\bitlocker-status\\bitlocker-status.exe'", 'bitlocker-status.exe'],
    ['"/Applications/Dr Sprinto.app/Contents/Resources/mac-screenlock-check/screenlock-check"', 'screenlock-check'],
    ['/usr/bin/fdesetup status', 'fdesetup'],
    ['', 'command']
  ])('%s -> %s', (line, name) => {
    expect(commandName(line)).toBe(name)
  })
})

describe('describeFailure', () => {
  it.each([
    [notFound('x'), 'not found'],
    [exitCode(1), 'exited with code 1'],
    [{ exitCode: 5 }, 'exited with code 5'],
    [{ timedOut: true, code: null }, 'timed out'],
    [new Error('boom'), 'failed']
  ])('%p', (error, reason) => {
    expect(describeFailure(error)).toBe(reason)
  })
})
