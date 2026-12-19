import {serializeCustomPose} from '../poseMode/poseValue'
import {bindEdit} from '../agent/editCommands'
import {createLocalEditBus} from './editBus'
import {animation} from './domainAnimation'
import {domainFixture} from './domainFixture'
import {readScene} from './domainScene'
import {editCapability} from './editCapabilities'
import {createSharedAuthority} from './authority'
import type {SharedActor, SharedIntent} from './shared'

const identity = {
  position: {x: 0, y: 0, z: 0},
  scale: {x: 1, y: 1, z: 1},
  quaternion: {x: 0, y: 0, z: 0, w: 1},
}
function sample(boneName = 'Head') {
  const keys = (value: unknown) =>
    Array.from({length: 301}, (_, i) => ({
      id: String(i),
      timeMs: (i * 1000) / 30,
      value,
    }))
  return {
    fps: 30,
    layers: [
      {
        id: 'move',
        trackId: 'path',
        actionId: 'motion',
        channels: ['position', 'quaternion', 'scale'].map((kind) => ({
          kind,
          keys: keys(identity[kind as keyof typeof identity]),
        })),
      },
      {
        id: 'bones',
        trackId: 'rig',
        actionId: 'dance',
        channels: [{kind: 'bone', boneName, keys: keys(identity)}],
      },
    ],
  }
}
const command = (payload: unknown) =>
  bindEdit('actor', {
    operation: 'bake_animation',
    args: [JSON.stringify(payload)],
  })
test('a skeletal bake protects the underlying pose until undone', async () => {
  const bus = createLocalEditBus({
    scene: 'bake',
    actorId: 'artist',
    state: domainFixture(),
  })
  const pose = serializeCustomPose({Head: {rotation: [0, 1, 0, 0]}})
  const key = (...args: unknown[]) =>
    bindEdit('actor', {operation: 'pose_key', args})
  const first = key('add_key', 'pose', 'first', 1, pose)
  const second = key('add_key', 'pose', 'second', 2, pose)
  expect(await bus.submit([first], 0)).toMatchObject({ok: true})
  const before = bus.snapshot().state
  expect(await bus.submit([command(sample())], 1)).toMatchObject({ok: true})
  const baked = bus.snapshot().state
  const other = serializeCustomPose({Head: {rotation: [1, 0, 0, 0]}})
  for (const edit of [
    key('key', 'pose', 'first', other),
    second,
    key('move_key', 'pose', 'first', 3),
    key('delete_key', 'pose', 'first'),
  ]) {
    expect(await bus.preflight([edit], 2)).toMatchObject({ok: false})
    expect(await bus.submit([edit], 2)).toMatchObject({ok: false})
    expect(bus.snapshot().state).toEqual(baked)
  }
  expect(await bus.undo()).toMatchObject({ok: true})
  expect(bus.snapshot().state).toEqual(before)
  const objectOnly = sample()
  objectOnly.layers.pop()
  expect(await bus.submit([command(objectOnly)], 3)).toMatchObject({ok: true})
  expect(await bus.submit([second], 4)).toMatchObject({ok: true})
})

test('rendered frame samples become removable tracks after commit and restart', async () => {
  const options = {scene: 'bake', actorId: 'alice'}
  const state = domainFixture()
  const bus = createLocalEditBus({...options, state})
  const partial = sample()
  partial.layers[0].channels[0].keys.pop()
  for (const invalid of [sample('Missing'), partial, {...sample(), fps: 1}])
    expect(await bus.submit([command(invalid)], 0)).toMatchObject({ok: false})
  const bake = command(sample())
  expect(bake.source.length).toBeGreaterThan(32768)
  expect(await bus.submit([bake], 0)).toMatchObject({
    ok: true,
    receipt: {reversible: true},
  })
  const baked = bus.snapshot().state
  const reopened = createLocalEditBus({
    ...options,
    state: undefined,
    restore: JSON.parse(JSON.stringify(bus.record())),
  })
  const doc = () =>
    animation(
      readScene(reopened.snapshot().state).objects.Actor.animationTracks,
    )
  expect(doc()?.tracks.map((t) => t.strips[0].id)).toEqual(['move', 'bones'])
  expect(await reopened.submit([bake], 1)).toMatchObject({ok: false})
  expect(await reopened.undo()).toMatchObject({
    ok: true,
    receipt: {revision: 2},
  })
  expect(reopened.snapshot().state).toEqual(state)
  expect(await reopened.redo()).toMatchObject({
    ok: true,
    receipt: {revision: 3},
  })
  expect(reopened.snapshot().state).toEqual(baked)
  expect(
    await reopened.submit(
      ['move', 'bones'].map((id) =>
        bindEdit('actor', {operation: 'remove_strip', args: [id]}),
      ),
      3,
    ),
  ).toMatchObject({ok: true})
  expect(doc()).toBeUndefined()
})

test('unpacking the object layer preserves edits on native curves and the remaining bone layer', async () => {
  const bus = createLocalEditBus({
    scene: 'unpack',
    actorId: 'alice',
    state: domainFixture(),
  })
  expect(await bus.submit([command(sample())], 0)).toMatchObject({ok: true})
  expect(
    await bus.submit(
      [
        bindEdit('actor', {
          operation: 'unpack_transform',
          args: ['move', true],
        }),
      ],
      1,
    ),
  ).toMatchObject({ok: true})
  const current = () => readScene(bus.snapshot().state)
  const ops = current().items.get('actor')!.operations
  expect(ops).toEqual(
    expect.arrayContaining(['transform_key', 'remove_strip', 'action_key']),
  )
  expect(ops).not.toContain('position')
  const curve = () =>
    (
      current().tracks.Actor as {
        trackData: Record<
          string,
          {keyframes: {byId: Record<string, {value: number}>}}
        >
      }
    ).trackData['curve-position.x'].keyframes.byId
  const id = Object.keys(curve())[0]
  expect(
    await bus.submit(
      [
        bindEdit('actor', {
          operation: 'transform_key',
          args: ['key', 'position.x', id, 3],
        }),
      ],
      2,
    ),
  ).toMatchObject({ok: true})
  expect(
    await bus.submit(
      [bindEdit('actor', {operation: 'remove_strip', args: ['bones']})],
      3,
    ),
  ).toMatchObject({ok: true})
  expect(curve()[id].value).toBe(3)
  expect(current().objects.Actor.animationTracks).toBeUndefined()
})

test('undoing a bake cannot overwrite another editor’s animation keys', async () => {
  const scene = 'concurrent-bake'
  const alice = createLocalEditBus({
    scene,
    actorId: 'alice',
    state: domainFixture(),
  })
  expect(await alice.submit([command(sample())], 0)).toMatchObject({ok: true})
  const bob = createLocalEditBus({
    scene,
    actorId: 'bob',
    state: undefined,
    restore: alice.record(),
  })
  const key = bindEdit('actor', {
    operation: 'action_key',
    args: ['position', 0, [1, 2, 3]],
    options: {strip: 'move'},
  })
  expect(await bob.submit([key], 1)).toMatchObject({ok: true})
  const reopened = createLocalEditBus({
    scene,
    actorId: 'alice',
    state: undefined,
    restore: bob.record(),
  })
  expect(await reopened.undo()).toMatchObject({ok: false, code: 'CONFLICT'})
  expect(reopened.snapshot().state).toEqual(bob.snapshot().state)
})

test('bake preserves earlier alignment history while rejecting stale edits', async () => {
  const options = {scene: 'align-and-bake', actorId: 'alice'}
  const state = domainFixture()
  const strip = {sourceInMs: 0, sourceOutMs: 1000, sourceDurationMs: 1000}
  state.sheetsById.Scene.staticOverrides.byObject.Actor.animationTracks =
    JSON.stringify({
      version: 2,
      tracks: [
        {
          id: 'source',
          kind: 'bone',
          strips: [
            {...strip, id: 'first', assetId: 'walk', startMs: 0},
            {...strip, id: 'second', assetId: 'walk', startMs: 1000},
          ],
        },
      ],
    })
  const align = bindEdit('actor', {
    operation: 'align_strips',
    args: ['first', 'second', 200, 50, [0, 0, 0, 0]],
  })
  expect(editCapability('align_strips')).toMatchObject({history: 'conditional'})
  expect(editCapability('bake_animation')).toMatchObject({
    permission: 'scene',
    history: 'conditional',
  })
  const bus = createLocalEditBus({...options, state})
  expect(await bus.submit([align], 0)).toMatchObject({ok: true})
  const aligned = bus.snapshot().state
  const bake = command(sample())
  expect(await bus.preview([bake], 1)).toMatchObject({
    ok: true,
    reversible: true,
    scope: {exclusive: true},
  })
  expect(await bus.submit([bake], 1)).toMatchObject({ok: true})
  const baked = bus.snapshot().state
  const reopened = createLocalEditBus({
    ...options,
    state: undefined,
    restore: JSON.parse(JSON.stringify(bus.record())),
  })
  expect(
    await reopened.submit(
      [bindEdit('box', {operation: 'position', args: [1, 0, 0]})],
      1,
    ),
  ).toMatchObject({ok: false, code: 'CONFLICT'})
  expect(await reopened.undo()).toMatchObject({ok: true})
  expect(reopened.snapshot().state).toEqual(aligned)
  expect(await reopened.undo()).toMatchObject({ok: true})
  expect(reopened.snapshot().state).toEqual(state)
  expect(await reopened.redo()).toMatchObject({ok: true})
  expect(reopened.snapshot().state).toEqual(aligned)
  expect(await reopened.redo()).toMatchObject({ok: true})
  expect(reopened.snapshot().state).toEqual(baked)
  expect(() =>
    createLocalEditBus({
      ...options,
      state: undefined,
      restore: {...bus.record(), historyBarrier: 2},
    }),
  ).toThrow('Inconsistent authority record.')

  const legacy = bus.record()
  delete legacy.historyBarrier
  for (const receipt of legacy.audit) delete receipt.previousBarrier
  const legacyBus = createLocalEditBus({
    ...options,
    state: undefined,
    restore: legacy,
  })
  expect(await legacyBus.undo()).toMatchObject({ok: true})
  expect(await legacyBus.undo()).toMatchObject({ok: false, code: 'BOUNDARY'})
})

test('a delegated bake needs scene permission to undo and redo', () => {
  const scene = 'bake-delegation'
  const host = createSharedAuthority({
    scene,
    state: domainFixture(),
    now: () => 100,
    ttl: 50,
  })
  const delegation = {
    from: 'alice',
    expires: 200,
    operations: ['bake_animation'],
    resources: ['*'],
    maxEdits: 1,
  }
  const agent: SharedActor = {
    scene,
    type: 'agent',
    id: 'assistant',
    session: 'wide',
    delegation,
  }
  const reserve = (actor: SharedActor, intent: SharedIntent, base: number) =>
    host.handle(actor, {
      kind: 'acquire',
      incarnation: host.record().incarnation,
      base,
      intent,
    })
  const commit = (intent: SharedIntent, base: number) => {
    const result = reserve(agent, intent, base)
    if (!result.ok || !result.lease) throw new Error(JSON.stringify(result))
    const {id, fence} = result.lease
    return host.handle(agent, {
      kind: 'commit',
      id,
      fence,
      requestId: String(base),
    })
  }
  const baked = commit({kind: 'edit', edits: [command(sample())]}, 0)
  if (!baked.ok || !baked.receipt) throw new Error(JSON.stringify(baked))
  const {reads, writes} = baked.receipt
  const narrowerGrant: SharedActor = {
    ...agent,
    session: 'narrow',
    delegation: {...delegation, resources: [...reads, ...writes]},
  }
  expect(reserve(narrowerGrant, {kind: 'undo'}, 1)).toMatchObject({
    ok: false,
    code: 'DENIED',
  })
  expect(commit({kind: 'undo'}, 1)).toMatchObject({ok: true})
  expect(reserve(narrowerGrant, {kind: 'redo'}, 2)).toMatchObject({
    ok: false,
    code: 'DENIED',
  })
  expect(commit({kind: 'redo'}, 2)).toMatchObject({ok: true})
})

test('restoration cannot move history behind a prior exclusive transaction', async () => {
  const options = {
    scene: 'restored-barriers',
    actorId: 'alice',
    state: undefined,
  }
  const state = domainFixture()
  state.sheetsById.Scene.sequence.length = 15
  const bus = createLocalEditBus({...options, state})
  const resize = bindEdit('scene:sequence', {
    operation: 'sequence_length',
    args: [10],
  })
  expect(await bus.submit([resize], 0)).toMatchObject({ok: true})
  expect(await bus.submit([command(sample())], 1)).toMatchObject({ok: true})
  const record = bus.record()
  expect(record).toMatchObject({barrier: 2, historyBarrier: 1})
  expect(
    createLocalEditBus({...options, restore: record}).snapshot()?.revision,
  ).toBe(2)
  expect(() =>
    createLocalEditBus({...options, restore: {...record, historyBarrier: 0}}),
  ).toThrow('Inconsistent authority record.')
  record.audit[1].previousBarrier = 0
  expect(() =>
    createLocalEditBus({...options, restore: {...record, historyBarrier: 0}}),
  ).toThrow('Inconsistent authority record.')
})
