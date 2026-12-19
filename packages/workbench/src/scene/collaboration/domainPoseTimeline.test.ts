import {bindEdit} from '../agent/editCommands'
import {delegatedTrack} from '../agent/delegatedKeyframes'
import {serializeCustomPose} from '../poseMode/poseValue'
import {domainFixture} from './domainFixture'
import {readScene} from './domainScene'
import {createLocalEditBus} from './editBus'
import {applySharedEdits} from './domain'

const next = serializeCustomPose({Head: {rotation: [0, 1, 0, 0]}})
const edit = (operation: string, ...args: unknown[]) =>
  bindEdit('actor', {operation, args})
const key = (id: string, time: number, json = next) =>
  edit('pose_key', 'add_key', 'pose', id, time, json)
const inspect = (state: unknown) =>
  delegatedTrack(state, {objectId: 'model:Actor', propPath: ['pose']})

test('pose keys survive replay, preserve the old default, and clear without deleting transform curves', async () => {
  const state = domainFixture()
  const initial = readScene(state).objects.Actor.pose
  const options = {scene: 'pose', actorId: 'artist'}
  const bus = createLocalEditBus({...options, state})
  const edits = [
    edit('transform_key', 'add_key', 'position.x', 'x', 0, 1),
    key('first', 1),
  ]
  expect(await bus.preflight(edits, 0)).toMatchObject({
    ok: true,
    scope: {
      writes: expect.arrayContaining([
        'pose:actor',
        'sequence:Actor',
        'skeleton:embedded:actor',
      ]),
    },
  })
  expect(await bus.submit(edits, 0)).toMatchObject({ok: true})
  expect(readScene(bus.snapshot().state).objects.Actor.defaultPose).toBe(
    initial,
  )
  expect(await bus.submit([key('second', 2)], 1)).toMatchObject({
    ok: true,
    receipt: {reversible: true},
  })
  const restored = createLocalEditBus({
    ...options,
    state: undefined,
    restore: JSON.parse(JSON.stringify(bus.record())),
  })
  expect(inspect(restored.snapshot().state).frames).toHaveLength(2)
  expect(await restored.undo()).toMatchObject({ok: true})
  expect(inspect(restored.snapshot().state).frames).toMatchObject([
    {position: 1, value: next},
  ])
  expect(await restored.undo()).toMatchObject({ok: true})
  expect(restored.snapshot().state).toEqual(state)
  expect(await restored.redo()).toMatchObject({ok: true})
  expect(await restored.submit([edit('pose_clear')], 5)).toMatchObject({
    ok: true,
  })
  const final = restored.snapshot().state
  expect(readScene(final).objects.Actor).toEqual({defaultPose: initial})
  expect(inspect(final).sequenced).toBe(false)
  expect(
    delegatedTrack(final, {
      objectId: 'model:Actor',
      propPath: ['position', 'x'],
    }).frames,
  ).toHaveLength(1)
})

test('keying consumes only the matching pending pose and supports replace, move, delete and discard', () => {
  const state = domainFixture()
  readScene(state).objects.Actor.poseAdjustments = JSON.stringify({
    1: next,
    2: next,
  })
  const result = applySharedEdits(state, [
    key('one', 1),
    edit('pose_key', 'key', 'pose', 'one', next),
    edit('pose_key', 'move_key', 'pose', 'one', 3),
  ])
  expect(readScene(result.state).objects.Actor.poseAdjustments).toBe(
    JSON.stringify({2: next}),
  )
  expect(inspect(result.state).frames[0].position).toBe(3)
  const cleared = applySharedEdits(result.state, [
    edit('pose_key', 'delete_key', 'pose', 'one'),
    edit('pose_discard'),
    edit('pose_default', next),
  ])
  expect(inspect(cleared.state).sequenced).toBe(false)
  expect(readScene(cleared.state).objects.Actor).toMatchObject({
    defaultPose: next,
  })
  expect(readScene(cleared.state).objects.Actor.poseAdjustments).toBeUndefined()
})

test('rejects forged poses, collisions, out of bounds times and locked skeleton owners atomically', () => {
  const state = domainFixture()
  for (const json of [
    '{}',
    '{"kind":"lib","id":"forged"}',
    serializeCustomPose({Head: {rotation: [0, 0, 0, 0]}}),
    serializeCustomPose({Missing: {position: [1, 2, 3]}}),
  ])
    expect(() => applySharedEdits(state, [key('bad', 1, json)])).toThrow()
  expect(() => applySharedEdits(state, [key('a', 1), key('b', 1)])).toThrow()
  expect(() => applySharedEdits(state, [key('a', 11)])).toThrow()
  const {objects} = readScene(state)
  const entries = JSON.parse(String(objects.Placements.list))
  const actor = entries.find((e: {uid: string}) => e.uid === 'actor')
  actor.skeletonId = 'rig'
  entries.push({...actor, uid: 'other', key: 'Other'})
  objects.Placements.list = JSON.stringify(entries)
  objects.Other = {...objects.Actor, locked: true}
  expect(() => applySharedEdits(state, [key('a', 1)])).toThrow()
  delete objects.Other.locked
  expect(applySharedEdits(state, [key('a', 1)]).writes).toContain('pose:other')
  expect(readScene(state).tracks).toEqual({})
})

test('contact pins follow mounted models, reserve their transforms and reject overlapping or cyclic bindings', () => {
  const state = domainFixture()
  const row = {
    contactId: 'pin',
    limb: 'leftHand',
    point: {x: 0, y: 1, z: 2},
    targetId: 'model:Box',
    startMs: 0,
    endMs: 500,
    fadeMs: 20,
    weight: 1,
  }
  const add = (extra: Partial<typeof row> = {}) =>
    edit(
      'pose_contact',
      extra.contactId ?? 'pin',
      JSON.stringify({...row, ...extra}),
    )
  const result = applySharedEdits(state, [add()])
  expect(result.reads).toContain('transform:box')
  const moved = applySharedEdits(result.state, [edit('position', 2, 0, 0)])
  expect(moved.reads).toContain('transform:box')
  expect(readScene(moved.state).objects.Actor.animationContacts).toBeDefined()
  expect(readScene(result.state).drivers.referencedModels).toContain('Box')
  expect(() =>
    applySharedEdits(result.state, [add({contactId: 'pin2'})]),
  ).toThrow()
  expect(() =>
    applySharedEdits(state, [add({targetId: 'model:Actor'})]),
  ).toThrow()
  expect(() =>
    applySharedEdits(state, [add({targetId: 'model:Unknown'})]),
  ).toThrow()
  expect(() => applySharedEdits(state, [add({weight: 2})])).toThrow()
  expect(() => applySharedEdits(state, [add({fadeMs: 251})])).toThrow()
  const removed = applySharedEdits(result.state, [
    edit('pose_contact', 'pin', ''),
  ])
  expect(readScene(removed.state).objects.Actor.animationContacts).toBe('')
  expect(readScene(removed.state).items.get('actor')?.operations).toEqual(
    expect.arrayContaining(['position', 'rotate', 'scale', 'delete']),
  )
  expect(readScene(removed.state).drivers.referencedModels.has('Box')).toBe(
    false,
  )
})

test('default poses, pending poses, and cleared keys preserve placement edits', () => {
  const state = domainFixture()
  readScene(state).objects.Actor.poseAdjustments = JSON.stringify({1: next})
  const saved = applySharedEdits(state, [edit('pose_default', next)])
  const keyed = applySharedEdits(saved.state, [key('one', 1)])
  const cleared = applySharedEdits(keyed.state, [edit('pose_clear')])
  for (const snapshot of [saved.state, keyed.state, cleared.state]) {
    const {operations} = readScene(snapshot).items.get('actor')!
    expect(operations).toEqual(
      expect.arrayContaining([
        'position',
        'rotate',
        'scale',
        'delete',
        'transform_key',
      ]),
    )
    // The catalog determines compatibility at preflight, including pose tracks.
    expect(operations).toContain('replace_model')
    const catalog = {
      models: new Set(['figure', 'other', 'static']),
      animationCatalog: {
        modelRigs: new Map([
          ['figure', 'human'],
          ['other', 'human'],
          ['static', 'static'],
        ]),
        clips: new Map(),
        rigBones: new Map([['human', new Set(['Head'])]]),
      },
    }
    expect(() =>
      applySharedEdits(snapshot, [edit('replace_model', 'static')], catalog),
    ).toThrow(/骨架/)
    const replaced = readScene(
      applySharedEdits(snapshot, [edit('replace_model', 'other')], catalog)
        .state,
    )
    expect(replaced.objects.Actor).toEqual(readScene(snapshot).objects.Actor)
    expect(replaced.tracks.Actor).toEqual(readScene(snapshot).tracks.Actor)
    const moved = applySharedEdits(snapshot, [edit('position', 1, 2, 3)])
    expect(readScene(moved.state).objects.Actor.position).toEqual({
      x: 1,
      y: 2,
      z: 3,
    })
    const deleted = applySharedEdits(moved.state, [edit('delete')])
    expect(readScene(deleted.state).items.has('actor')).toBe(false)
    expect(readScene(deleted.state).tracks.Actor).toBeUndefined()
    expect(deleted.removed).toContain('pose:actor')
  }
  expect(readScene(keyed.state).items.get('actor')?.operations).not.toContain(
    'pose_preset',
  )
  expect(readScene(keyed.state).tracks.Actor).toBeDefined()
})

test('gesture curves coexist with transforms and static poses, but never orphan tracks on deletion', () => {
  const context = {
    models: new Set(['figure']),
    animationCatalog: {
      modelRigs: new Map([['figure', 'human']]),
      clips: new Map(),
    },
  }
  const keyed = applySharedEdits(
    domainFixture(),
    [edit('gesture', 'add_key', 'gestureR', 'right', 1, '')],
    context,
  )
  expect(readScene(keyed.state).items.get('actor')?.operations).toEqual(
    expect.arrayContaining([
      'position',
      'rotate',
      'scale',
      'pose_preset',
      'add_bone_track',
      'delete',
    ]),
  )
  const moved = applySharedEdits(
    keyed.state,
    [edit('transform_key', 'add_key', 'position.x', 'move', 1, 4)],
    context,
  )
  expect(readScene(moved.state).items.get('actor')?.operations).not.toContain(
    'delete',
  )
  const deleted = applySharedEdits(keyed.state, [edit('delete')], context)
  expect(deleted.removed).toContain('sequence:Actor')
  expect(readScene(deleted.state).tracks.Actor).toBeUndefined()
})
