import type {ISheetObject} from '@dreamerbird/core'
import {sharedPathGesture} from './sharedPathGesture'
import {
  serializePathPoints,
  withDraggedHandle,
  withMovedPoint,
} from '../pathModel'
import {domainFixture} from './domainFixture'
import {readScene} from './domainScene'
import {createLocalEditBus} from './editBus'
import {bindEdit} from '../agent/editCommands'
import type {SharedUiEditing} from './sharedUiEditing'

const object = {} as ISheetObject<any>
const initial = [
  {key: 'a', position: {x: 0, y: 0, z: 0}},
  {key: 'b', position: {x: 3, y: 1, z: 0}},
]
const moved = withMovedPoint(initial, 'b', {x: 4, y: 2, z: 1})
const changed = withDraggedHandle(moved, 'a', 'right', {x: 1, y: 1, z: 0})

function setup() {
  let revision = 2
  let permission = true
  const listeners = new Set<() => void>()
  const submit = jest.fn(async () => true)
  const shared: SharedUiEditing = {
    revision: () => revision,
    accepts: () => permission,
    ready: () => true,
    submit,
    ikPoints: () => undefined,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
  const preview = jest.fn()
  const gesture = sharedPathGesture(shared, object, preview)
  const scrub = gesture.openScrub(() => scrub.discard())!
  return {
    gesture,
    scrub,
    preview,
    submit,
    listeners,
    change(revoke: boolean) {
      if (revoke) permission = false
      else revision++
      listeners.forEach((listener) => listener())
    },
  }
}

test('path point and handle previews stay local until one revision-bound commit', async () => {
  const {gesture, scrub, preview, submit, listeners} = setup()
  gesture.update(moved)
  gesture.update(changed)
  expect(preview).toHaveBeenLastCalledWith(changed)
  expect(submit).not.toHaveBeenCalled()
  scrub.commit()
  scrub.commit()
  expect(listeners.size).toBe(0)
  expect(preview).toHaveBeenLastCalledWith(undefined)
  const args = ['points', serializePathPoints(changed)]
  expect(submit).toHaveBeenCalledTimes(1)
  expect(submit).toHaveBeenCalledWith([{object, operation: 'path', args}], 2)
  const state = domainFixture()
  const rows = readScene(state).objects
  rows.Paths = {
    list: JSON.stringify([{pathKey: 'Rail', characterPathId: 'rail'}]),
  }
  rows.Rail = {points: serializePathPoints(initial)}
  const bus = createLocalEditBus({scene: 'path', actorId: 'a', state})
  expect(
    await bus.submit([bindEdit('path:Rail', {operation: 'path', args})], 0),
  ).toMatchObject({ok: true})
  expect(readScene(bus.snapshot().state).objects.Rail.points).toEqual(args[1])
  expect(await bus.undo()).toMatchObject({ok: true})
  expect(bus.snapshot().state).toEqual(state)
})
test.each(['revoke', 'revision', 'cancel'])(
  'path preview discarded after %s',
  (reason) => {
    const {gesture, scrub, preview, submit, listeners, change} = setup()
    gesture.update(moved)
    if (reason === 'cancel') scrub.discard()
    else change(reason === 'revoke')
    gesture.update(changed)
    scrub.commit()
    expect(preview).toHaveBeenLastCalledWith(undefined)
    expect(listeners.size).toBe(0)
    expect(submit).not.toHaveBeenCalled()
  },
)
