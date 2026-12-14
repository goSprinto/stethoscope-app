import React from 'react'
import ReactDOM from 'react-dom'
import { act } from 'react-dom/test-utils'
import LinuxSupportNotice from './LinuxSupportNotice'

const render = (linuxSupport) => {
  const div = document.createElement('div')
  act(() => {
    ReactDOM.render(<LinuxSupportNotice linuxSupport={linuxSupport} evidenceURI='/app/intranet/endpointScanLogs' />, div)
  })
  return div
}

beforeAll(() => jest.spyOn(console, 'error').mockImplementation(() => {}))
afterAll(() => console.error.mockRestore())

it('tells an unsupported system to upload evidence, with a link to Sprinto', () => {
  const div = render({ osSupport: 'UNSUPPORTED', screenLockUnreadable: false })
  expect(div.textContent).toMatch(/doesn't support this Linux system/)
  expect(div.querySelector('a').getAttribute('href')).toBe('/app/intranet/endpointScanLogs')
})

it('tells a release past support to upgrade, with no upload link', () => {
  const div = render({ osSupport: 'PAST_SUPPORT', screenLockUnreadable: false })
  expect(div.textContent).toMatch(/upgrade to a supported/)
  expect(div.querySelector('a')).toBeNull()
})

it('asks for screen-lock evidence only on a supported system whose desktop it cannot read', () => {
  expect(render({ osSupport: 'SUPPORTED', screenLockUnreadable: true }).textContent).toMatch(/can't check the screen lock/)
  expect(render({ osSupport: 'SUPPORTED', screenLockUnreadable: false }).textContent).toBe('')
  expect(render(null).textContent).toBe('')
})

// the app loads a prebuilt Tailwind file; a class missing from it does nothing
it('uses only classes the prebuilt stylesheet has', () => {
  const css = require('fs').readFileSync(require('path').join(__dirname, '../../public/style/globals.css'), 'utf8')
  const div = render({ osSupport: 'UNSUPPORTED', screenLockUnreadable: false })
  const classes = new Set(
    Array.from(div.querySelectorAll('[class]')).flatMap((el) => el.className.split(/\s+/)).filter(Boolean)
  )
  const missing = [...classes].filter((c) => !new RegExp(`\\.${c.replace(/[.:/]/g, '\\$&')}[\\s,{:]`).test(css))
  expect(missing).toEqual([])
})
