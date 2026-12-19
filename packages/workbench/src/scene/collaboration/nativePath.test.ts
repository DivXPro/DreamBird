import {bindEdit} from '../agent/editCommands'
import {parsePathPoints} from '../pathModel'
import {PATH_PRESETS} from '../pathPresets'
import {applySharedEdits} from './domain'
import {domainFixture} from './domainFixture'
import {readScene} from './domainScene'
import {createLocalEditBus} from './editBus'
import {editPathPoints, presetDocument} from './nativePath'

test.each(PATH_PRESETS)(
  'shared preset $id accepts a native insertion and deletion at the chosen position',
  (preset) => {
    const uid = 'path:Route'
    const center = {x: 10, y: 6, z: 8}
    const json = presetDocument(preset, center)
    const create = bindEdit(uid, {
      operation: 'path_create',
      args: ['route-id', json],
    })
    const points = (state: unknown) =>
      parsePathPoints(String(readScene(state).objects.Route.points))
    const initial = applySharedEdits(domainFixture(), [create]).state
    const entries = points(initial)
    expect(entries[0].closed ?? false).toBe(preset.closed)
    if (preset.id === 'line')
      expect(entries[0].position).toEqual({x: 5, y: 6, z: 8})
    const insert = editPathPoints(entries, 'insert', entries[0].key)!
    const update = (state: unknown, json: string) =>
      applySharedEdits(state, [
        bindEdit(uid, {operation: 'path', args: ['points', json]}),
      ]).state
    const inserted = update(initial, insert.json)
    expect(points(inserted)[1].key).toBe(insert.selected)
    const remove = editPathPoints(points(inserted), 'delete', insert.selected)!
    const removed = update(inserted, remove.json)
    expect(points(removed).map((e) => e.key)).toEqual(entries.map((e) => e.key))
    expect(editPathPoints(entries, 'insert', 'missing')).toBeUndefined()
    const append = editPathPoints(entries, 'append')!
    expect(points(update(initial, append.json))).toHaveLength(
      entries.length + 1,
    )
  },
)

test('anchor parenting, camera aim and resource creation undo together after reopening', async () => {
  const state = domainFixture()
  const settings = {scene: 'rig', actorId: 'alice'}
  const bus = createLocalEditBus({...settings, state})
  const anchor = 'anchor:Aim'
  const shot = 'camera:Shot'
  const receipt = await bus.submit(
    [
      bindEdit(anchor, {operation: 'anchor_create', args: [[1, 2, 3]]}),
      bindEdit(anchor, {operation: 'anchor_parent', args: ['model:Box']}),
      bindEdit(shot, {operation: 'camera_create', args: []}),
      bindEdit(shot, {operation: 'camera', args: ['aimTarget', anchor]}),
    ],
    0,
  )
  expect(receipt).toMatchObject({ok: true, receipt: {reversible: true}})
  const after = bus.snapshot().state
  const reopened = createLocalEditBus({
    ...settings,
    state: undefined,
    restore: JSON.parse(JSON.stringify(bus.record())),
  })
  expect(await reopened.undo()).toMatchObject({ok: true})
  expect(reopened.snapshot().state).toEqual(state)
  expect(await reopened.redo()).toMatchObject({ok: true})
  expect(reopened.snapshot().state).toEqual(after)
})

test('anchor registry commands preserve coordinates and reject collisions and bound deletes', () => {
  const uid = 'anchor:Anchor 1'
  const create = bindEdit(uid, {operation: 'anchor_create', args: [[1, 2, 3]]})
  const remove = bindEdit(uid, {operation: 'anchor_delete', args: []})
  expect(() =>
    applySharedEdits(domainFixture(), [{...create, uid: 'anchor:Key Light'}]),
  ).toThrow()
  const initial = applySharedEdits(domainFixture(), [create]).state
  const index = readScene(initial)
  expect(index.anchors.has('Anchor 1')).toBe(true)
  expect(index.objects['Anchor 1'].position).toEqual({x: 1, y: 2, z: 3})
  expect(() => applySharedEdits(initial, [create])).toThrow()
  const bound = applySharedEdits(initial, [
    bindEdit('camera:Shot', {operation: 'camera_create', args: []}),
    bindEdit('camera:Shot', {operation: 'camera', args: ['aimTarget', uid]}),
  ]).state
  expect(() => applySharedEdits(bound, [remove])).toThrow()
  const deleted = applySharedEdits(initial, [remove])
  expect(deleted.removed).toContain(uid)
  expect(readScene(deleted.state).anchors.has('Anchor 1')).toBe(false)
  expect(() => applySharedEdits(deleted.state, [remove])).toThrow()
})

test('camera creation preserves the director pose in radians and supports unseeded callers', () => {
  const create = (args: unknown[]) =>
    bindEdit('camera:Shot', {operation: 'camera_create', args})
  const state = domainFixture()
  const position = [-2, 3.5, 10]
  const rotation = [0.25, -1.5, 0]
  const change = applySharedEdits(state, [create([position, rotation])])
  const restored = readScene(JSON.parse(JSON.stringify(change.state)))
  expect(restored.cameras.has('Shot')).toBe(true)
  expect(restored.objects.Shot).toEqual({
    position: {x: -2, y: 3.5, z: 10},
    rotation: {x: 0.25, y: -1.5, z: 0},
  })
  expect(
    readScene(applySharedEdits(state, [create([])]).state).objects.Shot,
  ).toEqual({})
  expect(() => create([position])).toThrow()
  expect(() => create([[1, 2], rotation])).toThrow()
  expect(() => create([position, [0, 'bad', 0]])).toThrow()
  expect(() => create([position, [0, Infinity, 0]])).toThrow()
  expect(() => create([position, rotation, 0])).toThrow()
  expect(() =>
    bindEdit('camera:Shot', {
      operation: 'camera_delete',
      args: [position, rotation],
    }),
  ).toThrow()
})
