import {bindEdit} from '../agent/editCommands'
import {createSharedAuthority} from './authority'
import {animation} from './domainAnimation'
import {domainFixture} from './domainFixture'
import {readScene} from './domainScene'
import {createLocalEditBus} from './editBus'
import type {SharedActor, SharedIntent} from './shared'

const settings = {state: domainFixture(), scene: 'catalog', actorId: 'alice'}
const domainContext = {
  animationCatalog: {
    modelRigs: new Map([['figure', 'human']]),
    clips: new Map([
      ['walk', {rig: 'human', durationMs: 1000}],
      ['alien', {rig: 'alien', durationMs: 2000}],
    ]),
  },
}
const track = bindEdit('actor', {operation: 'add_bone_track', args: ['legs']})
const arms = bindEdit('actor', {operation: 'add_bone_track', args: ['arms']})
const remove = bindEdit('actor', {
  operation: 'remove_bone_track',
  args: ['legs'],
})
const clip = (asset = 'walk', duration = 800, start = 0, id = 'step') =>
  bindEdit('actor', {
    operation: 'insert_strip',
    args: ['legs', id, asset, start, duration, 2],
  })

test('trusted animation catalog checks target rig, timing and overlap atomically', async () => {
  const offline = createLocalEditBus(settings)
  expect(
    offline.describeEdits().some((d) => d.operation === 'insert_strip'),
  ).toBe(false)
  expect(await offline.submit([track, clip()], 0)).toMatchObject({ok: false})
  const bus = createLocalEditBus({...settings, domainContext})
  expect(
    bus.describeEdits().find((d) => d.operation === 'insert_strip'),
  ).toMatchObject({runtime: 'animations', permission: 'scene'})
  for (const invalid of [
    clip('unregistered'),
    clip('alien'),
    clip('walk', 1100),
    clip('walk', 1000, 9000),
  ]) {
    expect(await bus.submit([track, invalid], 0)).toMatchObject({ok: false})
    expect(bus.snapshot().revision).toBe(0)
  }
  expect(await bus.submit([track, clip()], 0)).toMatchObject({
    ok: true,
    receipt: {
      reads: expect.arrayContaining(['asset:walk', 'asset:figure']),
      reversible: true,
    },
  })
  expect(
    await bus.submit([clip('walk', 500, 100, 'conflict')], 1),
  ).toMatchObject({ok: false})
  const reopened = createLocalEditBus({
    ...settings,
    domainContext,
    restore: bus.record(),
  })
  const doc = animation(
    readScene(reopened.snapshot().state).objects.Actor.animationTracks,
  )
  expect(doc?.tracks).toMatchObject([
    {
      id: 'legs',
      kind: 'bone',
      strips: [
        {
          assetId: 'walk',
          id: 'step',
          sourceDurationMs: 1000,
          sourceOutMs: 800,
          repeat: 2,
        },
      ],
    },
  ])
})

test('track and strip blend history restores exact animation state after reopen', async () => {
  const state = domainFixture()
  const strip = {assetId: 'walk', sourceInMs: 0, sourceOutMs: 1000}
  state.sheetsById.Scene.staticOverrides.byObject.Actor.animationTracks =
    JSON.stringify({
      version: 2,
      tracks: [
        {
          id: 'base',
          kind: 'bone',
          strips: [{...strip, id: 'first', startMs: 0}],
        },
        {
          id: 'overlay',
          kind: 'bone',
          strips: [{...strip, id: 'second', startMs: 500}],
        },
      ],
    })
  const options = {...settings, state}
  const bus = createLocalEditBus(options)
  const edits = [
    bindEdit('actor', {
      operation: 'blend_track',
      args: ['overlay'],
      options: {mode: 'additive', weight: 0.5},
    }),
    bindEdit('actor', {
      operation: 'blend_strip',
      args: ['second'],
      options: {
        mask: 'left_arm',
        influence: 0.75,
        fade_in: 0.1,
        auto_crossfade: true,
      },
    }),
  ]
  for (const operation of ['blend_track', 'blend_strip'])
    expect(
      bus.describeEdits().find((edit) => edit.operation === operation),
    ).toMatchObject({history: 'conditional'})
  const move = bindEdit('box', {operation: 'position', args: [1, 0, 0]})
  expect(await bus.submit([move], 0)).toMatchObject({ok: true})
  const before = bus.snapshot().state
  expect(await bus.preview(edits, 1)).toMatchObject({
    ok: true,
    reversible: true,
  })
  expect(await bus.submit(edits, 1)).toMatchObject({
    ok: true,
    receipt: {reversible: true},
  })
  const mixed = bus.snapshot().state
  const actor = readScene(mixed).objects.Actor
  expect(animation(actor.animationTracks)?.tracks[1]).toMatchObject({
    blend: 'additive',
    influence: 0.5,
    strips: [
      {mask: 'left_arm', influence: 0.75, blendInMs: 100, autoCrossfade: true},
    ],
  })
  const reopened = createLocalEditBus({
    ...options,
    state: undefined,
    restore: JSON.parse(JSON.stringify(bus.record())),
  })
  expect(reopened.snapshot().state).toEqual(mixed)
  expect(await reopened.undo()).toMatchObject({ok: true})
  expect(reopened.snapshot().state).toEqual(before)
  expect(await reopened.undo()).toMatchObject({ok: true})
  expect(reopened.snapshot().state).toEqual(state)
  expect(await reopened.redo()).toMatchObject({ok: true})
  expect(await reopened.redo()).toMatchObject({ok: true})
  expect(reopened.snapshot().state).toEqual(mixed)
})

test('bone track names follow track IDs through undo and redo', async () => {
  const bus = createLocalEditBus({...settings, domainContext})
  expect(await bus.submit([track, arms], 0)).toMatchObject({ok: true})
  const before = bus.snapshot().state
  const rename = bindEdit('actor', {
    operation: 'rename_track',
    args: ['arms', '上肢动作'],
  })
  expect(await bus.submit([rename], 1)).toMatchObject({
    ok: true,
    receipt: {reversible: true},
  })
  const named = bus.snapshot().state
  expect(
    animation(readScene(named).objects.Actor.animationTracks)?.tracks,
  ).toEqual([
    {id: 'legs', kind: 'bone', strips: []},
    {id: 'arms', kind: 'bone', name: '上肢动作', strips: []},
  ])
  expect(await bus.undo()).toMatchObject({ok: true})
  expect(bus.snapshot().state).toEqual(before)
  expect(await bus.redo()).toMatchObject({ok: true})
  expect(bus.snapshot().state).toEqual(named)
})

test('empty bone track removal preserves neighbors and versions each deletion', async () => {
  const bus = createLocalEditBus({...settings, domainContext})
  expect(await bus.submit([track, arms], 0)).toMatchObject({ok: true})
  expect(await bus.submit([remove], 0)).toMatchObject({ok: false})
  expect(await bus.submit([remove], 1)).toMatchObject({ok: true})
  const snapshot = bus.snapshot()
  expect(snapshot.versions['track:["actor","legs"]']).toMatchObject({
    generation: 2,
    revision: 2,
  })
  expect(
    animation(readScene(snapshot.state).objects.Actor.animationTracks)?.tracks,
  ).toEqual([{id: 'arms', kind: 'bone', strips: []}])
  const last = bindEdit('actor', {
    operation: 'remove_bone_track',
    args: ['arms'],
  })
  expect(await bus.submit([last], 2)).toMatchObject({ok: true})
  expect(
    readScene(bus.snapshot().state).objects.Actor.animationTracks,
  ).toBeUndefined()
})

test('missing and populated tracks reject the entire batch', async () => {
  const bus = createLocalEditBus({...settings, domainContext})
  expect(await bus.submit([arms], 0)).toMatchObject({ok: true})
  expect(await bus.submit([remove], 1)).toMatchObject({ok: false})
  expect(await bus.submit([track, clip(), remove], 1)).toMatchObject({
    ok: false,
  })
  expect(bus.snapshot().revision).toBe(1)
  expect(await bus.submit([track, clip()], 1)).toMatchObject({ok: true})
  expect(await bus.submit([remove], 2)).toMatchObject({ok: false})
  expect(bus.snapshot().revision).toBe(2)
})

test('removal rejects locked owners, locked tracks and object tracks', async () => {
  for (const [locked, target] of [
    [true, {kind: 'bone'}],
    [false, {kind: 'bone', locked: true}],
    [false, {kind: 'object'}],
  ] as const) {
    const state = domainFixture()
    const {objects} = readScene(state)
    objects.Actor.locked = locked
    objects.Actor.animationTracks = JSON.stringify({
      version: 2,
      tracks: [
        {id: 'legs', ...target, strips: []},
        {id: 'arms', kind: 'bone', strips: []},
      ],
    })
    const bus = createLocalEditBus({...settings, domainContext, state})
    expect(await bus.submit([remove], 0)).toMatchObject({ok: false})
    expect(bus.snapshot().revision).toBe(0)
  }
})

test('delegation for adding clips does not authorize track creation or scene-wide writes', () => {
  const host = createSharedAuthority({
    scene: settings.scene,
    state: domainFixture(),
    domainContext,
    ttl: 20,
    now: () => 1,
  })
  const actor: SharedActor = {
    scene: settings.scene,
    session: 'assistant',
    type: 'agent',
    id: 'agent',
    delegation: {
      from: 'alice',
      expires: 100,
      operations: ['insert_strip'],
      resources: ['*'],
      maxEdits: 2,
    },
  }
  const check = () =>
    host.handle(actor, {
      kind: 'preflight',
      intent: {kind: 'edit', edits: [track, clip()]},
      base: 0,
      incarnation: host.record().incarnation,
    })
  expect(check()).toMatchObject({ok: false, code: 'DENIED'})
  actor.delegation!.operations.push('add_bone_track')
  actor.delegation!.resources = ['object:actor']
  expect(check()).toMatchObject({ok: false, code: 'DENIED'})
  actor.delegation!.resources = ['*']
  expect(check()).toMatchObject({ok: true, scope: {exclusive: true}})
})

test('clip timing, track moves and removal keep history across reopen', async () => {
  const bus = createLocalEditBus({...settings, domainContext})
  const relocate = bindEdit('actor', {
    operation: 'move_strip',
    args: ['step', 'arms'],
    options: {start: 1, source_in: 0.1, curve: [0.2, 0, 0.8, 1]},
  })
  const erase = bindEdit('actor', {operation: 'remove_strip', args: ['step']})
  const states = [bus.snapshot().state]
  const batches = [[track, arms], [clip()], [relocate], [erase], [remove]]
  for (const edits of batches) {
    expect(await bus.submit(edits, states.length - 1)).toMatchObject({
      ok: true,
      receipt: {reversible: true},
    })
    states.push(bus.snapshot().state)
  }
  const reopened = createLocalEditBus({
    ...settings,
    domainContext,
    state: undefined,
    restore: JSON.parse(JSON.stringify(bus.record())),
  })
  for (const state of states.slice(0, -1).reverse()) {
    expect(await reopened.undo()).toMatchObject({ok: true})
    expect(reopened.snapshot().state).toEqual(state)
  }
  for (const state of states.slice(1)) {
    expect(await reopened.redo()).toMatchObject({ok: true})
    expect(reopened.snapshot().state).toEqual(state)
  }
})

test('insert validates the trimmed interval against its neighbor', async () => {
  const bus = createLocalEditBus({...settings, domainContext})
  expect(await bus.submit([track, clip('walk', 400, 500)], 0)).toMatchObject({
    ok: true,
  })
  const insert = (sourceInMs: number, curve: number[]) =>
    bindEdit('actor', {
      operation: 'insert_strip',
      args: ['legs', 'trimmed', 'walk', 0, 1000, 1],
      options: {sourceInMs, curve},
    })
  const curve = [0.25, 0, 0.75, 1]
  for (const invalid of [
    insert(499, curve),
    insert(1000, curve),
    insert(500, [1, 2, 3, 4]),
  ]) {
    expect(await bus.submit([invalid], 1)).toMatchObject({ok: false})
    expect(bus.snapshot().revision).toBe(1)
  }
  expect(await bus.submit([insert(500, curve)], 1)).toMatchObject({ok: true})
  const doc = animation(
    readScene(bus.snapshot().state).objects.Actor.animationTracks,
  )
  expect(doc?.tracks[0].strips[0]).toMatchObject({
    id: 'trimmed',
    sourceInMs: 500,
    playbackCurve: curve,
  })
})

test.each([
  ['undo', 'key'],
  ['redo', 'key'],
  ['undo', 'material'],
  ['redo', 'material'],
  ['undo', 'unrelated'],
] as const)('%s preserves another author’s edit (%s)', (kind, field) => {
  const state = domainFixture()
  const {objects} = readScene(state)
  if (field === 'material') {
    const entries = JSON.parse(String(objects.Placements.list))
    entries.find(
      (entry: {key: string}) => entry.key === 'Actor',
    ).materialSlots = ['body']
    objects.Placements.list = JSON.stringify(entries)
    delete objects.Actor
  } else {
    const doc = JSON.parse(String(objects.Film.animationTracks))
    if (field === 'unrelated') {
      const strip = doc.tracks[0].strips[0]
      strip.sourceDurationMs = strip.sourceOutMs = 2000
      doc.actions[0].channels[0].keys[1].timeMs = 1001
    }
    objects.Actor.animationTracks = JSON.stringify(doc)
    delete objects.Film.animationTracks
  }
  const scene = 'test'
  const host = createSharedAuthority({
    scene,
    state,
    domainContext,
    ttl: 100,
    now: () => 1,
  })
  function run(id: string, intent: SharedIntent) {
    const actor: SharedActor = {type: 'human', scene, id, session: id}
    const {revision: base, incarnation} = host.record()
    const r = host.handle(actor, {kind: 'acquire', base, incarnation, intent})
    if (!r.ok || !r.lease) return r
    return host.handle(actor, {
      kind: 'commit',
      id: r.lease.id,
      fence: r.lease.fence,
      requestId: String(base),
    })
  }
  expect(run('alice', {kind: 'edit', edits: [track]})).toMatchObject({
    ok: true,
  })
  if (field === 'unrelated') {
    const shift = {
      uid: 'actor',
      source:
        'target | action_move("position",1.001,0.5,strip="slide",scope="all")',
    }
    expect(run('alice', {kind: 'edit', edits: [shift]})).toMatchObject({
      ok: true,
    })
    expect(run('alice', {kind: 'undo'})).toMatchObject({ok: true})
    const lamp = {uid: 'lamp', source: 'target | position(2,3,4)'}
    expect(run('bob', {kind: 'edit', edits: [lamp]})).toMatchObject({ok: true})
    expect(run('alice', {kind: 'undo'})).toMatchObject({ok: true})
    const restored = readScene(host.record().state).objects
    expect(restored.Actor.animationTracks).toBe(objects.Actor.animationTracks)
    expect(restored.Lamp.position).toMatchObject({x: 2, y: 3, z: 4})
    return
  }
  if (kind === 'redo')
    expect(run('alice', {kind: 'undo'})).toMatchObject({ok: true})
  const move = {
    uid: 'actor',
    source:
      field === 'material'
        ? 'target | material("#ff0000",slot="body")'
        : 'target | action_move("position",1,0.5,strip="slide",scope="all")',
  }
  expect(run('bob', {kind: 'edit', edits: [move]})).toMatchObject({ok: true})
  const before = host.record()
  expect(run('alice', {kind})).toMatchObject({ok: false, code: 'CONFLICT'})
  expect(host.record().revision).toBe(before.revision)
  expect(host.record().state).toEqual(before.state)
})

test('undo a key deletion before undoing track creation with reordered key properties', async () => {
  const state = domainFixture()
  const {objects} = readScene(state)
  const doc = JSON.parse(String(objects.Film.animationTracks))
  doc.actions[0].channels[0].keys[0].interpolation = 'hold'
  objects.Actor.animationTracks = JSON.stringify(doc)
  delete objects.Film.animationTracks
  const bus = createLocalEditBus({...settings, state, domainContext})
  const erase = {
    uid: 'actor',
    source: 'target | action_delete("position",0,strip="slide",scope="all")',
  }
  expect(await bus.submit([track], 0)).toMatchObject({ok: true})
  expect(await bus.submit([erase], 1)).toMatchObject({ok: true})
  expect(await bus.undo()).toMatchObject({ok: true})
  expect(await bus.undo()).toMatchObject({ok: true})
  expect(bus.snapshot().state).toEqual(state)
})
