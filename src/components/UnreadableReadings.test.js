import React from 'react'
import ReactDOM from 'react-dom'
import { act } from 'react-dom/test-utils'
import UnreadableReadings from './UnreadableReadings'

const render = (props) => {
  const div = document.createElement('div')
  act(() => {
    ReactDOM.render(<UnreadableReadings {...props} />, div)
  })
  return div
}

beforeAll(() => jest.spyOn(console, 'error').mockImplementation(() => {}))
afterAll(() => console.error.mockRestore())

it('names the settings in plain words and keeps the reason for support', () => {
  const div = render({
    readings: [
      { check: 'osVersion', reason: 'sw_vers not found' },
      { check: 'antivirus', reason: 'powershell exited with code 1' }
    ]
  })
  const text = (id) => div.querySelector(`[data-testid="${id}"]`).textContent
  expect(text('unreadable-settings')).toBe('Operating system version, Antivirus')
  expect(div.textContent).toMatch(/Restart Dr Sprinto and scan again/)
  expect(text('unreadable-details')).toBe(
    'Details for support: Operating system version: sw_vers not found; Antivirus: powershell exited with code 1'
  )
  expect(div.textContent).not.toMatch(/Scan failed/)
})

// the app loads a prebuilt Tailwind file; a class missing from it does nothing
it('uses only classes the prebuilt stylesheet has', () => {
  const css = require('fs').readFileSync(require('path').join(__dirname, '../../public/style/globals.css'), 'utf8')
  const div = render({ readings: [{ check: 'osVersion', reason: 'sw_vers not found' }] })
  const classes = new Set(
    Array.from(div.querySelectorAll('[class]')).flatMap((el) => el.className.split(/\s+/)).filter(Boolean)
  )
  const missing = [...classes].filter((c) => !new RegExp(`\\.${c.replace(/[.:/]/g, '\\$&')}[\\s,{:]`).test(css))
  expect(missing).toEqual([])
})

it('shows nothing when every reading worked', () => {
  expect(render({ readings: [] }).innerHTML).toBe('')
  expect(render({}).innerHTML).toBe('')
})
