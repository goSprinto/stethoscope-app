/**
 * @jest-environment node
 */
import fs from 'fs'
import os from 'os'
import path from 'path'
import { runScriptFile } from './scripts'
import { notFound } from '../testUtils/fakeShell'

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

describe('runScriptFile', () => {
  it('does not throw when a script still uses exec', async () => {
    mockShell.run = () => { throw notFound('helper') }
    expect(await runScriptFile(script('uses-exec', 'exec helper\nsave value'))).toEqual({
      readErrors: [{ command: 'uses-exec', reason: 'failed' }]
    })
  })
})
