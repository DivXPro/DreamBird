import {bindEdit} from '../agent/editCommands'
import {createLocalEditBus} from './editBus'
import {animation} from './domainAnimation'
import {domainFixture} from './domainFixture'
import {readScene} from './domainScene'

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
test('rendered frame samples become removable tracks after commit and restart', async () => {
  const options = {scene: 'bake', actorId: 'alice'}
  const bus = createLocalEditBus({...options, state: domainFixture()})
  const partial = sample()
  partial.layers[0].channels[0].keys.pop()
  for (const invalid of [sample('Missing'), partial, {...sample(), fps: 1}])
    expect(await bus.submit([command(invalid)], 0)).toMatchObject({ok: false})
  const bake = command(sample())
  expect(bake.source.length).toBeGreaterThan(32768)
  expect(await bus.submit([bake], 0)).toMatchObject({ok: true})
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
  expect(
    await reopened.submit(
      ['move', 'bones'].map((id) =>
        bindEdit('actor', {operation: 'remove_strip', args: [id]}),
      ),
      1,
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
