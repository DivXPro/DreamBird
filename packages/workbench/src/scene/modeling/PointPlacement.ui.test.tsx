/*
 * @jest-environment jsdom
 */
import React, {act} from 'react'
import ReactDOM from 'react-dom/client'
import {Mesh, OrthographicCamera} from 'three'
import {emptyTopology} from './editable'
import type {Viewport} from './DirectEdit'
import type * as Panel from './EditableTopologyPanel'
import type {SolidController} from './commands'
import type {FaceSelection} from './selection'
import {PointPlacement} from './PointPlacement'
;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

test.each(['Enter', 'Escape'])(
  'point placement previews locally until %s',
  async (key) => {
    const root = ReactDOM.createRoot(document.createElement('div'))
    const canvas = document.createElement('canvas')
    canvas.getBoundingClientRect = () =>
      ({left: 20, top: 40, width: 400, height: 400}) as DOMRect
    const camera = new OrthographicCamera(-2, 2, 2, -2, 0.1, 100)
    camera.position.z = 4
    camera.updateMatrixWorld()
    const mesh = new Mesh()
    mesh.scale.x = 2
    mesh.updateMatrixWorld()
    const viewport = {
      canvas,
      mesh,
      camera: () => camera,
      operands: () => [],
    } as Viewport
    const submit = jest.fn(),
      dismiss = jest.fn()
    try {
      await act(async () =>
        root.render(
          <PointPlacement
            viewport={viewport}
            mesh={emptyTopology()}
            submit={submit}
            dismiss={dismiss}
            busy={false}
            failed={false}
            committing={false}
          />,
        ),
      )
      const svg = document.querySelector('[data-point-canvas]')!
      const pointer = (type: string, clientX: number, clientY: number) =>
        act(async () => {
          const event = new MouseEvent(type, {bubbles: true, clientX, clientY})
          Object.defineProperty(event, 'isPrimary', {value: true})
          svg.dispatchEvent(event)
        })
      const press = (key: string) =>
        act(async () => {
          document.activeElement!.dispatchEvent(
            new KeyboardEvent('keydown', {
              key,
              bubbles: true,
              cancelable: true,
            }),
          )
        })
      await pointer('pointerdown', 220, 240)
      await pointer('pointermove', 320, 140)
      expect(svg.querySelector('[data-point-cursor]')).not.toBeNull()
      expect(svg.querySelector('line')).not.toBeNull()
      expect(
        document.querySelector('[data-point-coordinates]')?.textContent,
      ).toContain('X 0.5 · Y 1 · Z 0 m')
      await pointer('pointerdown', 320, 140)
      await pointer('pointerdown', 320, 240)
      expect(svg.querySelectorAll('[data-pending-vertex]')).toHaveLength(3)
      await press('Backspace')
      expect(svg.querySelectorAll('[data-pending-vertex]')).toHaveLength(2)
      await act(async () =>
        document
          .querySelector<HTMLButtonElement>('[data-point-chain]')!
          .click(),
      )
      expect(svg.querySelector('polyline')).toBeNull()
      await pointer('pointerdown', 320, 240)
      expect(submit).not.toHaveBeenCalled()
      await press(key)
      if (key === 'Escape') {
        expect(dismiss).toHaveBeenCalledTimes(1)
        expect(submit).not.toHaveBeenCalled()
      } else {
        expect(submit).toHaveBeenCalledTimes(1)
        expect(submit).toHaveBeenCalledWith(
          [
            {op: 'createVertex', position: [0, 0, 0]},
            {op: 'createVertex', position: [0.5, 1, 0]},
            {op: 'createVertex', position: [0.5, 0, 0]},
          ],
          [1, 2, 3],
        )
      }
    } finally {
      await act(async () => root.unmount())
    }
  },
)

test('one selected face offers its surface as a work plane without replacing XY', async () => {
  jest.doMock('./commands', () => ({topologyOptions: () => ({})}))
  const {EditableTopologyPanel} = jest.requireActual<typeof Panel>(
    './EditableTopologyPanel',
  )
  const root = ReactDOM.createRoot(document.createElement('div'))
  const canvas = document.createElement('canvas')
  canvas.getBoundingClientRect = () =>
    ({left: 0, top: 0, width: 400, height: 400}) as DOMRect
  const camera = new OrthographicCamera(-2, 2, 2, -2, 0.1, 100)
  camera.position.z = 6
  camera.updateMatrixWorld()
  const editable = emptyTopology()
  editable.vertices = [
    [0, 0, 1],
    [1, 0, 2],
    [0, 1, 1],
  ].map((position, i) => ({id: i + 1, position}))
  editable.faces.push({id: 4, vertices: [1, 2, 3]})
  const controller = {
    read: () => ({shape: {editable}}),
    revision: () => '',
    linkStamp: () => '',
    packet: () => undefined,
    object: {sheet: {sequence: {position: 0}}},
  }
  const faces = {
    read: () => ({mode: 'face'}),
    selectedElementIds: () => [4],
    capture: () => undefined,
  }
  try {
    await act(async () =>
      root.render(
        <EditableTopologyPanel
          controller={controller as unknown as SolidController}
          faces={faces as unknown as FaceSelection}
          viewport={{
            camera: () => camera,
            mesh: new Mesh(),
            canvas,
            operands: () => [],
          }}
          close={jest.fn()}
        />,
      ),
    )
    const click = (selector: string) =>
      act(async () =>
        document.querySelector<HTMLButtonElement>(selector)!.click(),
      )
    await click('[data-draw-points]')
    const trigger = document.querySelector('[data-point-plane]')!
    expect(trigger.getAttribute('data-value')).toBe('z')
    await click('[data-point-plane]')
    await act(async () => {
      const item = document.querySelector<HTMLElement>(
        '[data-slot=select-item][data-value=face]',
      )!
      item.dispatchEvent(new MouseEvent('pointerdown', {bubbles: true}))
      item.click()
    })
    expect(trigger.getAttribute('data-value')).toBe('face')
    await act(async () => {
      const event = new MouseEvent('pointermove', {
        bubbles: true,
        clientX: 250,
        clientY: 150,
      })
      document.querySelector('[data-point-canvas]')!.dispatchEvent(event)
    })
    expect(
      document.querySelector('[data-point-coordinates]')?.textContent,
    ).toContain('X 0.502 · Y 0.5 · Z 1.502 m')
  } finally {
    await act(async () => root.unmount())
  }
})
