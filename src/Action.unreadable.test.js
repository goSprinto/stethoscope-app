import React from 'react'
import ReactDOM from 'react-dom'
import { act } from 'react-dom/test-utils'

window.require = (name) =>
  name === 'electron' ? { ipcRenderer: { sendSync: () => 'Dr Sprinto' }, shell: {} } : require(name)

const Action = require('./Action').default

const OS_VERSION = {
  name: 'osVersion',
  status: 'FAIL',
  title: 'Operating System',
  subTitle: '{{#if passing}}System is up to date{{else}}System is out of date{{/if}}',
  shortDescription: 'System is out of date',
  description: ''
}

const subtitle = (props) => {
  const div = document.createElement('div')
  act(() => {
    ReactDOM.render(<Action action={OS_VERSION} type="critical" {...props} />, div)
  })
  return div.querySelector('.font-extralight').textContent.trim()
}

beforeAll(() => jest.spyOn(console, 'error').mockImplementation(() => {}))
afterAll(() => console.error.mockRestore())

it('says the check could not be done instead of the fail text', () => {
  expect(subtitle({ unreadable: true })).toBe("Couldn't be checked")
})

it('keeps the fail text for a check that was read', () => {
  expect(subtitle({ unreadable: false })).toBe('System is out of date')
})
