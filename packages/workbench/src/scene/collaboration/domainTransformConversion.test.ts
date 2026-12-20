import {bindEdit} from '../agent/editCommands'
import {createSharedAuthority} from './authority'
import {animation} from './domainAnimation'
import {domainFixture} from './domainFixture'
import {readScene} from './domainScene'
import {createLocalEditBus} from './editBus'
import type {SharedActor, SharedIntent} from './shared'

const settings = {scene: 'convert', actorId: 'alice'}
const add = (axis: string) =>
  bindEdit('actor', {
    operation: 'transform_key',
    args: ['add_key', 'position.' + axis, axis, 2, 4],
  })
const pack = bindEdit('actor', {
  operation: 'pack_transform',
  args: ['packed', 'position.x'],
})
const unpack = (uid = 'actor', id = 'packed', bake = false) =>
  bindEdit(uid, {operation: 'unpack_transform', args: [id, bake]})

test('pack and restore one native axis across restart while retaining other curves', async () => {
  const bus = createLocalEditBus({...settings, state: domainFixture()})
  expect(await bus.submit([add('x'), add('y')], 0)).toMatchObject({ok: true})
  const nativeState = bus.snapshot().state
  const original = readScene(nativeState).tracks.Actor
  expect(await bus.submit([pack], 1)).toMatchObject({
    ok: true,
    receipt: {reversible: true},
  })
  const packedState = bus.snapshot().state
  const packed = readScene(packedState)
  expect(packed.tracks.Actor).toMatchObject({
    trackIdByPropPath: {'["position","y"]': 'curve-position.y'},
  })
  expect(
    animation(packed.objects.Actor.animationTracks)?.tracks[0]?.strips[0],
  ).toMatchObject({
    id: 'packed',
    transformKeys: [{property: 'position', axis: 'x'}],
  })
  const reopened = createLocalEditBus({
    ...settings,
    state: undefined,
    restore: JSON.parse(JSON.stringify(bus.record())),
  })
  expect(await reopened.undo()).toMatchObject({ok: true})
  expect(reopened.snapshot().state).toEqual(nativeState)
  expect(await reopened.undo()).toMatchObject({ok: true})
  expect(reopened.snapshot().state).toEqual(domainFixture())
  expect(await reopened.redo()).toMatchObject({ok: true})
  expect(reopened.snapshot().state).toEqual(nativeState)
  expect(await reopened.redo()).toMatchObject({ok: true})
  expect(reopened.snapshot().state).toEqual(packedState)
  expect(await reopened.submit([unpack()], 6)).toMatchObject({
    ok: true,
    receipt: {reversible: true},
  })
  const restoredState = reopened.snapshot().state
  const restored = readScene(restoredState)
  expect(restored.tracks.Actor).toEqual(original)
  expect(restored.objects.Actor.animationTracks).toBeUndefined()

  expect(await reopened.undo()).toMatchObject({ok: true})
  expect(reopened.snapshot().state).toEqual(packedState)
  const restoredRedo = createLocalEditBus({
    ...settings,
    state: undefined,
    restore: JSON.parse(JSON.stringify(reopened.record())),
  })
  expect(await restoredRedo.redo()).toMatchObject({ok: true})
  expect(restoredRedo.snapshot().state).toEqual(restoredState)
})

test('sampling legacy transform actions requires consent and never replaces existing native keys', async () => {
  const bus = createLocalEditBus({...settings, state: domainFixture()})
  expect(await bus.submit([unpack('film', 'slide')], 0)).toMatchObject({
    ok: false,
  })
  expect(await bus.submit([unpack('film', 'slide', true)], 0)).toMatchObject({
    ok: true,
    receipt: {reversible: true},
  })
  const baked = bus.snapshot().state
  expect(readScene(baked).tracks.Film).toMatchObject({
    trackData: {'curve-position.x': {type: 'BasicKeyframedTrack'}},
  })
  expect(await bus.undo()).toMatchObject({ok: true})
  expect(bus.snapshot().state).toEqual(domainFixture())
  expect(await bus.redo()).toMatchObject({ok: true})
  expect(bus.snapshot().state).toEqual(baked)
  const state = domainFixture()
  const conflict = createLocalEditBus({...settings, state})
  expect(await conflict.submit([add('x')], 0)).toMatchObject({ok: true})
  const actor = readScene(conflict.snapshot().state).tracks.Actor
  Object.assign(state.sheetsById.Scene.sequence.tracksByObject, {Film: actor})
  const blocked = createLocalEditBus({...settings, state})
  expect(
    await blocked.submit([unpack('film', 'slide', true)], 0),
  ).toMatchObject({ok: false})
  expect(blocked.snapshot().state).toEqual(state)
})

test('a competing model driver disables conversion', async () => {
  const state = domainFixture()
  state.sheetsById.Scene.staticOverrides.byObject.Film.parent = 'model:Actor'
  const bus = createLocalEditBus({...settings, state})
  expect(await bus.submit([unpack('film', 'slide', true)], 0)).toMatchObject({
    ok: false,
  })
  expect(bus.snapshot().state).toEqual(state)
})

test.each(['undo', 'redo'] as const)(
  '%s refuses to overwrite another author’s sequence keys',
  (kind) => {
    const {scene, actorId} = settings
    const host = createSharedAuthority({
      scene,
      state: domainFixture(),
      ttl: 100,
      now: () => 1,
    })
    function run(id: string, intent: SharedIntent) {
      const actor: SharedActor = {type: 'human', scene, id, session: id}
      const {revision: base, incarnation} = host.record()
      const acquired = host.handle(actor, {
        kind: 'acquire',
        base,
        incarnation,
        intent,
      })
      if (!acquired.ok || !acquired.lease) return acquired
      return host.handle(actor, {
        kind: 'commit',
        id: acquired.lease.id,
        fence: acquired.lease.fence,
        requestId: String(base),
      })
    }
    expect(run(actorId, {kind: 'edit', edits: [add('x')]}).ok).toBe(true)
    expect(run(actorId, {kind: 'edit', edits: [pack]})).toMatchObject({
      ok: true,
      receipt: {reversible: true},
    })
    if (kind === 'undo')
      expect(run(actorId, {kind: 'edit', edits: [unpack()]})).toMatchObject({
        ok: true,
        receipt: {reversible: true},
      })
    else expect(run(actorId, {kind: 'undo'}).ok).toBe(true)
    expect(run('bob', {kind: 'edit', edits: [add('y')]}).ok).toBe(true)
    const before = host.record()
    expect(run(actorId, {kind})).toMatchObject({ok: false, code: 'CONFLICT'})
    expect(host.record()).toEqual(before)
  },
)
