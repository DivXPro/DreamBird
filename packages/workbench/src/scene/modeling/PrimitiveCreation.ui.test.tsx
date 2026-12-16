/*
 * @jest-environment jsdom
 */
import React, {act} from 'react'
import ReactDOM from 'react-dom/client'
import {PerspectiveCamera} from 'three'
import {PrimitiveCreation} from './PrimitiveCreation'
import type {ModelingRuntime} from './runtime'
;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true
;(globalThis as any).ResizeObserver = class {
  observe() {}
  disconnect() {}
}

it.each(['height', 'radius', 'drag', 'Enter', 'Escape', 'contextmenu'])(
  'finishes or cancels a pending primitive on %s',
  async (action) => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    host.className = 'cs-editor'
    const canvas = document.createElement('canvas')
    canvas.getBoundingClientRect = () =>
      ({left: 0, top: 0, width: 800, height: 600}) as DOMRect
    const camera = new PerspectiveCamera(60, 4 / 3, 0.1, 100)
    camera.position.set(0, 5, 5)
    camera.lookAt(0, 0, 0)
    camera.updateMatrixWorld()
    const packet = {
      positions: new Float32Array([-1, -1, -1, 1, -1, -1, 0, 1, 1]),
      indices: new Uint32Array([0, 1, 2]),
    }
    let resolve!: (packet: unknown) => void
    const pending = new Promise((done) => {
      resolve = done
    })
    const runtime = {
      evaluate: jest
        .fn()
        .mockResolvedValueOnce(packet)
        .mockReturnValue(pending),
      cancel: jest.fn(),
    } as unknown as ModelingRuntime
    const submit = jest.fn().mockResolvedValue(true)
    const close = jest.fn()
    const root = ReactDOM.createRoot(host)
    await act(async () => {
      root.render(
        <PrimitiveCreation
          initialKind={
            action === 'radius' || action === 'drag' ? 'sphere' : 'cyl'
          }
          camera={camera}
          canvas={canvas}
          runtime={runtime}
          surfaces={() => new Set()}
          submit={submit}
          close={close}
        />,
      )
    })
    const overlay = document.querySelector(
      '[data-primitive-overlay]',
    ) as SVGElement
    expect(host.contains(overlay)).toBe(true)
    expect(overlay.querySelector('button, input')).toBeNull()
    expect(
      host.querySelector('[data-model-panel="toolbar"] [data-primitive-kind]'),
    ).toBeTruthy()
    const status = host.querySelector('[role="status"]')!
    const initialHint = status.textContent
    ;(overlay as any).setPointerCapture = () => {}
    await act(async () => {
      overlay.dispatchEvent(
        new MouseEvent('pointerdown', {
          bubbles: true,
          button: 0,
          clientX: 400,
          clientY: 300,
        }),
      )
    })
    await act(async () => {
      overlay.dispatchEvent(
        new MouseEvent('pointermove', {
          bubbles: true,
          clientX: 450,
          clientY: 300,
        }),
      )
    })
    expect(status.textContent).not.toBe(initialHint)
    expect(host.querySelector('[data-primary],[data-tool-cancel]')).toBeNull()
    const send = (event: Event) =>
      act(async () => {
        overlay.dispatchEvent(event)
      })
    const press = (key: string) =>
      send(
        new KeyboardEvent('keydown', {
          key,
          bubbles: true,
          cancelable: true,
        }),
      )
    const pointer = (type: string) =>
      send(
        new MouseEvent(type, {
          button: 0,
          bubbles: true,
          cancelable: true,
          clientX: 450,
          clientY: 300,
        }),
      )
    if (action === 'height') {
      await pointer('pointerdown')
      expect(submit).not.toHaveBeenCalled()
      await pointer('pointerdown')
    } else if (action === 'radius') await pointer('pointerdown')
    else if (action === 'drag') await pointer('pointerup')
    else await press('Enter')
    expect(submit).not.toHaveBeenCalled()
    const cancel = action === 'Escape' || action === 'contextmenu'
    if (action === 'Escape') await press('Escape')
    else if (action === 'contextmenu') await pointer('contextmenu')
    else await press('Enter')
    await act(async () => resolve(packet))
    expect(submit).toHaveBeenCalledTimes(cancel ? 0 : 1)
    if (!cancel) {
      expect(submit.mock.calls[0][1]).toMatchObject({y: 1})
      expect(submit.mock.calls[0][0].size.width).not.toBe(1)
    }
    expect(close).toHaveBeenCalledTimes(1)
    await act(async () => root.unmount())
    expect(host.querySelector('[role=toolbar]')).toBeNull()
    expect(host.querySelector('[data-creation-canvas]')).toBeNull()
    host.remove()
  },
)
