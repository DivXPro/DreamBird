/**
 * @jest-environment jsdom
 * @jest-environment-options {"customExportConditions":["node","node-addons"]}
 */
import {getInteractionSnapshot} from '../interaction'
import {TextEncoder, TextDecoder} from 'node:util'
import {IDBFactory} from 'fake-indexeddb'
import {setKeyframe} from '../agent/keyframeTracks'
import React, {act} from 'react'
import {createRoot} from 'react-dom/client'
import {Group, OrthographicCamera} from 'three'

test('projected handles seek and drag in parent space, cancel on Escape and clean up on unmount', async () => {
  Object.assign(globalThis, {
    IS_REACT_ACT_ENVIRONMENT: true,
    TextEncoder,
    TextDecoder,
    indexedDB: new IDBFactory(),
  })
  jest.doMock('../../UI/UINonSSRBits', () => ({
    default: class {
      render() {}
    },
  }))
  const {setupTestSheet} = await import('../../integration-tests/testUtils')
  const {
    objPublicAPI: object,
    studio,
    ticker,
  } = await setupTestSheet({staticOverrides: {byObject: {}}})
  const {sheet} = object
  const {sequence} = sheet
  setKeyframe(sheet, object, ['position', 'x'], {
    position: 1,
    value: 0,
    sequenced: false,
  })
  setKeyframe(sheet, object, ['position', 'x'], {
    position: 2,
    value: 1,
    sequenced: true,
  })
  const parent = new Group()
  parent.scale.x = 2
  const node = new Group()
  parent.add(node)
  const camera = new OrthographicCamera(-5, 5, 5, -5, 0.1, 100)
  camera.position.z = 10
  const host = document.createElement('div')
  const canvas = document.createElement('canvas')
  host.appendChild(canvas)
  Object.defineProperties(canvas, {
    clientWidth: {value: 100},
    clientHeight: {value: 100},
  })
  canvas.getBoundingClientRect = () =>
    ({left: 0, top: 0, width: 100, height: 100}) as DOMRect
  let draw = () => {}
  const state = {gl: {domElement: canvas}, camera, invalidate: jest.fn()}
  jest.doMock('@react-three/fiber', () => ({
    useFrame: (fn: () => void) => {
      draw = fn
    },
    useThree: (fn: (s: typeof state) => unknown) => fn(state),
  }))
  const {MotionPath} = await import('./MotionPath')
  const root = createRoot(document.createElement('div'))
  try {
    act(() => root.render(<MotionPath object={object} node={node} />))
    draw()
    const svg = host.querySelector('svg')!
    svg.setPointerCapture = jest.fn()
    svg.hasPointerCapture = () => false
    const marker = svg.querySelector('circle')!
    expect(getInteractionSnapshot().busy).toBe(false)
    expect(marker.getAttribute('cx')).toBe('50')
    const event = (x: number) =>
      Object.assign(new MouseEvent('pointermove', {clientX: x, clientY: 50}), {
        pointerId: 1,
      }) as PointerEvent
    function drag() {
      act(() => {
        marker.onpointerdown!(event(50))
        ticker.tick()
      })
      expect(getInteractionSnapshot()).toMatchObject({
        tool: 'animation.path.move',
        busy: true,
      })
      expect(sequence.position).toBe(1)
      expect(host.querySelector('svg')).toBe(svg)
      svg.onpointermove!(event(70))
      draw()
      expect(marker.getAttribute('cx')).toBe('70')
    }
    drag()
    window.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape'}))
    svg.onpointerup!(event(70))
    draw()
    expect(getInteractionSnapshot().busy).toBe(false)
    expect(marker.getAttribute('cx')).toBe('50')
    expect(sequence.getKeyframes(object.props.position.x)[0].value).toBe(0)
    drag()
    await act(async () => {
      svg.onpointerup!(event(70))
    })
    expect(sequence.getKeyframes(object.props.position.x)[0].value).toBeCloseTo(
      1,
    )
    await act(async () => {
      studio.undo()
      ticker.tick()
    })
    expect(sequence.getKeyframes(object.props.position.x)[0].value).toBe(0)
  } finally {
    act(() => root.unmount())
    expect(host.querySelector('svg')).toBeNull()
  }
})
