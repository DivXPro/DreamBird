import {applySharedEdits} from './domain'
import {domainFixture} from './domainFixture'
import {editBridgeRegistry} from '../agent/editBridge'
import {createDelegatedAgentApi} from '../agent/delegatedAgent'
import {createSharedClient} from './client'
import {createSharedAuthority} from './authority'
import type {SharedActor} from './shared'

const lengthEdit = (seconds: number) => ({
  uid: 'scene:sequence',
  source: 'target | sequence_length(' + seconds + ')',
})

test('scene length checks every key and clip without mutating the source', () => {
  const state = domainFixture()
  const scene = state.sheetsById.Scene
  const resize = (n: number) => applySharedEdits(state, [lengthEdit(n)])
  expect(resize(1)).toMatchObject({
    exclusive: true,
    writes: ['scene:sequence'],
    state: {sheetsById: {Scene: {sequence: {length: 1, subUnitsPerUnit: 24}}}},
  })
  expect(resize(1.234).state).toMatchObject({
    sheetsById: {Scene: {sequence: {length: 1.23}}},
  })
  expect(() => resize(0.99)).toThrow()
  expect(() => resize(0)).toThrow()
  expect(() =>
    applySharedEdits(state, [{...lengthEdit(5), uid: 'box'}]),
  ).toThrow()
  const objects = scene.staticOverrides.byObject
  const film = JSON.parse(String(objects.Film.animationTracks))
  film.tracks[0].strips[0].repeat = 3
  objects.Film.animationTracks = JSON.stringify(film)
  expect(() => resize(2)).toThrow()
  expect(() => resize(3)).not.toThrow()
  objects.Actor.characterPathClips = JSON.stringify({
    version: 2,
    clips: [
      {
        id: 'walk',
        pathId: 'rail',
        pathKey: 'Old Rail Name',
        startMs: 0,
        endMs: 4000,
        orient: true,
        progressCurve: [
          {time: 0, value: 0, interpolation: 'linear'},
          {time: 1, value: 100, interpolation: 'linear'},
        ],
      },
    ],
  })
  expect(() => resize(3)).toThrow()
  expect(() => resize(4)).not.toThrow()
  Object.assign(scene.sequence.tracksByObject, {
    Hidden: {
      trackData: {
        t: {keyframes: {byId: {a: {id: 'a', position: 6}}, allIds: {a: true}}},
      },
    },
  })
  expect(() => resize(5)).toThrow()
  expect(() => resize(6)).not.toThrow()
  expect(scene.sequence.length).toBe(10)
})

test('delegated sequence.setLength needs the scene grant and observed revision', async () => {
  const scene = 'length'
  const authority = createSharedAuthority({
    scene,
    state: domainFixture(),
    now: () => 5,
    ttl: 30,
  })
  const actor: SharedActor = {
    scene,
    type: 'agent',
    id: 'bot',
    session: 'bridge',
    delegation: {
      from: 'owner',
      expires: 100,
      operations: ['sequence_length'],
      resources: ['scene:sequence'],
      maxEdits: 1,
    },
  }
  const client = createSharedClient({
    transport: {
      async send(request) {
        return authority.handle(actor, request)
      },
    },
  })
  try {
    await client.join()
    const registry = editBridgeRegistry(client)
    const run = (length: number) =>
      registry.execute(
        'sequence.setLength',
        {length, expectedRevision: 0},
        {requestId: 'length', signal: new AbortController().signal},
      )
    await expect(run(4)).rejects.toMatchObject({code: 'FORBIDDEN'})
    actor.delegation!.resources = ['*']
    await client.join()
    await expect(run(0)).rejects.toMatchObject({code: 'INVALID_ARGUMENT'})
    await expect(run(4)).resolves.toMatchObject({revision: 1})
    await expect(
      createDelegatedAgentApi(client).sequence.setLength({
        length: 5,
        expectedRevision: 0,
      }),
    ).rejects.toMatchObject({code: 'REVISION_CONFLICT'})
    expect(client.view().snapshot!.state).toMatchObject({
      sheetsById: {Scene: {sequence: {length: 4}}},
    })
  } finally {
    await client.close()
  }
})
