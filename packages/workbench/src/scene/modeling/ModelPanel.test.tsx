/*
 * @jest-environment jsdom
 */
import React, {act} from 'react'
import {createRoot} from 'react-dom/client'
import {ModelPanel} from './ModelPanel'
import {
  beginInteraction,
  getInteractionSnapshot,
  invokeOperator,
} from '../interaction'
import {activeModelPanel, viewportChord} from '../viewportKeymap'
;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

test('floating previews keep focus free and only the top editor receives canvas Escape', () => {
  const scene = document.createElement('div')
  scene.className = 'cs-editor'
  const canvas = document.createElement('canvas')
  canvas.tabIndex = 0
  document.body.append(scene, canvas)
  const root = createRoot(scene)
  const outer = jest.fn()
  const inner = jest.fn()
  const render = (preview: boolean) =>
    act(() =>
      root.render(
        <ModelPanel dock="toolbar" aria-label="Constraint" onDismiss={outer}>
          {preview && (
            <ModelPanel dock="toolbar" aria-label="Preview" onDismiss={inner} />
          )}
        </ModelPanel>,
      ),
    )
  const escape = (target: Element, isComposing = false) =>
    target.dispatchEvent(
      new KeyboardEvent('keydown', {
        bubbles: true,
        composed: true,
        cancelable: true,
        key: 'Escape',
        isComposing,
      }),
    )
  try {
    render(false)
    expect(activeModelPanel()).toBe(scene.firstElementChild)
    expect(document.activeElement).toBe(scene.firstElementChild)
    expect(
      viewportChord(new KeyboardEvent('keydown', {code: 'KeyG'})),
    ).toBeUndefined()
    render(true)
    expect(activeModelPanel()).toBe(scene.lastElementChild)
    expect(scene.childElementCount).toBe(2)
    expect(scene.querySelectorAll('[role=toolbar]')).toHaveLength(2)
    expect(activeModelPanel(scene)?.getAttribute('aria-label')).toBe('Preview')
    expect(scene.querySelector('[role=dialog], [aria-modal]')).toBeNull()
    expect(document.querySelector('.cs-model-backdrop')).toBeNull()
    canvas.focus()
    expect(document.activeElement).toBe(canvas)
    const popup = document.createElement('div')
    popup.className = 'cs-ui-popup'
    popup.setAttribute('data-open', '')
    scene.appendChild(popup)
    escape(scene.children[1])
    popup.remove()
    escape(canvas, true)
    expect(inner).not.toHaveBeenCalled()
    escape(canvas)
    expect(inner).toHaveBeenCalledTimes(1)
    expect(outer).not.toHaveBeenCalled()
    render(false)
    expect(document.activeElement).toBe(canvas)
    escape(scene.firstElementChild!)
    expect(outer).toHaveBeenCalledTimes(1)
  } finally {
    act(() => root.unmount())
    scene.remove()
    canvas.remove()
  }
  expect(activeModelPanel()).toBeNull()
  expect(viewportChord(new KeyboardEvent('keydown', {code: 'KeyG'}))).toBe('G')
})

test('nested previews follow the owner stack across portals, including a simultaneous mount', () => {
  const root = createRoot(document.createElement('div'))
  const apply = jest.fn()
  const dismiss = jest.fn()
  const outer = jest.fn()
  const render = (preview: boolean, confirm = apply) =>
    act(() =>
      root.render(
        <ModelPanel dock="toolbar" tool="constraint" onDismiss={outer}>
          {preview && (
            <ModelPanel
              dock="viewport"
              tool="preview"
              onDismiss={dismiss}
              onConfirm={confirm}
            />
          )}
        </ModelPanel>,
      ),
    )
  const decoy = document.createElement('div')
  decoy.setAttribute('data-model-panel', 'toolbar')
  try {
    render(true)
    document.body.append(decoy)
    const panel = activeModelPanel()
    expect(panel).not.toBe(decoy)
    expect(getInteractionSnapshot()).toMatchObject({
      mode: 'mesh',
      tool: 'mesh.preview',
      busy: true,
      region: 'viewport',
      operators: ['mesh.cancel', 'mesh.confirm'],
    })
    const latest = jest.fn()
    render(true, latest)
    expect(invokeOperator('mesh.confirm')).toBe(true)
    expect(latest).toHaveBeenCalledTimes(1)
    expect(apply).not.toHaveBeenCalled()
    // Confirmation can still be waiting on the worker.
    expect(activeModelPanel()).toBe(panel)
    expect(beginInteraction({tool: 'transform.move'})).toBeUndefined()
    expect(invokeOperator('mesh.cancel')).toBe(true)
    expect(dismiss).toHaveBeenCalledTimes(1)
    expect(outer).not.toHaveBeenCalled()
    render(false)
    expect(getInteractionSnapshot().tool).toBe('mesh.constraint')
    expect(document.activeElement).toBe(activeModelPanel())
    expect(invokeOperator('mesh.confirm')).toBe(false)
    expect(invokeOperator('mesh.cancel')).toBe(true)
    expect(outer).toHaveBeenCalledTimes(1)
  } finally {
    act(() => root.unmount())
    decoy.remove()
  }
  expect(getInteractionSnapshot().busy).toBe(false)
  expect(invokeOperator('mesh.cancel')).toBe(false)
})

test('an independent editor cannot take ownership from another ongoing operation', () => {
  const root = createRoot(document.createElement('div'))
  const owner = beginInteraction({tool: 'transform.rotate'})!
  const dismiss = jest.fn()
  try {
    act(() => root.render(<ModelPanel dock="toolbar" onDismiss={dismiss} />))
    expect(dismiss).toHaveBeenCalledTimes(1)
    expect(activeModelPanel()).toBeNull()
    expect(owner.active()).toBe(true)
    expect(
      viewportChord(new KeyboardEvent('keydown', {code: 'KeyG'})),
    ).toBeUndefined()
  } finally {
    act(() => root.unmount())
    owner.end()
  }
})

test('F9 folds and expands the last operation from the viewport without committing it', () => {
  const root = createRoot(document.createElement('div'))
  const canvas = document.createElement('canvas')
  document.body.append(canvas)
  const confirm = jest.fn()
  const dismiss = jest.fn()
  try {
    act(() =>
      root.render(
        <ModelPanel dock="last" onDismiss={dismiss} onConfirm={confirm}>
          <input type="number" defaultValue="3" />
        </ModelPanel>,
      ),
    )
    const toggle = document.querySelector(
      '.cs-last-operation > .cs-model-heading',
    )!
    for (const expected of ['false', 'true']) {
      act(() => {
        canvas.dispatchEvent(
          new KeyboardEvent('keydown', {
            bubbles: true,
            cancelable: true,
            key: 'F9',
          }),
        )
      })
      expect(toggle.getAttribute('aria-expanded')).toBe(expected)
    }
    expect(confirm).not.toHaveBeenCalled()
    expect(dismiss).not.toHaveBeenCalled()
  } finally {
    act(() => root.unmount())
    canvas.remove()
  }
})
