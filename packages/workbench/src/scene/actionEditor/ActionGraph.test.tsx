/**
 * @jest-environment jsdom
 * @jest-environment-options {"customExportConditions":["node","node-addons"]}
 */
import React, {act} from 'react'
import {createRoot} from 'react-dom/client'
import {setLanguage} from '@dreamerbird/workbench/i18n'
import './labels'
import {ActionGraph} from './ActionGraph'
import {
  isActionEditorChannels,
  sampleActionEditorChannels,
  type ActionEditorChannel,
  type ActionEditorCommit,
  createActionEditorSession,
} from './session'

Object.assign(globalThis, {IS_REACT_ACT_ENVIRONMENT: true})

const start = {kind: 'position', keyId: 'a'} as const
const position: ActionEditorChannel = {
  kind: 'position',
  keys: [
    {id: 'a', timeMs: 0, value: {x: 0, y: 0, z: 1}},
    {id: 'b', timeMs: 1000, value: {x: 0, y: 8, z: 3}},
  ],
}

function setup(channels: readonly ActionEditorChannel[] = [position]) {
  const applied: ActionEditorCommit[] = []
  const session = createActionEditorSession({
    channels,
    strip: {id: 'clip', startMs: 0, sourceInMs: 0, sourceOutMs: 1000},
    sceneTimeMs: 500,
    durationMs: 1000,
    framesPerSecond: 10,
    sample: () => ({object: {}, bones: {}}),
    onApply: (commit) => applied.push(commit),
  })
  return {session, applied}
}

it('overrides separate axes of a held channel and persists tangents across equal values', () => {
  const {session, applied} = setup()
  session.setInterpolation(start, 'hold')
  const handles: [number, number, number, number] = [0.25, 4, 0.75, 4]
  expect(
    session.setComponentCurve(start, 'position.x', {
      interpolation: 'bezier',
      handles,
    }),
  ).toBe(true)
  handles[1] = 12
  expect(
    session.setComponentCurve(start, 'position.z', {interpolation: 'linear'}),
  ).toBe(true)
  expect(session.getSnapshot().values.object.position).toEqual({
    x: 3,
    y: 0,
    z: 2,
  })
  session.undo()
  expect(session.getSnapshot().values.object.position).toEqual({
    x: 3,
    y: 0,
    z: 1,
  })
  session.redo()
  expect(session.apply()).toBe(true)
  const saved = JSON.parse(JSON.stringify(applied[0]!.channels))
  expect(isActionEditorChannels(saved)).toBe(true)
  const reopened = setup(saved).session
  expect(reopened.getSnapshot().values.object.position).toEqual({
    x: 3,
    y: 0,
    z: 2,
  })
  reopened.setComponentCurve(start, 'position.x')
  expect(reopened.getSnapshot().values.object.position).toEqual({
    x: 0,
    y: 0,
    z: 2,
  })
  reopened.setInterpolation(start, 'hold')
  expect(reopened.getSnapshot().values.object.position).toEqual(
    position.keys[0]!.value,
  )
})

it('normalizes bone rotations, edits values and time atomically and rejects invalid edits', () => {
  const value = {
    position: {x: 0, y: 1, z: 0},
    quaternion: {x: 0, y: 0, z: 0, w: 1},
    scale: {x: 1, y: 1, z: 1},
  }
  const arm = {kind: 'bone', boneName: 'arm', keyId: 'a'} as const
  const {session} = setup([
    {
      kind: 'bone',
      boneName: 'arm',
      keys: [
        {id: 'a', timeMs: 0, value},
        {id: 'b', timeMs: 1000, value},
      ],
    },
    position,
  ])
  expect(session.setKeyComponent(arm, 'quaternion.w', 0)).toBe(false)
  expect(session.setKeyComponent(arm, 'position.x', 1, 1000)).toBe(false)
  expect(session.setKeyComponent(arm, 'scale.y', Infinity)).toBe(false)
  expect(session.setKeyComponent(start, 'scale.z', 12)).toBe(false)
  expect(
    session.setComponentCurve(arm, 'position.y', {
      interpolation: 'bezier',
      handles: [2, 3, 1, 0],
    }),
  ).toBe(false)
  expect(session.getSnapshot().canUndo).toBe(false)
  expect(session.setKeyComponent(arm, 'scale.z', 4, 200)).toBe(true)
  expect(session.getSnapshot().localTimeMs).toBe(200)
  expect(session.getSnapshot().values.bones.arm!.scale.z).toBe(4)
  session.undo()
  expect(session.getSnapshot().isDirty).toBe(false)
  session.redo()
  expect(
    session.setComponentCurve(arm, 'quaternion.x', {
      interpolation: 'bezier',
      handles: [0.25, 2, 0.75, 2],
    }),
  ).toBe(true)
  const sampled = sampleActionEditorChannels(
    session.getSnapshot().channels,
    600,
  ).bones.arm!
  expect(sampled.quaternion.x).toBeCloseTo(1.5 / Math.hypot(1, 1.5))
  expect(sampled.scale.z).toBeCloseTo(2.5)
})

it('drags tangents and keys with one undo per gesture, cancels drafts and respects locking', () => {
  setLanguage('en')
  const {session} = setup()
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const render = (locked: boolean) =>
    act(() => root.render(<ActionGraph session={session} locked={locked} />))
  function pointer(selector: string, event: string, x: number, y: number) {
    act(() => {
      host
        .querySelector(selector)!
        .dispatchEvent(
          new MouseEvent(event, {bubbles: true, clientX: x, clientY: y}),
        )
    })
  }
  const graph = '.db-action-graph > svg'
  const first = '[data-graph-key="a"]:not([data-graph-handle])'
  const handle = '[data-graph-handle="out"]'
  const middle = () =>
    sampleActionEditorChannels(session.getSnapshot().channels, 500).object
      .position!.x
  try {
    render(false)
    const firstX = () => Number(host.querySelector(first)!.getAttribute('cx'))
    const originalX = firstX()
    act(() => {
      host
        .querySelector(graph)!
        .dispatchEvent(
          new WheelEvent('wheel', {clientX: 300, clientY: 90, deltaY: -1}),
        )
    })
    const zoomed = firstX()
    expect(zoomed).toBeLessThan(originalX)
    pointer(graph, 'pointerdown', 150, 70)
    pointer(graph, 'pointermove', 190, 70)
    pointer(graph, 'pointerup', 190, 70)
    expect(firstX()).toBeCloseTo(zoomed + 40)
    act(() =>
      host
        .querySelector<HTMLButtonElement>('[aria-label="Fit curves"]')!
        .click(),
    )
    expect(firstX()).toBe(originalX)
    expect(session.getSnapshot().canUndo).toBe(false)
    pointer(first, 'pointerdown', 51, 100)
    pointer(graph, 'pointerup', 51, 100)
    const field = host.querySelector<HTMLInputElement>(
      'input[aria-label="Key value"]',
    )!
    act(() => {
      field.focus()
      field.value = '2'
      field.dispatchEvent(
        new KeyboardEvent('keydown', {bubbles: true, key: 'Enter'}),
      )
    })
    expect(session.getSnapshot().values.object.position!.x).toBe(2)
    act(() => {
      session.undo()
    })
    act(() =>
      [...host.querySelectorAll('button')]
        .find((b) => b.textContent === 'Bézier')!
        .click(),
    )
    expect(host.querySelector(handle)).toBeTruthy()
    pointer(handle, 'pointerdown', 300, 100)
    pointer(graph, 'pointermove', 315, 80)
    pointer(graph, 'pointermove', 325, 70)
    expect(middle()).toBe(0)
    pointer(graph, 'pointerup', 325, 70)
    expect(middle()).toBeGreaterThan(0)
    act(() => {
      session.undo()
    })
    expect(middle()).toBe(0)
    pointer(first, 'pointerdown', 51, 100)
    pointer(graph, 'pointermove', 160, 76)
    pointer(graph, 'pointercancel', 160, 76)
    expect(session.getSnapshot().localTimeMs).toBe(0)
    pointer(first, 'pointerdown', 51, 100)
    pointer(graph, 'pointermove', 160, 76)
    pointer(graph, 'pointerup', 160, 76)
    expect(session.getSnapshot().localTimeMs).toBe(200)
    expect(session.getSnapshot().values.object.position!.x).toBeGreaterThan(0)
    act(() => {
      session.undo()
    })
    expect(session.getSnapshot().localTimeMs).toBe(0)
    render(true)
    pointer(first, 'pointerdown', 51, 100)
    pointer(graph, 'pointermove', 190, 80)
    pointer(graph, 'pointerup', 190, 80)
    expect(session.getSnapshot().localTimeMs).toBe(0)
  } finally {
    act(() => root.unmount())
    host.remove()
  }
})
