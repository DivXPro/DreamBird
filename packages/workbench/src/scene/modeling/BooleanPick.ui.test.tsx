/*
 * @jest-environment jsdom
 */
import React, {act} from 'react'
import {createRoot} from 'react-dom/client'
import {BoxGeometry, Mesh, PerspectiveCamera} from 'three'
import {getInteractionSnapshot} from '../interaction'
import {BooleanPick} from './BooleanPick'
import {ModelPanel} from './ModelPanel'
import {box} from './document'
;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

test('a standalone boolean picks immediately and right-click cancels through its panel', () => {
  const root = createRoot(document.createElement('div'))
  const canvas = document.createElement('canvas')
  canvas.getBoundingClientRect = () =>
    ({width: 100, height: 100, top: 0, left: 0}) as DOMRect
  const camera = new PerspectiveCamera(60, 1, 0.1, 50)
  camera.position.z = 4
  camera.updateMatrixWorld()
  const operand = {
    mesh: new Mesh(new BoxGeometry()),
    id: 'tool',
    key: 'Tool',
    ready: () => true,
    shape: () => box,
  }
  const viewport = {
    canvas,
    mesh: new Mesh(),
    camera: () => camera,
    operands: () => [operand],
  }
  const pick = jest.fn()
  const cancel = jest.fn()
  const click = () =>
    act(() => {
      const event = new MouseEvent('pointerdown', {
        clientX: 50,
        clientY: 50,
        cancelable: true,
      })
      Object.defineProperty(event, 'isPrimary', {value: true})
      canvas.dispatchEvent(event)
      expect(event.defaultPrevented).toBe(true)
    })
  try {
    act(() =>
      root.render(
        <ModelPanel dock="toolbar" tool="boolean" onDismiss={cancel}>
          <BooleanPick
            viewport={viewport}
            standalone
            disabled={false}
            onPick={pick}
          />
        </ModelPanel>,
      ),
    )
    expect(getInteractionSnapshot().tool).toBe('mesh.boolean')
    operand.mesh.visible = false
    click()
    expect(pick).not.toHaveBeenCalled()
    operand.mesh.visible = true
    click()
    expect(pick).toHaveBeenCalledTimes(1)
    expect(pick).toHaveBeenCalledWith(operand)
    act(() => {
      canvas.dispatchEvent(
        new MouseEvent('contextmenu', {button: 2, cancelable: true}),
      )
    })
    expect(cancel).toHaveBeenCalledTimes(1)
  } finally {
    act(() => root.unmount())
    operand.mesh.geometry.dispose()
  }
  expect(getInteractionSnapshot().busy).toBe(false)
})
