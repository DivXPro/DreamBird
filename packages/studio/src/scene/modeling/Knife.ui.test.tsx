/*
 * @jest-environment jsdom
 */
import React, {act} from 'react'
import ReactDOM from 'react-dom/client'
import {Mesh, OrthographicCamera} from 'three'
import {Knife} from './Knife'
import type {SolidController} from './commands'
import type {Viewport} from './DirectEdit'
import type {FaceSelection} from './selection'
import {box, initialSize} from './document'
;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

afterEach(() => jest.restoreAllMocks())

test.each(['Enter', 'Escape', 'contextmenu'])(
  'knife previews one polyline and finishes via %s',
  async (action) => {
    HTMLDialogElement.prototype.showModal = jest.fn()
    HTMLDialogElement.prototype.close = jest.fn()
    jest.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      cb(0)
      return 1
    })
    const host = document.createElement('div')
    const root = ReactDOM.createRoot(host)
    const canvas = document.createElement('canvas')
    canvas.getBoundingClientRect = () =>
      ({left: 20, top: 40, width: 400, height: 400}) as DOMRect
    const camera = new OrthographicCamera(-2, 2, 2, -2, 0.1, 100)
    camera.position.z = 4
    const viewport = {
      canvas,
      mesh: new Mesh(),
      operands: () => [],
      camera: () => camera,
    } as Viewport
    const restore = jest.fn()
    const faces = {
      snapshot: () => restore,
      showPreviewEdges: jest.fn(),
      stop: jest.fn(),
    } as unknown as FaceSelection
    const controller = {
      object: {sheet: {sequence: {position: 0}}},
      linkStamp: () => '',
      revision: () => 'base',
      subscribe: () => () => {},
      isExact: () => true,
      read: () => ({shape: box, size: initialSize, status: 'ready'}),
      packet: () => ({
        positions: new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]),
        indices: new Uint32Array([0, 1, 2, 0, 2, 3]),
        edgeEndpoints: new Uint32Array([0, 1, 1, 2, 2, 3, 3, 0]),
      }),
      cancel: jest.fn(),
      change: jest.fn().mockResolvedValue(true),
      previewEdit: jest.fn().mockResolvedValue(true),
    }
    const close = jest.fn()
    await act(async () =>
      root.render(
        <Knife
          controller={controller as unknown as SolidController}
          viewport={viewport}
          faces={faces}
          close={close}
        />,
      ),
    )
    const dialog = document.querySelector('[data-operation="knife"]')!
    const svg = dialog.querySelector('svg')!
    const click = (clientX: number, clientY: number) =>
      act(async () => {
        svg.dispatchEvent(
          new MouseEvent('click', {clientX, clientY, bubbles: true}),
        )
      })
    const key = (key: string) =>
      act(async () => {
        dialog.dispatchEvent(new KeyboardEvent('keydown', {key, bubbles: true}))
      })
    await click(120, 240)
    await click(220, 190)
    expect(controller.previewEdit).toHaveBeenCalledTimes(1)
    await key('Backspace')
    expect(dialog.getAttribute('data-status')).toBe('idle')
    await click(170, 190)
    await click(320, 240)
    expect(dialog.getAttribute('data-status')).toBe('ready')
    expect(controller.change).not.toHaveBeenCalled()
    controller.cancel.mockClear()
    if (action === 'contextmenu')
      await act(async () => {
        svg.dispatchEvent(new MouseEvent('contextmenu', {bubbles: true}))
      })
    else await key(action)
    if (action === 'Enter') {
      expect(controller.change).toHaveBeenCalledTimes(1)
      const effects = controller.change.mock.calls[0][0].shape.effects
      expect(effects).toHaveLength(1)
      expect(effects[0]).toMatchObject({
        kind: 'meshEdit',
        op: 'knife',
        enabled: true,
      })
      expect(effects[0].anchors.slice(0, 6)).toEqual([-1, 0, 0, -0.5, 0.5, 0])
      expect(effects[0].anchors.slice(-3)).toEqual([1, 0, 0])
    } else {
      expect(controller.cancel).toHaveBeenCalledTimes(1)
      expect(controller.change).not.toHaveBeenCalled()
    }
    expect(close).toHaveBeenCalledTimes(1)
    await act(async () => root.unmount())
    if (action !== 'Enter') expect(restore).toHaveBeenCalledTimes(1)
  },
)
