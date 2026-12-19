import {FullbodySolver} from '@dreamerbird/threeik/fullbody'
import {sampleActionEditorChannels} from '../actionEditor/keys'
import {bindEdit} from '../agent/editCommands'
import {applySharedEdits, configureSharedIK} from './domain'
import {animation, pose} from './domainAnimation'
import {domainFixture} from './domainFixture'
import {readScene} from './domainScene'

test('new strip and channels survive reload, keep the declared samples and reject stale inserts', () => {
  const state = domainFixture()
  const create = bindEdit('film', {
    operation: 'action_create',
    args: ['main', 'second', 'jump', 2, 2, 'position', [0, 0, 0]],
  })
  const add = bindEdit('film', {
    operation: 'action_key',
    args: ['position', 1, [2, 0, 0]],
    options: {strip: 'second', keyId: 'landing'},
  })
  const insert = bindEdit('film', {
    operation: 'action_key',
    args: ['scale', 0, [2, 2, 2]],
    options: {strip: 'second', keyId: 'grow'},
  })
  const change = applySharedEdits(state, [create, add, insert])
  expect(change.exclusive).toBe(true)
  expect(change.writes).toContain('action:jump')
  const doc = animation(
    readScene(JSON.parse(JSON.stringify(change.state))).objects.Film
      .animationTracks,
  )!
  expect(doc.tracks[0].strips[1].objectChannels).toEqual(['position', 'scale'])
  expect(
    sampleActionEditorChannels(doc.actions![1].channels, 500).object,
  ).toMatchObject({position: {x: 1}, scale: {x: 2}})
  const removed = applySharedEdits(change.state, [
    bindEdit('film', {
      operation: 'action_delete',
      args: ['scale', 0],
      options: {strip: 'second'},
    }),
  ])
  expect(
    animation(readScene(removed.state).objects.Film.animationTracks)!.tracks[0]
      .strips[1].objectChannels,
  ).toEqual(['position'])
  expect(() => applySharedEdits(change.state, [add])).toThrow()
  expect(() => applySharedEdits(change.state, [create])).toThrow()
  expect(() => applySharedEdits(state, [create, add, insert, add])).toThrow()
  expect(
    animation(readScene(state).objects.Film.animationTracks)!.tracks[0].strips,
  ).toHaveLength(1)
})

test('authoring a native path or camera curve can start from an empty sequence', () => {
  const state = domainFixture()
  const {objects} = readScene(state)
  objects.Paths = {
    list: JSON.stringify([{pathKey: 'Rail', characterPathId: 'rail'}]),
  }
  objects.Rail = {
    points: JSON.stringify([
      {key: 'A', position: {x: 0, y: 0, z: 0}},
      {key: 'B', position: {x: 1, y: 0, z: 0}},
    ]),
  }
  objects.Cameras = {list: JSON.stringify([{cameraKey: 'Shot'}])}
  objects.Shot = {fov: 45}
  for (const [operation, key, prop, value] of [
    ['path', 'Rail', 'progress', 0.5],
    ['camera', 'Shot', 'fov', 70],
  ] as const) {
    const edit = (method: string, ...args: unknown[]) =>
      bindEdit(operation + ':' + key, {
        operation,
        args: [method, prop, 'start', ...args],
      })
    const add = edit('add_key', 0, value)
    const next = applySharedEdits(state, [
      add,
      edit('curve', 'bezier', [0.4, 0.25, 0.7, 0.8]),
    ])
    expect(readScene(next.state).tracks[key]).toMatchObject({
      trackData: {
        ['curve-' + prop]: {
          keyframes: {byId: {start: {value, handles: [0.4, 0.25, 0.7, 0.8]}}},
        },
      },
    })
    expect(() => applySharedEdits(next.state, [add])).toThrow()
    expect(() =>
      applySharedEdits(next.state, [edit('curve', 'bezier', [2, 0, 0, 0])]),
    ).toThrow()
    expect(
      readScene(applySharedEdits(next.state, [edit('delete_key')]).state)
        .tracks[key],
    ).toBeUndefined()
  }
})

test('fullbody IK changes the chain above a local root and never trusts unknown points', () => {
  configureSharedIK(FullbodySolver)
  const state = domainFixture()
  const {objects, entries} = readScene(state)
  const rig = {
    parents: {Upper: null, Middle: 'Upper', Hand: 'Middle'},
    points: {hand: {root: 'Middle', bone: 'Hand'}},
    scale: 1,
  }
  objects.Placements.list = JSON.stringify(
    entries.map((entry) => (entry.key === 'Actor' ? {...entry, rig} : entry)),
  )
  const bones = Object.fromEntries(
    ['Upper', 'Middle', 'Hand'].map((name, i) => [
      name,
      {position: [i ? 1 : 0, 0, 0], rotation: [0, 0, 0, 1]},
    ]),
  )
  objects.Actor.pose = JSON.stringify({kind: 'custom', bones})
  const solve = (id: string) =>
    applySharedEdits(state, [
      bindEdit('actor', {
        operation: 'ik',
        args: [id, [1, 1, 0]],
        options: {mode: 'fullbody'},
      }),
    ])
  const result = solve('hand')
  expect(
    pose(readScene(result.state).objects.Actor.pose)!.Upper.position,
  ).not.toEqual(bones.Upper.position)
  expect(
    pose(readScene(result.state).objects.Actor.pose)!.Upper.rotation,
  ).not.toEqual(bones.Upper.rotation)
  expect(result.writes).toContain('pose:actor')
  expect(() => solve('unknown')).toThrow()
})

test('fullbody IK persists a reach beyond the length of the bone chain', () => {
  configureSharedIK(FullbodySolver)
  const state = domainFixture()
  const {objects, entries} = readScene(state)
  const rig = {
    parents: {Root: null, Hand: 'Root'},
    points: {hand: {root: 'Root', bone: 'Hand'}},
    scale: 1,
  }
  objects.Placements.list = JSON.stringify(
    entries.map((entry) => (entry.key === 'Actor' ? {...entry, rig} : entry)),
  )
  objects.Actor.pose = JSON.stringify({
    kind: 'custom',
    bones: {
      Root: {position: [0, 0, 0], rotation: [0, 0, 0, 1]},
      Hand: {position: [1, 0, 0], rotation: [0, 0, 0, 1]},
    },
  })
  const result = applySharedEdits(state, [
    bindEdit('actor', {
      operation: 'ik',
      args: ['hand', [1.2, 0, 0]],
      options: {mode: 'fullbody'},
    }),
  ])
  const next = readScene(result.state).objects.Actor
  const solved = pose(next.pose)!
  expect(solved.Root.position![0] + solved.Hand.position![0]).toBeCloseTo(
    1.2,
    3,
  )
  expect(next.position).toEqual(objects.Actor.position)
})

test('an animated solid remains editable and removing the last new strip releases its driven transforms', () => {
  const original = domainFixture()
  const state = applySharedEdits(original, [
    bindEdit('box', {
      operation: 'action_create',
      args: ['objects', 'slide', 'new', 0, 1, 'position', [1, 0, 0]],
    }),
  ]).state
  const target = readScene(state).items.get('box')!
  expect(target.operations).toEqual(
    expect.arrayContaining(['meshEdit', 'material', 'texture', 'remove_strip']),
  )
  expect(target.operations).not.toContain('position')
  const removed = applySharedEdits(state, [
    bindEdit('box', {operation: 'remove_strip', args: ['slide']}),
  ])
  expect(removed.state).toEqual(original)
  expect(removed.removed).toContain('action:new')
})

test('new paths are registered atomically, accept subsequent point edits and reject collisions', () => {
  const state = domainFixture()
  const points = JSON.stringify([
    {key: 'P1', position: {x: 0, y: 0, z: 0}},
    {key: 'P2', position: {x: 1, y: 2, z: 0}},
  ])
  const create = (name: string, id: string) =>
    bindEdit('path:' + name, {operation: 'path_create', args: [id, points]})
  const next = applySharedEdits(state, [
    create('Route', 'route-id'),
    bindEdit('path:Route', {
      operation: 'path',
      args: ['point', 'P2', [1, 3, 0]],
    }),
  ])
  expect(next.exclusive).toBe(true)
  expect(next.created).toEqual(['path:Route'])
  const index = readScene(next.state)
  expect(index.paths.has('Route')).toBe(true)
  expect(JSON.parse(String(index.objects.Route.points))[1].position.y).toBe(3)
  expect(() =>
    applySharedEdits(next.state, [create('Other', 'route-id')]),
  ).toThrow()
  expect(() =>
    applySharedEdits(next.state, [create('Box', 'other-id')]),
  ).toThrow()
  expect(() =>
    applySharedEdits(next.state, [create('Route', 'new-id')]),
  ).toThrow()
  expect(readScene(state).objects.Paths).toBeUndefined()
})

test('fullbody IK resolves several registered limbs together and rejects duplicate, missing and out-of-chain targets', () => {
  configureSharedIK(FullbodySolver)
  const state = domainFixture()
  const {objects, entries} = readScene(state)
  const rig = {
    parents: {
      Torso: null,
      Left: 'Torso',
      Right: 'Torso',
      HandL: 'Left',
      HandR: 'Right',
      Other: null,
      OtherHand: 'Other',
    },
    points: {
      left: {bone: 'HandL', root: 'Left'},
      right: {bone: 'HandR', root: 'Right'},
      bad: {bone: 'HandL', root: 'Right'},
      other: {bone: 'OtherHand', root: 'Other'},
    },
    scale: 1,
  }
  objects.Placements.list = JSON.stringify(
    entries.map((e) => (e.key === 'Actor' ? {...e, rig} : e)),
  )
  const bones = Object.fromEntries(
    Object.keys(rig.parents).map((name, i) => [
      name,
      {position: [i === 0 ? 0 : i % 2 ? -1 : 1, 0, 0], rotation: [0, 0, 0, 1]},
    ]),
  )
  objects.Actor.pose = JSON.stringify({kind: 'custom', bones})
  const apply = (id: string, mode = 'fullbody') =>
    applySharedEdits(state, [
      bindEdit('actor', {
        operation: 'ik',
        args: ['left', [-1, 1, 0]],
        options: {mode, targets: JSON.stringify([[id, [1, 0, 1]]])},
      }),
    ])
  const result = apply('right')
  const updated = pose(readScene(result.state).objects.Actor.pose)!
  expect(updated.Left.rotation).not.toEqual(bones.Left.rotation)
  expect(updated.Right.rotation).not.toEqual(bones.Right.rotation)
  expect(() => apply('left')).toThrow()
  expect(() => apply('missing')).toThrow()
  expect(() => apply('bad')).toThrow()
  expect(() => apply('other')).toThrow('IK 控制点不属于同一骨架根')
  expect(() => apply('right', 'local')).toThrow()
})

test('registered model slots isolate scalar and texture edits, retain slot identity through undo and protect the asset', () => {
  const state = domainFixture()
  const {objects, entries} = readScene(state)
  objects.Placements.list = JSON.stringify(
    entries.map((e) =>
      e.key === 'Actor' ? {...e, materialSlots: ['body', 'hair']} : e,
    ),
  )
  const context = {textures: new Set(['tex'])}
  const paint = bindEdit('actor', {
    operation: 'material',
    args: ['#224488'],
    options: {slot: 'hair'},
  })
  const texture = bindEdit('actor', {
    operation: 'texture',
    args: ['mapBlobId', 'tex'],
    options: {slot: 'hair'},
  })
  const first = applySharedEdits(state, [paint], context)
  expect(first.reads).toContain('asset:figure')
  const second = applySharedEdits(first.state, [texture], context)
  expect(readScene(second.state).objects.Actor.materialOverrides).toEqual({
    hair: {color: '#224488', mapBlobId: 'tex'},
  })
  const undo = applySharedEdits(second.state, second.inverse!, context)
  expect(undo.state).toStrictEqual(first.state)
  expect(() =>
    applySharedEdits(state, [
      bindEdit('actor', {
        operation: 'material',
        args: ['#ff9988'],
        options: {slot: 'absent'},
      }),
    ]),
  ).toThrow()
})
