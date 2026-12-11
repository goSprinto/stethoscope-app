import { READ_FAILURE_REASON } from '../constants'
import { collectUnreadable, markUnreadable, noteFailedReads, noteMissingCommands, reasonFrom, unreadableReadings } from './readings'
import kmd from './kmd'

jest.mock('./kmd')

describe('reasonFrom', () => {
  it('names each failed command once', () => {
    const os = { readErrors: [{ command: 'lsb_release', reason: 'not found' }] }
    const again = { readErrors: [{ command: 'lsb_release', reason: 'not found' }, { command: 'uname', reason: 'exited with code 1' }] }
    expect(reasonFrom(os, again)).toBe('lsb_release not found, uname exited with code 1')
  })

  it('is null when nothing failed, whatever the result looks like', () => {
    expect(reasonFrom({ system: {} }, undefined, null, true)).toBeNull()
  })
})

describe('markUnreadable', () => {
  it('keeps the first reason and defaults to a missing value', () => {
    const context = {}
    markUnreadable(context, 'osVersion', 'lsb_release not found')
    markUnreadable(context, 'osVersion', 'could not be checked')
    markUnreadable(context, 'deviceId', null)
    expect(unreadableReadings(context)).toEqual([
      { check: 'osVersion', reason: 'lsb_release not found' },
      { check: 'deviceId', reason: READ_FAILURE_REASON.NO_VALUE }
    ])
  })

  it('ignores a missing context', () => {
    expect(() => markUnreadable(undefined, 'osVersion', 'x')).not.toThrow()
    expect(unreadableReadings(undefined)).toEqual([])
  })
})

describe('noteFailedReads', () => {
  it('records the check only when a source script had a failed command', async () => {
    const context = {}
    kmd.mockImplementation(async (file) => (file === 'encryption'
      ? { readErrors: [{ command: 'lsblk', reason: 'not found' }] }
      : { processList: [] }))

    await noteFailedReads(context, 'antivirus', ['process-list'])
    await noteFailedReads(context, 'diskEncryption', ['encryption'])

    expect(unreadableReadings(context)).toEqual([{ check: 'diskEncryption', reason: 'lsblk not found' }])
  })
})

describe('noteMissingCommands', () => {
  it('counts only commands that are not installed, from scripts this scan already ran', async () => {
    const lock = { readErrors: [{ command: 'gsettings', reason: 'not found' }, { command: 'reg', reason: 'exited with code 1' }] }
    // kmd caches each script's pending result on the context under its name
    const context = { 'screen-lock/gnome': Promise.resolve(lock) }
    kmd.mockClear()
    kmd.mockImplementation(async (file, ctx) => ctx[file])

    await noteMissingCommands(context, 'screenLock', ['session-desktop', 'screen-lock/gnome'])

    expect(kmd).toHaveBeenCalledTimes(1)
    expect(unreadableReadings(context)).toEqual([{ check: 'screenLock', reason: 'gsettings not found' }])
  })

  it('records nothing when a command only exited non-zero', async () => {
    const context = { 'screen-lock': Promise.resolve({ readErrors: [{ command: 'defaults', reason: 'exited with code 1' }] }) }
    kmd.mockImplementation(async (file, ctx) => ctx[file])

    await noteMissingCommands(context, 'screenLock', ['screen-lock'])

    expect(unreadableReadings(context)).toEqual([])
  })
})

describe('collectUnreadable', () => {
  it('adds GraphQL fields that still threw, by their last path part', () => {
    const context = {}
    markUnreadable(context, 'screenLock', 'gsettings not found')
    const errors = [
      { message: 'x', path: ['device', 'security', 'screenLock'] },
      { message: 'y', path: ['device', 'hardwareModel'] },
      { message: 'no path' }
    ]
    expect(collectUnreadable(context, errors)).toEqual([
      { check: 'screenLock', reason: 'gsettings not found' },
      { check: 'hardwareModel', reason: 'could not be checked' }
    ])
  })
})
