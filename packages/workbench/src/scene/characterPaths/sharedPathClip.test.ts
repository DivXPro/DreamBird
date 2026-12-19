import {capturePathClip} from './sharedPathClip'
import type {CharacterPathTrackObject} from './storage'
import {
  registerSharedUiEditing,
  sharedUiEditing,
} from '../collaboration/sharedUiEditing'
import {applySharedEdits} from '../collaboration/domain'
import {readScene} from '../collaboration/domainScene'
import {domainFixture} from '../collaboration/domainFixture'
import {progressRamp} from './progress'
import {
  parseCharacterPathTimeline,
  serializeCharacterPathTimeline,
} from './timeline'
import {bindEdit} from '../agent/editCommands'
import {createLocalEditBus} from '../collaboration/editBus'

const clip = (id: string, patch: unknown) =>
  bindEdit('actor', {operation: 'path_clip', args: [id, JSON.stringify(patch)]})
const add = {
  action: 'add',
  pathKey: 'Rail',
  startMs: 0,
  endMs: 1000,
  progressCurve: progressRamp(),
  orient: null,
}

function stage() {
  const state = domainFixture()
  const {objects} = readScene(state)
  objects.Paths = {
    list: JSON.stringify([
      {characterPathId: 'route', pathKey: 'Rail'},
      {characterPathId: 'route2', pathKey: 'Other'},
    ]),
  }
  objects.Rail = objects.Other = {
    points: JSON.stringify([
      {key: 'p1', position: {x: 0, y: 0, z: 0}},
      {key: 'p2', position: {x: 4, y: 0, z: 0}},
    ]),
  }
  return state
}

test('clip creation, duplication, retiming, rebinding, curve editing and removal track old and new path dependencies', () => {
  const initial = stage()
  const created = applySharedEdits(initial, [clip('a', add)])
  expect(created.reads).toContain('path:Rail')
  const next = applySharedEdits(created.state, [
    clip('b', {...add, startMs: 1000, endMs: 2000}),
    clip('a', {startMs: 2000, endMs: 3500}),
    clip('a', {
      pathKey: 'Other',
      orient: false,
      progressCurve: progressRamp(5, 65),
    }),
    clip('b', {action: 'remove'}),
  ])
  expect(next.reads).toEqual(
    expect.arrayContaining(['path:Other', 'path:Rail']),
  )
  expect(next.writes).toContain('binding:actor')
  const timeline = parseCharacterPathTimeline(
    String(readScene(next.state).objects.Actor.characterPathClips),
  )
  expect(timeline).toMatchObject({
    kind: 'clips',
    document: {
      clips: [
        {
          id: 'a',
          pathId: 'route2',
          pathKey: 'Other',
          startMs: 2000,
          endMs: 3500,
          orient: false,
          progressCurve: progressRamp(5, 65),
        },
      ],
    },
  })
  const deleted = applySharedEdits(next.state, [clip('a', {action: 'remove'})])
  expect(readScene(deleted.state).objects.Actor.characterPathClips).toBe('')
  expect(() => applySharedEdits(deleted.state, [clip('b', add)])).not.toThrow()
})

test('invalid path clip commands fail atomically', () => {
  const state = stage()
  for (const command of [
    clip('b', add),
    clip('a', add),
    clip('a', {pathKey: 'Missing'}),
    clip('a', {action: 'remove', startMs: 3}),
    clip('a', {endMs: 999999}),
    clip('a', {action: 'bogus'}),
    clip('a', {pathId: 'forged'}),
  ]) {
    expect(() => applySharedEdits(state, [clip('a', add), command])).toThrow()
    expect(readScene(state).objects.Actor.characterPathClips).toBeUndefined()
  }
})

test('a shared path gesture keeps the original revision and cannot write through a replacement connection', async () => {
  const projectId = 'clip-edit'
  const object = {address: {projectId}} as unknown as CharacterPathTrackObject
  const submit = jest.fn(async () => true)
  let revision = 1
  const api = {
    accepts: () => true,
    ready: () => true,
    submit,
    revision: () => revision,
    subscribe: () => () => {},
  }
  const off = registerSharedUiEditing(projectId, api)
  const commit = capturePathClip(sharedUiEditing(object)!, object, 'a')
  revision = 2
  await commit({startMs: 2})
  expect(submit).toHaveBeenCalledWith(
    [{object, operation: 'path_clip', args: ['a', '{"startMs":2}']}],
    1,
    undefined,
  )
  off()
  const close = registerSharedUiEditing(projectId, {...api})
  try {
    expect(await commit({action: 'remove'})).toBe(false)
    expect(submit).toHaveBeenCalledTimes(1)
  } finally {
    close()
  }
})

test('default orientation is a guarded shared edit and leaves explicit overrides intact', () => {
  const initial = stage()
  const follow = (value: boolean) =>
    bindEdit('actor', {operation: 'path_orientation', args: [value]})
  const active = applySharedEdits(initial, [
    clip('a', add),
    clip('b', {...add, orient: true, startMs: 1000, endMs: 2000}),
  ])
  const next = applySharedEdits(active.state, [follow(false)])
  const before = readScene(active.state).objects.Actor
  expect(readScene(next.state).objects.Actor).toMatchObject({
    characterPathClips: before.characterPathClips,
    characterPathOrient: false,
  })
  expect(next.writes).toContain('transform:actor')
  expect(() =>
    applySharedEdits(next.state, [{...follow(true), uid: 'box'}]),
  ).toThrow()
})

test('path clip creation, editing and removal are reversible across reopen', async () => {
  const state = stage()
  readScene(state).objects.Actor.characterPathClips = ''
  const original = JSON.parse(JSON.stringify(state))
  const settings = {scene: 'path-clip-history', actorId: 'alice'}
  const bus = createLocalEditBus({...settings, state})
  const created = await bus.submit([clip('a', add)], 0)
  if (!created.ok) throw new Error(JSON.stringify(created))
  expect(created).toMatchObject({ok: true, receipt: {reversible: true}})
  const afterAdd = JSON.parse(JSON.stringify(bus.snapshot().state))

  const reopened = createLocalEditBus({
    ...settings,
    state: undefined,
    restore: JSON.parse(JSON.stringify(bus.record())),
  })
  expect(await reopened.undo()).toMatchObject({ok: true})
  expect(reopened.snapshot().state).toStrictEqual(original)
  expect(await reopened.redo()).toMatchObject({ok: true})
  expect(reopened.snapshot().state).toStrictEqual(afterAdd)

  const updated = await bus.submit(
    [
      clip('a', {
        startMs: 2000,
        endMs: 3500,
        pathKey: 'Other',
        orient: false,
        progressCurve: progressRamp(5, 65),
      }),
    ],
    1,
  )
  if (!updated.ok) throw new Error(JSON.stringify(updated))
  expect(updated).toMatchObject({ok: true, receipt: {reversible: true}})
  const afterUpdate = JSON.parse(JSON.stringify(bus.snapshot().state))
  expect(await bus.undo()).toMatchObject({ok: true})
  expect(bus.snapshot().state).toStrictEqual(afterAdd)
  expect(await bus.redo()).toMatchObject({ok: true})
  expect(bus.snapshot().state).toStrictEqual(afterUpdate)

  const removed = await bus.submit(
    [clip('a', {action: 'remove'})],
    bus.snapshot().revision,
  )
  if (!removed.ok) throw new Error(JSON.stringify(removed))
  expect(removed).toMatchObject({ok: true, receipt: {reversible: true}})
  const afterRemove = JSON.parse(JSON.stringify(bus.snapshot().state))
  expect(await bus.undo()).toMatchObject({ok: true})
  expect(bus.snapshot().state).toStrictEqual(afterUpdate)
  expect(await bus.redo()).toMatchObject({ok: true})
  expect(bus.snapshot().state).toStrictEqual(afterRemove)
})

test('path orientation restores explicit overrides and clears authored defaults', async () => {
  const explicit = stage()
  Object.assign(readScene(explicit).objects.Actor, {
    characterPathClips: '',
    characterPathOrient: true,
    characterPathInfluence: 0.25,
    characterPathTilt: false,
  })
  const original = JSON.parse(JSON.stringify(explicit))
  const bus = createLocalEditBus({
    scene: 'path-orientation-history',
    actorId: 'alice',
    state: explicit,
  })
  const committed = await bus.submit(
    [
      bindEdit('actor', {
        operation: 'path_orientation',
        args: [false],
        options: {influence: 0.75, tilt: true},
      }),
    ],
    0,
  )
  if (!committed.ok) throw new Error(JSON.stringify(committed))
  expect(committed).toMatchObject({ok: true, receipt: {reversible: true}})
  const after = JSON.parse(JSON.stringify(bus.snapshot().state))
  expect(readScene(after).objects.Actor).toMatchObject({
    characterPathOrient: false,
    characterPathInfluence: 0.75,
    characterPathTilt: true,
  })
  const reopened = createLocalEditBus({
    scene: 'path-orientation-history',
    actorId: 'alice',
    state: undefined,
    restore: JSON.parse(JSON.stringify(bus.record())),
  })
  expect(await reopened.undo()).toMatchObject({ok: true})
  expect(reopened.snapshot().state).toStrictEqual(original)
  expect(await reopened.redo()).toMatchObject({ok: true})
  expect(reopened.snapshot().state).toStrictEqual(after)
  expect(await bus.undo()).toMatchObject({ok: true})
  expect(bus.snapshot().state).toStrictEqual(original)
  expect(await bus.redo()).toMatchObject({ok: true})
  expect(bus.snapshot().state).toStrictEqual(after)

  const unset = stage()
  readScene(unset).objects.Actor.characterPathClips = ''
  const before = JSON.parse(JSON.stringify(unset))
  const absent = createLocalEditBus({
    scene: 'path-orientation-defaults',
    actorId: 'alice',
    state: unset,
  })
  const applied = await absent.submit(
    [
      bindEdit('actor', {
        operation: 'path_orientation',
        args: [false],
        options: {influence: 0.5, tilt: true},
      }),
    ],
    0,
  )
  if (!applied.ok) throw new Error(JSON.stringify(applied))
  expect(applied).toMatchObject({ok: true, receipt: {reversible: true}})
  expect(await absent.undo()).toMatchObject({ok: true})
  expect(absent.snapshot().state).toStrictEqual(before)
  expect(await absent.redo()).toMatchObject({ok: true})
  expect(readScene(absent.snapshot().state).objects.Actor).toMatchObject({
    characterPathOrient: false,
    characterPathInfluence: 0.5,
    characterPathTilt: true,
  })
})

test('migrated unwrapped clip overflow remains a history boundary', () => {
  const state = stage()
  const raw = serializeCharacterPathTimeline({
    version: 2,
    clips: [
      {
        id: 'walk',
        pathId: 'route',
        pathKey: 'Rail',
        startMs: 0,
        endMs: 3000,
        orient: true,
        progressCurve: [
          {time: 0, value: 0, interpolation: 'linear'},
          {time: 1, value: 150, interpolation: 'linear'},
        ],
      },
    ],
  })
  readScene(state).objects.Actor.characterPathClips = raw
  const removal = applySharedEdits(state, [clip('walk', {action: 'remove'})])
  expect(removal.inverse).toBeUndefined()

  const retime = applySharedEdits(state, [
    clip('walk', {startMs: 100, endMs: 2500}),
  ])
  expect(retime.inverse).toBeDefined()
  const restored = applySharedEdits(retime.state, retime.inverse!)
  expect(readScene(restored.state).objects.Actor.characterPathClips).toBe(raw)

  const normalized = applySharedEdits(state, [
    clip('walk', {progressCurve: progressRamp()}),
  ])
  expect(normalized.inverse).toBeUndefined()
})
