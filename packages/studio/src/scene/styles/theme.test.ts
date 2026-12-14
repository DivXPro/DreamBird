/** @jest-environment jsdom */
import {observeStudioColorMode} from './theme'

it('uses the nearest host theme and follows changes above a nested portal', async () => {
  const root = document.documentElement
  const wrapper = document.createElement('main')
  const portal = document.createElement('div')
  document.body.append(wrapper)
  wrapper.append(portal)
  root.dataset.theme = 'light'
  const dispose = observeStudioColorMode(portal)
  try {
    expect(root.dataset.studioColorMode).toBe('light')
    wrapper.dataset.theme = 'dark'
    await Promise.resolve()
    expect(root.dataset.studioColorMode).toBe('dark')
    portal.dataset.theme = 'light'
    await Promise.resolve()
    expect(root.dataset.studioColorMode).toBe('light')
    delete portal.dataset.theme
    await Promise.resolve()
    expect(root.dataset.studioColorMode).toBe('dark')
    delete wrapper.dataset.theme
    await Promise.resolve()
    expect(root.dataset.studioColorMode).toBe('light')
  } finally {
    dispose()
    delete root.dataset.theme
    wrapper.remove()
  }
})

it('follows the host theme until the scene is disposed', async () => {
  const host = document.createElement('div')
  document.body.append(host)
  host.dataset.theme = 'light'
  const dispose = observeStudioColorMode(host)
  const mode = () => document.documentElement.dataset.studioColorMode

  try {
    expect(mode()).toBe('light')

    host.dataset.theme = 'dark'
    await Promise.resolve()
    expect(mode()).toBe('dark')

    host.dataset.theme = 'light'
    await Promise.resolve()
    expect(mode()).toBe('light')

    delete host.dataset.theme
    await Promise.resolve()
    expect(mode()).toBe('dark')

    host.dataset.theme = 'sepia'
    await Promise.resolve()
    expect(mode()).toBe('dark')

    dispose()
    host.dataset.theme = 'light'
    await Promise.resolve()
    expect(mode()).toBeUndefined()
  } finally {
    dispose()
    host.remove()
  }
})
