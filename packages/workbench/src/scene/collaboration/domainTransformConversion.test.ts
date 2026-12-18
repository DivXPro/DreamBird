import {bindEdit} from '../agent/editCommands'
import {animation} from './domainAnimation'
import {domainFixture} from './domainFixture'
import {readScene} from './domainScene'
import {createLocalEditBus} from './editBus'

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
  const original = readScene(bus.snapshot().state).tracks.Actor
  expect(await bus.submit([pack], 1)).toMatchObject({
    ok: true,
    receipt: {reversible: false},
  })
  const packed = readScene(bus.snapshot().state)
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
  expect(await reopened.submit([unpack()], 2)).toMatchObject({ok: true})
  const restored = readScene(reopened.snapshot().state)
  expect(restored.tracks.Actor).toEqual(original)
  expect(restored.objects.Actor.animationTracks).toBeUndefined()
})

test('sampling legacy transform actions requires consent and never replaces existing native keys', async () => {
  const bus = createLocalEditBus({...settings, state: domainFixture()})
  expect(await bus.submit([unpack('film', 'slide')], 0)).toMatchObject({
    ok: false,
  })
  expect(await bus.submit([unpack('film', 'slide', true)], 0)).toMatchObject({
    ok: true,
  })
  expect(readScene(bus.snapshot().state).tracks.Film).toMatchObject({
    trackData: {'curve-position.x': {type: 'BasicKeyframedTrack'}},
  })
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
