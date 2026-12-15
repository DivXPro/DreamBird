/*
 * @jest-environment jsdom
 */
import React, {act} from 'react'
import {createRoot} from 'react-dom/client'
import {ModelPanel} from './ModelPanel'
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
