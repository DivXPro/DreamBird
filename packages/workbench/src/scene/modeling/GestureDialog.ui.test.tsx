/*
 * @jest-environment jsdom
 */
import React, {act} from 'react'
import ReactDOM from 'react-dom/client'
import {Mesh, OrthographicCamera} from 'three'
import {getInteractionSnapshot, invokeOperator} from '../interaction'
import {patchSettings, readSettings} from '../viewportSettings'
import type {SolidController} from './commands'
import type {FaceSelection} from './selection'
import {initialSize} from './document'
import type * as Editable from './editable'
import type * as Gesture from './gesture'
import type * as Dialog from './GestureDialog'
;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true
// Base UI forwards checkbox clicks as PointerEvents, missing in jsdom 20.
window.PointerEvent ??= MouseEvent as typeof PointerEvent

jest.mock('./commands', () => ({
  changeTogether: jest.fn(async () => true),
  topologyOptions: () => ({}),
}))
jest.mock('./editable', () => ({
  ...jest.requireActual('./editable'),
  editTopology: jest.fn(async (mesh) => ({mesh})),
}))

const {emptyTopology, topologyShape, editTopology} =
  jest.requireMock<typeof Editable>('./editable')
const {beginGesture} = jest.requireActual<typeof Gesture>('./gesture')
const {GestureDialog} = jest.requireActual<typeof Dialog>('./GestureDialog')

test('editable proportional settings change the live request and Escape only closes the options', async () => {
  const root = ReactDOM.createRoot(document.createElement('div'))
  const canvas = document.createElement('canvas')
  canvas.getBoundingClientRect = () =>
    ({left: 0, top: 0, width: 400, height: 400}) as DOMRect
  patchSettings(canvas, {proportional: true, radius: 2})
  const camera = new OrthographicCamera(-2, 2, 2, -2, 0.1, 100)
  camera.position.z = 4
  const shape = topologyShape({
    ...emptyTopology(),
    nextId: 2,
    vertices: [{id: 1, position: [0, 0, 0]}],
  })
  const faces = {
    mesh: new Mesh(),
    read: () => ({mode: 'vertex', pinned: true, count: 1, anchors: [0, 0, 0]}),
    selectedElementIds: () => [1],
    snapshot: () => () => {},
    showPreviewEdges: jest.fn(),
    stop: jest.fn(),
  } as unknown as FaceSelection
  const controller = {
    object: {sheet: {sequence: {position: 0}}},
    linkStamp: () => '',
    revision: () => 'base',
    subscribe: () => () => {},
    isExact: () => true,
    read: () => ({shape, size: initialSize, status: 'ready'}),
    packet: () => ({editable: true}),
    cancel: jest.fn(),
  } as unknown as SolidController
  const g = beginGesture('G', controller, faces, canvas, camera)!
  const close = jest.fn()
  const click = (selector: string) =>
    act(async () => {
      document.querySelector<HTMLElement>(selector)!.click()
    })
  try {
    await act(async () =>
      root.render(<GestureDialog gesture={g} close={close} />),
    )
    expect(getInteractionSnapshot()).toMatchObject({
      busy: true,
      mode: 'mesh',
      tool: 'mesh.translate',
      region: 'viewport',
    })
    const panel = document.querySelector<HTMLElement>('[data-gesture=G]')!
    await act(async () => {
      panel.dispatchEvent(
        new KeyboardEvent('keydown', {key: '1', bubbles: true}),
      )
      panel.dispatchEvent(new WheelEvent('wheel', {deltaY: -1, bubbles: true}))
    })
    await click('[data-tool-settings]')
    await click('.cs-context-options [role=checkbox]')
    await click('.cs-context-options [role=group] [data-falloff=linear]')
    await act(async () => {
      await new Promise((resolve) => requestAnimationFrame(resolve))
    })
    const influence = {connected: true, falloff: 'linear'}
    expect(readSettings(canvas)).toMatchObject({radius: 2.4, influence})
    expect(editTopology).toHaveBeenLastCalledWith(
      shape.editable,
      [
        expect.objectContaining({
          op: 'transform',
          selection: {vertices: [1]},
          proportional: {...influence, radius: 2.4},
        }),
      ],
      0,
      expect.anything(),
    )
    await act(async () => {
      document.activeElement!.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Escape',
          bubbles: true,
          cancelable: true,
        }),
      )
    })
    expect(close).not.toHaveBeenCalled()
    expect(document.querySelector('.cs-context-options[data-open]')).toBeNull()
    await act(async () => {
      expect(invokeOperator('mesh.cancel')).toBe(true)
    })
    expect(close).toHaveBeenCalledTimes(1)
    expect(controller.cancel).toHaveBeenCalled()
  } finally {
    await act(async () => root.unmount())
  }
  expect(getInteractionSnapshot().busy).toBe(false)
})
