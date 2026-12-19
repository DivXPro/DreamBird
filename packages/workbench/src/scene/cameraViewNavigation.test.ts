/** @jest-environment jsdom */
import {PerspectiveCamera, Vector3} from 'three'
import {registerSharedUiEditing} from './collaboration/sharedUiEditing'

jest.mock('./interaction', () => ({
  beginInteraction: () => ({active: () => true, end: jest.fn()}),
  registerShortcuts: () => jest.fn(),
  getInteractionSnapshot: () => ({busy: false}),
}))
jest.mock('@dreamerbird/core', () => ({
  getWorkbenchSync: () => ({}),
  val: () => false,
}))
jest.mock('./agent/keyframeTracks', () => ({
  getTrackIdForPath: (pointer: string) => pointer,
}))
jest.mock('../runtime', () => ({
  findPropertyKeyframeAtPosition: (keys: unknown[]) => keys[0],
}))

const {bindCameraViewNavigation} = jest.requireActual<
  typeof import('./cameraViewNavigation')
>('./cameraViewNavigation')
test('shared locked camera previews locally and commits one batch at the captured revision', async () => {
  const canvas = document.createElement('canvas')
  const camera = new PerspectiveCamera()
  const submit = jest.fn().mockResolvedValue(true)
  let revision = 3
  const unregister = registerSharedUiEditing('shot', {
    accepts: (_, op) => op === 'camera',
    ready: () => true,
    revision: () => revision,
    subscribe: () => jest.fn(),
    submit,
  })
  const nav = bindCameraViewNavigation({
    canvas,
    camera,
    object: {
      address: {projectId: 'shot'},
      props: {position: {x: 'x', z: 'z'}, rotation: {}},
      value: {position: {x: 0, y: 0, z: 5}, rotation: {x: 0, y: 0, z: 0}},
    } as any,
    sheet: {
      sequence: {
        position: 1,
        pointer: {},
        closestGridPosition: () => 1,
        getKeyframes: (p: string) => (p === 'x' ? [{id: 'start'}] : []),
      },
    } as any,
    editing: {readOnly: true, onCancel: () => jest.fn()} as any,
    target: new Vector3(),
    aim: null,
    frameHeight: 100,
    invalidate: jest.fn(),
  })
  try {
    const wheel = () =>
      canvas.dispatchEvent(new WheelEvent('wheel', {deltaY: 100}))
    wheel()
    expect(camera.position.z).toBeGreaterThan(5)
    expect(submit).not.toHaveBeenCalled()
    window.dispatchEvent(new Event('blur'))
    expect(submit).toHaveBeenCalledTimes(1)
    expect(submit.mock.calls[0][1]).toBe(3)
    expect(submit.mock.calls[0][0].map((edit: any) => edit.args)).toEqual([
      ['key', 'position.x', 'start', 0],
      ['position.y', 0],
      ['add_key', 'position.z', expect.any(String), 1, expect.any(Number)],
    ])
    wheel()
    revision++
    window.dispatchEvent(new Event('blur'))
    expect(camera.position.z).toBe(5)
    expect(submit).toHaveBeenCalledTimes(1)
    expect(
      await nav.navigate({motion: 'orbit', deltaTheta: 0.1, deltaPhi: 0.2}),
    ).toBe(true)
    expect(submit.mock.calls[1][0]).toHaveLength(6)
  } finally {
    nav.dispose()
    unregister()
  }
})
