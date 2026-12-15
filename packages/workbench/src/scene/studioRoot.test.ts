/*
 * @jest-environment jsdom
 */
import {mountStudioRoot} from './studioRoot'

function createStudioRoot(): HTMLElement {
  const root = document.createElement('div')
  root.id = 'theatrejs-studio-root'
  root.style.position = 'fixed'
  root.style.inset = '0'
  document.body.appendChild(root)
  return root
}

afterEach(() => {
  document.body.innerHTML = ''
})

test('mountStudioRoot scopes fixed Workbench panels to the host editor', () => {
  const root = createStudioRoot()
  const editor = document.createElement('main')
  document.body.appendChild(editor)

  expect(mountStudioRoot(root, editor)).toBe(root)
  expect(root.parentElement).toBe(editor)
  expect(root.style.position).toBe('absolute')
  expect(root.style.inset).toBe('0')
  expect(root.style.transform).toBe('translateZ(0)')
  expect(root.style.zIndex).toBe('40')
})

test('mountStudioRoot restores the default viewport mounting', () => {
  const root = createStudioRoot()
  const editor = document.createElement('main')
  document.body.appendChild(editor)
  mountStudioRoot(root, editor)

  mountStudioRoot(root)

  expect(root.parentElement).toBe(document.body)
  expect(root.style.position).toBe('fixed')
  expect(root.style.transform).toBe('')
  expect(root.style.zIndex).toBe('100')
})

test('installs the same compiled styles in the page and the Workbench shadow root', () => {
  const root = createStudioRoot()
  const shadow = root.attachShadow({mode: 'open'})
  const selector = 'style[data-studio-styles]'
  mountStudioRoot(root)
  mountStudioRoot(root)
  expect(root.hasAttribute('data-studio-workspace')).toBe(true)

  expect(shadow.querySelectorAll(selector)).toHaveLength(1)
  const css = shadow.querySelector(selector)?.textContent
  expect(css).toContain('.cs-studio-outline')
  expect(css).toContain('.cs-toolbar-button')
  expect(css).not.toContain('@apply')
  expect(document.head.querySelector(selector)?.textContent).toBe(css)
})

test('only binds the root supplied by Workbench even if another element uses its ID', () => {
  const decoy = createStudioRoot()
  const root = createStudioRoot()
  const editor = document.createElement('main')
  mountStudioRoot(root, editor)
  expect(decoy.parentElement).toBe(document.body)
  expect(root.parentElement).toBe(editor)
})

test('mountStudioRoot remounts a root retained from an unmounted editor', () => {
  const root = createStudioRoot()
  const firstEditor = document.createElement('main')
  document.body.appendChild(firstEditor)
  mountStudioRoot(root, firstEditor)
  firstEditor.remove()
  const secondEditor = document.createElement('main')
  document.body.appendChild(secondEditor)

  expect(mountStudioRoot(root, secondEditor)).toBe(root)
  expect(root.parentElement).toBe(secondEditor)
  expect(root.isConnected).toBe(true)
})
