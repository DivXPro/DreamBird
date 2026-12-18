import {bindEdit} from '../agent/editCommands'
import {applySharedEdits} from './domain'
import {domainFixture} from './domainFixture'
import {readScene} from './domainScene'
import {createLocalEditBus} from './editBus'
import {createSharedAuthority} from './authority'
import {pose} from './domainAnimation'

const preset = (bones: unknown) =>
  bindEdit('actor', {operation: 'pose_preset', args: [JSON.stringify(bones)]})
const command = preset({Head: {rotation: [0, 1, 0, 0]}})
const scene = 'presets'

test('resolved pose components are durable, reversible and request skeleton leases', async () => {
  const state = domainFixture()
  const options = {scene, actorId: 'artist'}
  const bus = createLocalEditBus({...options, state})
  expect(await bus.preflight([command], 0)).toMatchObject({
    ok: true,
    scope: {writes: ['pose:actor', 'skeleton:embedded:actor']},
  })
  expect(await bus.submit([command], 0)).toMatchObject({
    ok: true,
    receipt: {reversible: true},
  })
  const restored = createLocalEditBus({
    ...options,
    state: undefined,
    restore: JSON.parse(JSON.stringify(bus.record())),
  })
  expect(pose(readScene(restored.snapshot().state).objects.Actor.pose)).toEqual(
    {Head: {rotation: [0, 1, 0, 0]}},
  )
  expect(await restored.undo()).toMatchObject({ok: true})
  expect(restored.snapshot().state).toEqual(state)
})

test('unknown bones, forged payloads and non-unit rotations never reach an authored pose', () => {
  for (const bones of [
    {},
    {Neck: {rotation: [0, 1, 0, 0]}},
    {Head: {rotation: [0, 0, 0, 0]}},
    {Head: {position: [1, 2]}},
    {Head: {scale: [1, 1, 1]}},
    {kind: 'lib', id: 'local-file'},
  ]) {
    expect(() => applySharedEdits(domainFixture(), [preset(bones)])).toThrow()
  }
})

test('pose presets reject locked shared skeleton owners and insufficient delegation', () => {
  const state = domainFixture()
  const {objects} = readScene(state)
  const list = JSON.parse(String(objects.Placements.list))
  const actor = list.find((entry: {key: string}) => entry.key === 'Actor')
  actor.skeletonId = 'rig'
  list.push({...actor, key: 'Other', uid: 'other'})
  objects.Placements.list = JSON.stringify(list)
  objects.Other = {...objects.Actor, locked: true}
  expect(() => applySharedEdits(state, [command])).toThrow()
  delete objects.Other.locked
  expect(applySharedEdits(state, [command]).writes).toContain('pose:other')
  const host = createSharedAuthority({scene, state, now: () => 10, ttl: 30})
  expect(
    host.handle(
      {
        scene,
        type: 'agent',
        id: 'bot',
        session: 'test',
        delegation: {
          operations: ['pose_preset'],
          resources: [
            'pose:actor',
            'skeleton:rig',
            'asset:figure',
            'binding:actor',
            'object:actor',
            'transform:actor',
          ],
          expires: 50,
          from: 'owner',
          maxEdits: 1,
        },
      },
      {
        kind: 'acquire',
        intent: {kind: 'edit', edits: [command]},
        base: 0,
        incarnation: host.record().incarnation,
      },
    ),
  ).toMatchObject({code: 'DENIED'})
})

const catalog = {
  models: new Set(['hero', 'chair']),
  animationCatalog: {
    modelRigs: new Map([['hero', 'human']]),
    rigBones: new Map([['human', new Set(['Head', 'Arm'])]]),
    clips: new Map<string, {rig: string; durationMs: number}>(),
  },
}
const place = (id = 'hero') =>
  bindEdit('fresh', {
    operation: 'place_model',
    args: [id, [0, 0, 0]],
    options: {name: 'Newcomer'},
  })
const firstPose = {...command, uid: 'fresh'}

test('a newly placed registered actor accepts a first pose and restores missing channels on undo', async () => {
  const options = {scene, actorId: 'alice', domainContext: catalog}
  const bus = createLocalEditBus({...options, state: domainFixture()})
  expect(await bus.submit([place()], 0)).toMatchObject({ok: true})
  const initial = bus.snapshot().state
  const actor = readScene(initial).items.get('fresh')!
  expect(actor.operations).toContain('pose_preset')
  expect(actor.operations).not.toContain('fk')
  expect(await bus.submit([firstPose], 1)).toMatchObject({
    ok: true,
    receipt: {reversible: true},
  })
  const posed = bus.snapshot().state
  const another = {...preset({Arm: {position: [1, 2, 3]}}), uid: 'fresh'}
  expect(await bus.submit([another], 2)).toMatchObject({ok: true})
  const restored = createLocalEditBus({
    ...options,
    state: undefined,
    restore: JSON.parse(JSON.stringify(bus.record())),
  })
  const after = readScene(restored.snapshot().state)
  expect(pose(after.objects.Newcomer.pose)).toEqual({
    Head: {rotation: [0, 1, 0, 0]},
    Arm: {position: [1, 2, 3]},
  })
  expect(await restored.undo()).toMatchObject({ok: true})
  expect(restored.snapshot().state).toEqual(posed)
  expect(await restored.undo()).toMatchObject({ok: true})
  expect(restored.snapshot().state).toEqual(initial)
  expect(await restored.redo()).toMatchObject({ok: true})
  expect(restored.snapshot().state).toEqual(posed)
})

test('a saved rig marker cannot authorize unknown bones, changed catalogs or a static model', () => {
  const {state} = applySharedEdits(domainFixture(), [place()], catalog)
  const unknown = {...preset({Foot: {position: [0, 0, 0]}}), uid: 'fresh'}
  expect(() => applySharedEdits(state, [unknown], catalog)).toThrow()
  expect(() => applySharedEdits(state, [firstPose])).toThrow()
  expect(() =>
    applySharedEdits(state, [firstPose], {
      ...catalog,
      animationCatalog: {
        ...catalog.animationCatalog,
        modelRigs: new Map([['hero', 'alien']]),
      },
    }),
  ).toThrow()
  readScene(state).objects.Newcomer.locked = true
  expect(() => applySharedEdits(state, [firstPose], catalog)).toThrow()
  const chair = applySharedEdits(domainFixture(), [place('chair')], catalog)
  const {objects, items} = readScene(chair.state)
  expect(items.get('fresh')?.operations).not.toContain('pose_preset')
  const entries = JSON.parse(String(objects.Placements.list))
  entries.find((e: {uid: string}) => e.uid === 'fresh').poseRigId = 'human'
  objects.Placements.list = JSON.stringify(entries)
  expect(() => applySharedEdits(chair.state, [firstPose], catalog)).toThrow()
})
