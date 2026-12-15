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

it('previews, places, and cancels the creation gesture', async () => {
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
  const runtime = {
    evaluate: jest.fn().mockResolvedValue(packet),
    cancel: jest.fn(),
  } as unknown as ModelingRuntime
  const submit = jest.fn().mockResolvedValue(true)
  const close = jest.fn()
  const root = ReactDOM.createRoot(host)
  await act(async () => {
    root.render(
      <PrimitiveCreation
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
  const confirm = host.querySelector(
    '[data-primitive-confirm]',
  ) as HTMLButtonElement
  expect(confirm.disabled).toBe(false)
  await act(async () => {
    confirm.click()
  })
  expect(submit).toHaveBeenCalledTimes(1)
  expect(submit.mock.calls[0][1]).toMatchObject({y: 1})
  expect(close).toHaveBeenCalledTimes(1)
  await act(async () => {
    overlay.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Escape',
        bubbles: true,
        cancelable: true,
      }),
    )
  })
  expect(close).toHaveBeenCalledTimes(2)
  expect(submit.mock.calls[0][2]()).toBe(false)
  await act(async () => root.unmount())
  expect(host.querySelector('[role=toolbar]')).toBeNull()
  expect(host.querySelector('[data-creation-canvas]')).toBeNull()
  host.remove()
})
