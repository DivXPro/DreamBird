/*
 * @jest-environment jsdom
 */
import {createInteractionManager} from './interaction'

const send = (
  key: string,
  target: HTMLElement = document.body,
  extra: KeyboardEventInit = {},
) => {
  const ev = new KeyboardEvent('keydown', {
    key,
    bubbles: true,
    cancelable: true,
    composed: true,
    ...extra,
  })
  target.dispatchEvent(ev)
  return ev
}
test('selection and mode layers restore the latest context after a panel closes', () => {
  const m = createInteractionManager()
  const clear = m.setContext({selectionCount: 2, operators: ['transform.move']})
  const extra = m.setContext({additionalOperators: ['mesh.convert']}, 5)
  const focus = m.setContext({region: 'timeline', mode: 'timeline'}, 40)
  expect(m.getSnapshot()).toMatchObject({
    region: 'timeline',
    operators: [],
    selectionCount: 2,
  })
  extra()
  const edit = m.setContext({mode: 'mesh', operators: ['select.edge']}, 5)
  focus()
  expect(m.getSnapshot()).toMatchObject({
    mode: 'mesh',
    operators: ['select.edge'],
  })
  edit()
  clear()
  expect(m.getSnapshot()).toMatchObject({
    mode: 'object',
    selectionCount: 0,
    operators: [],
  })
})
test('inactive callbacks cannot release a later preview or dispatch an unavailable action', () => {
  const m = createInteractionManager()
  const run = jest.fn()
  const clear = m.setContext({operators: ['mesh.extrude']})
  const off = m.registerOperator({id: 'mesh.extrude', run})
  expect(m.invoke('mesh.extrude')).toBe(true)
  const owner = m.begin({tool: 'mesh.extrude', confirm: run})!
  expect(m.invoke('mesh.extrude')).toBe(false)
  expect(m.begin({tool: 'pose.drag'})).toBeUndefined()
  const child = m.begin({tool: 'settings', nested: true})!
  owner.confirm()
  expect(run).toHaveBeenCalledTimes(1)
  child.end()
  owner.confirm()
  expect(run).toHaveBeenCalledTimes(2)
  expect(m.getSnapshot().busy).toBe(true)
  owner.end()
  const later = m.begin({tool: 'pose.drag'})!
  owner.end()
  expect(later.active()).toBe(true)
  later.end()
  off()
  clear()
})
test('last mounted panel owns keys even if mounted before its parent in DOM order', () => {
  const m = createInteractionManager()
  const a = document.createElement('div'),
    b = document.createElement('div')
  for (const el of [b, a]) {
    el.dataset.modelPanel = ''
    document.body.append(el)
  }
  const outer = m.begin({tool: 'panel', element: a})!
  const inner = m.begin({tool: 'detail', element: b, nested: true})!
  expect(m.activePanel(document)).toBe(b)
  inner.end()
  expect(m.activePanel()).toBe(a)
  outer.end()
  expect(m.activePanel()).toBeNull()
  a.remove()
  b.remove()
})
test('IME, shadow input, menu, tool, mode and global shortcuts respect priority', () => {
  const m = createInteractionManager()
  const calls: string[] = []
  const offs = [
    m.registerShortcuts('object', (e) => {
      calls.push('object')
      e.preventDefault()
    }),
    m.registerShortcuts('global', () => calls.push('global')),
    m.registerShortcuts('path', () => calls.push('path')),
  ]
  const host = document.createElement('div')
  document.body.append(host)
  try {
    const input = document.createElement('input')
    host.attachShadow({mode: 'open'}).append(input)
    send('g', input)
    send('g', document.body, {isComposing: true})
    host.className = 'cs-ui-popup'
    host.dataset.open = ''
    send('g')
    expect(calls).toEqual([])
    host.removeAttribute('data-open')
    send('g')
    const path = m.setContext({mode: 'path'})
    send('g')
    const lease = m.begin({
      tool: 'path.draw',
      cancel: () => calls.push('cancel'),
    })!
    send('Escape')
    expect(calls).toEqual(['object', 'path', 'global', 'cancel'])
    lease.end()
    path()
  } finally {
    offs.forEach((off) => off())
    host.remove()
  }
})
test('a timeline drag handles Escape before a focused editor can delete or consume it', () => {
  const m = createInteractionManager()
  const off = m.registerShortcuts('viewport', jest.fn())
  const cancel = jest.fn()
  const session = m.begin({tool: 'timeline.move', region: 'timeline', cancel})!
  const input = document.createElement('input')
  document.body.append(input)
  try {
    expect(send('Delete', input).defaultPrevented).toBe(true)
    send('Escape', input)
    expect(cancel).toHaveBeenCalledTimes(1)
  } finally {
    session.end()
    input.remove()
    off()
  }
})

test('an isolated gesture owns Escape until the last handle ends', () => {
  const m = createInteractionManager()
  const cancel = jest.fn()
  const lease = m.begin({tool: 'camera.orbit', cancel})!
  try {
    expect(send('Escape').defaultPrevented).toBe(true)
    expect(cancel).toHaveBeenCalledTimes(1)
  } finally {
    lease.end()
  }
  expect(send('Escape').defaultPrevented).toBe(false)
})

test('unhandled Tab stays in the workbench except while editing or navigating a dialog', () => {
  const manager = createInteractionManager()
  const unregister = manager.registerShortcuts('viewport', () => {})
  const host = document.createElement('div')
  host.id = 'theatrejs-studio-root'
  const root = host.attachShadow({mode: 'open'})
  const button = document.createElement('button')
  const input = document.createElement('input')
  root.append(button, input)
  const outside = document.createElement('button')
  document.body.append(host, outside)
  try {
    expect(send('Tab').defaultPrevented).toBe(true)
    expect(send('Tab', button, {shiftKey: true}).defaultPrevented).toBe(true)
    expect(send('Tab', button, {repeat: true}).defaultPrevented).toBe(true)
    expect(send('Tab', input).defaultPrevented).toBe(false)
    expect(send('Tab', outside).defaultPrevented).toBe(false)
    const dialog = document.createElement('dialog')
    dialog.open = true
    root.append(dialog)
    dialog.append(button)
    expect(send('Tab', button).defaultPrevented).toBe(false)
  } finally {
    unregister()
    host.remove()
    outside.remove()
  }
})
