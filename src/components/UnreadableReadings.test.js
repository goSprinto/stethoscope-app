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

it('names each reading that failed and why', () => {
  const div = render({
    readings: [
      { check: 'diskEncryption', reason: 'lsblk not found' },
      { check: 'antivirus', reason: 'powershell exited with code 1' }
    ]
  })
  const items = Array.from(div.querySelectorAll('li')).map((li) => li.textContent)
  expect(items).toEqual(['Disk encryption: lsblk not found', 'Antivirus: powershell exited with code 1'])
  expect(div.textContent).not.toMatch(/Scan failed/)
})

it('shows nothing when every reading worked', () => {
  expect(render({ readings: [] }).innerHTML).toBe('')
  expect(render({}).innerHTML).toBe('')
})
