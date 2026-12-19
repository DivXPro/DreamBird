import {createDelegatedAgentApi} from './delegatedAgent'
import {editBridgeRegistry} from './editBridge'
import {createSharedAuthority} from '../collaboration/authority'
import {createSharedClient} from '../collaboration/client'
import {domainFixture} from '../collaboration/domainFixture'
import {readScene} from '../collaboration/domainScene'
import type {SharedActor} from '../collaboration/shared'
import {createAgentEditApi} from './editCommands'
import {createLocalEditBus} from '../collaboration/editBus'
import {createPrimitive} from '../primitives'
import {Group} from 'three'
import {collectMaterialSlots} from '../materials/modelMaterials'

const position = {x: 2, y: 1, z: 0}
const scene = 'resources'
async function setup(operations = ['*']) {
  const actor: SharedActor = {
    id: 'bot',
    session: 'bridge',
    type: 'agent',
    scene,
    delegation: {
      from: 'owner',
      expires: 100,
      operations,
      resources: ['*'],
      maxEdits: 16,
    },
  }
  const authority = createSharedAuthority({
    scene,
    state: domainFixture(),
    now: () => 5,
    ttl: 30,
  })
  const client = createSharedClient({
    transport: {
      async send(request) {
        return authority.handle(actor, request)
      },
    },
  })
  await client.join()
  const registry = editBridgeRegistry(client)
  const call = (
    name: string,
    expectedRevision: number,
    args: Record<string, unknown>,
  ) =>
    registry.execute(
      name,
      {...args, expectedRevision},
      {requestId: 'request', signal: new AbortController().signal},
    )
  const current = () => readScene(client.view().snapshot!.state)
  return {client, call, current, api: createDelegatedAgentApi(client)}
}
test('delegated camera bindings and path point edits use the same revision and authority as HTTP', async () => {
  const {api, call, client, current} = await setup()
  try {
    const {objectId} = await api.cameras.create({
      transform: {position, rotation: {x: 0, y: 0, z: 0}},
      expectedRevision: 0,
    })
    const {objectId: target} = await api.anchors.create({
      position: {...position, z: 3},
      expectedRevision: 1,
    })
    await call('cameras.setAimTarget', 2, {objectId, target})
    await expect(
      api.objects.delete({objectId: target, expectedRevision: 3}),
    ).rejects.toMatchObject({code: 'INVALID_ARGUMENT'})
    await call('cameras.setAimTarget', 3, {objectId, target: ''})
    await call('objects.delete', 4, {objectId: target})
    const {pathId} = await api.paths.create({at: position, expectedRevision: 5})
    await call('paths.addPoint', 6, {pathId, position})
    await call('paths.addPoint', 7, {pathId, position: {...position, z: 5}})
    const {pointKey} = await api.paths.insertPoint({
      pathId,
      pointKey: 'P1',
      expectedRevision: 8,
    })
    await call('paths.updatePoint', 9, {
      pathId,
      pointKey,
      tilt: 0.1,
      handleType: 'free',
      handles: {side: 'left', offset: {x: 1, y: 0, z: 0}},
    })
    await call('paths.setPointTiming', 10, {pathId, pointKey, u: 0.3})
    const path = () => current().objects[pathId.slice(5)]
    expect(path().position).toEqual(position)
    expect(JSON.parse(String(path().points))[1]).toMatchObject({
      key: pointKey,
      tilt: 0.1,
      u: 0.3,
    })
    await call('paths.setPointTiming', 11, {pathId, pointKey, u: null})
    await call('paths.setClosed', 12, {pathId, closed: true})
    await call('paths.deletePoint', 13, {pathId, pointKey})
    await call('cameras.bindPath', 14, {
      objectId,
      pathId,
      progressMode: 'independent',
      progress: 0.4,
    })
    expect(current().objects[objectId.slice(7)]).toMatchObject({
      pathKey: pathId.slice(5),
      pathProgress: 0.4,
      pathProgressMode: 'independent',
    })
    await call('cameras.unbindPath', 15, {objectId})
    expect(current().objects[objectId.slice(7)].pathKey).toBe('')
    await expect(
      call('paths.createPreset', 16, {preset: 'line'}),
    ).resolves.toMatchObject({revision: 17})
  } finally {
    await client.close()
  }
})
test('delegated primitive and Scene Pipe placement support the real material slot, transform undo and deletion', async () => {
  const {api, call, current, client} = await setup()
  try {
    await call('primitives.create', 0, {kind: 'sphere', position, name: 'Orb'})
    const objectId = 'model:Orb'
    const root = new Group()
    root.add(createPrimitive('sphere'))
    const [slot] = collectMaterialSlots(root)
    expect(
      [...current().items.values()].find((i) => i.key === 'Orb')?.entry
        .materialSlots,
    ).toEqual([slot.slotKey])
    await call('materials.update', 1, {
      objectId,
      slotId: slot.slotId,
      values: {color: '#112233'},
    })
    await api.objects.update({
      objectId,
      props: {scale: {x: 2}},
      expectedRevision: 2,
    })
    await call('history.undo', 3, {})
    expect(current().objects.Orb).toEqual({
      materialOverrides: {[slot.slotKey]: {color: '#112233'}},
    })
    await call('objects.delete', 4, {objectId})
    expect(current().objects.Orb).toBeUndefined()
  } finally {
    await client.close()
  }
  const bus = createLocalEditBus({
    actorId: 'owner',
    scene,
    state: domainFixture(),
  })
  const edits = createAgentEditApi(bus)
  expect(
    await edits.submitScript(
      {
        script: 'orb | place_primitive("sphere", [2,1,0], name="Orb")',
        bindings: {orb: 'fresh'},
      },
      0,
    ),
  ).toMatchObject({ok: true})
  expect(
    readScene(bus.snapshot().state).items.get('fresh')?.entry,
  ).toMatchObject({primitive: 'sphere', position})
})
test('delegation cannot borrow a viewport or bypass per-operation grants', async () => {
  const {api, call, client} = await setup(['path_create'])
  try {
    await expect(
      call('cameras.create', 0, {fromCurrentView: true}),
    ).rejects.toMatchObject({code: 'INVALID_ARGUMENT'})
    await expect(
      api.primitives.create({expectedRevision: 0, kind: 'plane', position}),
    ).rejects.toMatchObject({code: 'FORBIDDEN'})
    await expect(call('paths.create', 1, {})).rejects.toMatchObject({
      code: 'REVISION_CONFLICT',
    })
    expect(client.view().snapshot!.revision).toBe(0)
  } finally {
    await client.close()
  }
})

test('character binding preserves stable clip identities and timing across HTTP and Agent edits', async () => {
  const {api, call, client, current} = await setup()
  try {
    const {pathId} = await api.paths.createPreset({
      expectedRevision: 0,
      preset: 'line',
    })
    const objectId = 'model:Actor'
    const target = {objectId}
    await call('characterPaths.bind', 1, {
      ...target,
      pathId,
      orient: false,
      influence: 0.6,
      tilt: true,
    })
    const {clips} = await api.characterPathClips.list({
      ...target,
      expectedRevision: 2,
    })
    expect(clips).toMatchObject([
      {pathId, durationMs: 10000, startMs: 0, orient: null},
    ])
    const clipId = clips[0].clipId
    expect(
      JSON.parse(String(current().objects.Actor.characterPathClips)).clips[0]
        .pathId,
    ).not.toBe(pathId)
    await expect(
      call('characterPaths.get', 2, {...target, at: 5}),
    ).resolves.toMatchObject({
      status: 'active',
      pathId,
      progress: 50,
      orient: false,
      influence: 0.6,
      tilt: true,
    })
    const curve = [
      {time: 0, value: 80, interpolation: 'linear'},
      {time: 1, value: 20, interpolation: 'linear'},
    ]
    await call('characterPathClips.update', 2, {
      ...target,
      clipId,
      startMs: 1000,
      durationMs: 2000,
      progressCurve: curve,
    })
    const other = await api.paths.createPreset({
      expectedRevision: 3,
      preset: 'circle',
    })
    await api.characterPaths.bind({
      ...target,
      pathId: other.pathId,
      expectedRevision: 4,
    })
    await expect(
      call('characterPathClips.list', 5, target),
    ).resolves.toMatchObject({
      clips: [
        {
          clipId,
          pathId: other.pathId,
          startMs: 1000,
          durationMs: 2000,
          progressCurve: curve,
        },
      ],
    })
    await expect(
      call('characterPathClips.insert', 5, {
        ...target,
        pathId,
        startMs: 2000,
        durationMs: 2000,
      }),
    ).rejects.toMatchObject({code: 'INVALID_ARGUMENT'})
    const added = await api.characterPathClips.insert({
      ...target,
      pathId,
      startMs: 3000,
      durationMs: 2000,
      expectedRevision: 5,
    })
    await expect(
      call('characterPaths.unbind', 6, target),
    ).rejects.toMatchObject({code: 'INVALID_STATE'})
    await call('characterPathClips.update', 6, {
      ...target,
      clipId: added.clipId,
      startMs: 5000,
      orient: true,
    })
    await expect(
      call('characterPathClips.list', 7, target),
    ).resolves.toMatchObject({
      clips: [{clipId}, {clipId: added.clipId, durationMs: 2000, orient: true}],
    })
    await call('characterPathClips.remove', 7, {
      ...target,
      clipId: added.clipId,
    })
    await call('characterPaths.unbind', 8, target)
    expect(current().objects.Actor.characterPathClips).toBe('')
    expect(current().items.get('actor')?.operations).toContain('position')
    await expect(call('characterPaths.unbind', 9, target)).resolves.toEqual({
      revision: 9,
    })
  } finally {
    await client.close()
  }
})
test('restricted character path grants cannot change heading implicitly or read unauthorized clips', async () => {
  const {api, call, client, current} = await setup(['path_create', 'path_clip'])
  try {
    const {pathId} = await api.paths.createPreset({
      expectedRevision: 0,
      preset: 'line',
    })
    await expect(
      call('characterPaths.bind', 1, {
        objectId: 'model:Actor',
        pathId,
        orient: true,
      }),
    ).rejects.toMatchObject({code: 'FORBIDDEN'})
    expect(current().objects.Actor.characterPathClips).toBeUndefined()
    expect(current().objects.Actor.characterPathOrient).toBeUndefined()
  } finally {
    await client.close()
  }
  const restricted = await setup(['path_orientation'])
  try {
    await expect(
      restricted.call('characterPathClips.list', 0, {objectId: 'model:Actor'}),
    ).rejects.toMatchObject({code: 'FORBIDDEN'})
  } finally {
    await restricted.client.close()
  }
})

test('static anchor reparenting preserves world position, rejects cycles and supports aiming', async () => {
  const {api, call, current, client} = await setup()
  try {
    const {objectId: parent} = await api.anchors.create({
      expectedRevision: 0,
      position,
    })
    const {objectId} = await api.anchors.create({
      expectedRevision: 1,
      position: {x: 5, y: 4, z: 3},
    })
    await call('anchors.setParent', 2, {objectId, parent})
    expect(current().objects[objectId.slice(7)]).toMatchObject({
      parent,
      position: {x: 3, y: 3, z: 3},
    })
    await expect(
      call('anchors.setParent', 3, {objectId: parent, parent: objectId}),
    ).rejects.toMatchObject({code: 'INVALID_ARGUMENT'})
    const camera = await api.cameras.create({
      expectedRevision: 3,
      transform: {position, rotation: {x: 0, y: 0, z: 0}},
    })
    await call('cameras.setAimTarget', 4, {
      objectId: camera.objectId,
      target: objectId,
    })
    await call('objects.update', 5, {
      objectId: parent,
      props: {position: {x: 6}},
    })
    await call('anchors.clearParent', 6, {objectId})
    expect(current().objects[objectId.slice(7)]).toMatchObject({
      parent: '',
      position: {x: 9, y: 4, z: 3},
    })
  } finally {
    await client.close()
  }
})
