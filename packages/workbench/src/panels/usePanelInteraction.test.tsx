/*
 * @jest-environment jsdom
 * @jest-environment-options {"customExportConditions":["node","node-addons"]}
 */
import React, {act, useState} from 'react'
import {createRoot} from 'react-dom/client'
import {Atom} from '@dreamerbird/dataverse'
import type {Pointer} from '@dreamerbird/dataverse'
import {
  beginInteraction,
  getInteractionSnapshot,
  registerShortcuts,
} from '@dreamerbird/workbench/interaction'
import {setProjectReadOnly} from '@dreamerbird/workbench/projectUserEditing'
import useDrag from '@dreamerbird/workbench/uiComponents/useDrag'
import {usePanelInteraction} from './usePanelInteraction'
import type {
  DopeSheetSelection,
  SequenceEditorPanelLayout,
} from './SequenceEditorPanel/layout/layout'
import DopeSheetSelectionView from './SequenceEditorPanel/DopeSheet/Right/DopeSheetSelectionView'

import {ProvideLogger} from '@dreamerbird/workbench/uiComponents/useLogger'
import {createTheatreInternalLogger} from '@dreamerbird/utils/logger'
const logger = createTheatreInternalLogger().getLogger()

Object.assign(globalThis, {IS_REACT_ACT_ENVIRONMENT: true})
const projectId = 'Panel interaction test'

function setup() {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const shadow = host.attachShadow({mode: 'open'})
  const root = createRoot(shadow)
  const viewport = jest.fn()
  const unregister = registerShortcuts('viewport', viewport)
  const remove = jest.fn()
  const current = {delete: remove} as unknown as DopeSheetSelection
  const selectionAtom = new Atom<{current?: DopeSheetSelection}>({current})
  const layoutP = new Atom({
    sheet: {address: {projectId}},
    scaledSpace: {leftPadding: 0, toUnitSpace: Number, fromUnitSpace: Number},
    selectionAtom,
  }).pointer as unknown as Pointer<SequenceEditorPanelLayout>
  const onDrag = jest.fn()
  const onDragEnd = jest.fn()
  const onDragCancel = jest.fn()
  const onDragStart = jest.fn(() => ({onDrag, onDragEnd, onDragCancel}))

  function Panels() {
    const [timeline, setTimeline] = useState<HTMLDivElement | null>(null)
    const [inspector, setInspector] = useState<HTMLDivElement | null>(null)
    usePanelInteraction(timeline, 'timeline')
    usePanelInteraction(inspector, 'inspector')
    useDrag(inspector, {debugName: 'test drag', onDragStart, projectId})
    return (
      <>
        <div ref={setTimeline}>
          <DopeSheetSelectionView layoutP={layoutP} height={80}>
            <input />
          </DopeSheetSelectionView>
        </div>
        <div ref={setInspector}>
          <input />
        </div>
      </>
    )
  }
  act(() =>
    root.render(
      <ProvideLogger logger={logger}>
        <Panels />
      </ProvideLogger>,
    ),
  )
  const [timeline, inspector] = Array.from(shadow.querySelectorAll('input'))
  return {
    timeline,
    inspector,
    viewport,
    remove,
    selectionAtom,
    onDragStart,
    onDragEnd,
    onDragCancel,
    dispose() {
      act(() => root.unmount())
      unregister()
      host.remove()
      setProjectReadOnly(projectId, false)
    },
  }
}

function press(target: EventTarget, key: string) {
  const event = new KeyboardEvent('keydown', {
    key,
    bubbles: true,
    composed: true,
    cancelable: true,
  })
  act(() => {
    target.dispatchEvent(event)
  })
  return event.defaultPrevented
}

function mouse(target: EventTarget, type: string, options?: MouseEventInit) {
  const event = new MouseEvent(type, {
    ...options,
    bubbles: true,
    composed: true,
    cancelable: true,
  })
  Object.assign(event, {movementX: 10, movementY: 0})
  act(() => {
    target.dispatchEvent(event)
  })
}

test('shadow DOM focus and track clicks route deletion to the timeline only', () => {
  const panel = setup()
  try {
    panel.timeline.focus()
    expect(getInteractionSnapshot().region).toBe('timeline')
    expect(press(panel.timeline, 'Delete')).toBe(false)
    panel.inspector.focus()
    expect(getInteractionSnapshot().region).toBe('inspector')
    press(window, 'Delete')
    expect(panel.remove).not.toHaveBeenCalled()
    expect(panel.viewport).not.toHaveBeenCalled()
    mouse(panel.timeline, 'mousedown')
    setProjectReadOnly(projectId, true)
    press(window, 'Backspace')
    expect(panel.remove).not.toHaveBeenCalled()
    setProjectReadOnly(projectId, false)
    expect(press(window, 'Delete')).toBe(true)
    expect(panel.remove).toHaveBeenCalledTimes(1)
    expect(panel.selectionAtom.get().current).toBeUndefined()
    mouse(document.body, 'mousedown')
    press(window, 'Delete')
    expect(panel.viewport).toHaveBeenCalledTimes(1)
  } finally {
    panel.dispose()
  }
})

test('Escape cancels an active marquee before it clears the restored selection', () => {
  const panel = setup()
  try {
    const previous = panel.selectionAtom.get().current
    mouse(panel.timeline.parentElement!, 'mousedown', {shiftKey: true})
    expect(getInteractionSnapshot().tool).toBe('timeline.drag')
    expect(panel.selectionAtom.get().current).toBeUndefined()
    expect(press(window, 'Escape')).toBe(true)
    expect(panel.selectionAtom.get().current).toBe(previous)
    expect(press(window, 'Escape')).toBe(true)
    expect(panel.selectionAtom.get().current).toBeUndefined()
    expect(panel.remove).not.toHaveBeenCalled()
  } finally {
    panel.dispose()
  }
})

test('active inspector drag owns Escape and Enter, and cannot preempt another tool', () => {
  const panel = setup()
  const focus = jest.spyOn(window, 'focus').mockImplementation(() => {})
  try {
    const other = beginInteraction({tool: 'transform'})!
    try {
      mouse(panel.inspector, 'mousedown')
      expect(panel.onDragStart).not.toHaveBeenCalled()
    } finally {
      other.end()
    }
    mouse(panel.inspector, 'mousedown')
    mouse(document, 'mousemove')
    expect(getInteractionSnapshot()).toMatchObject({
      region: 'inspector',
      busy: true,
    })
    expect(press(panel.inspector, 'Escape')).toBe(true)
    mouse(document, 'mouseup')
    expect(panel.onDragCancel).toHaveBeenCalledTimes(1)
    expect(panel.onDragEnd).toHaveBeenCalledWith(false)
    expect(getInteractionSnapshot().busy).toBe(false)
    mouse(panel.inspector, 'mousedown')
    mouse(document, 'mousemove')
    expect(press(panel.inspector, 'Enter')).toBe(true)
    expect(panel.onDragEnd).toHaveBeenLastCalledWith(true)
    expect(getInteractionSnapshot().busy).toBe(false)
    mouse(panel.inspector, 'mousedown')
    act(() => setProjectReadOnly(projectId, true))
    expect(getInteractionSnapshot().busy).toBe(false)
    expect(panel.onDragCancel).toHaveBeenCalledTimes(2)
  } finally {
    focus.mockRestore()
    panel.dispose()
  }
  expect(getInteractionSnapshot().region).toBe('viewport')
})

test('removing the focused inspector control releases Tab to the viewport', async () => {
  const ui = setup()
  try {
    const button = document.createElement('button')
    ui.inspector.parentElement!.append(button)
    button.focus()
    expect(getInteractionSnapshot().region).toBe('inspector')
    button.remove()
    await Promise.resolve()
    expect(getInteractionSnapshot().region).toBe('viewport')
    press(document.body, 'Tab')
    expect(ui.viewport).toHaveBeenCalledTimes(1)
  } finally {
    ui.dispose()
  }
})
