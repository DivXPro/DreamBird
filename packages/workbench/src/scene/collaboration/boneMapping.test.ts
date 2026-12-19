import {createDelegatedAgentApi} from '../agent/delegatedAgent'
import {createSharedAuthority} from './authority'
import {createSharedClient} from './client'
import {readScene} from './domainScene'
import type {SharedActor} from './shared'
import {GLTFLoader} from 'three-stdlib'
import {bindJointNames} from './mappingProject'
import {calibrateAnchor} from './anchorCalibration'
import {
  AnimationClip,
  Bone,
  VectorKeyframeTrack,
  QuaternionKeyframeTrack,
  Quaternion,
  Vector3,
} from 'three'
import {bindEdit} from '../agent/editCommands'
import {exportAnimationGLB} from '../assetLibrary/exportGLB'
import {geometryId} from '../modeling/geometryId'
import {inlineBytes} from '../modeling/importBytes'
import {anchorGlbFixture} from './anchorGlbFixture'
import {glbSkeleton} from './boneIdentity'
import {
  assetSkeleton,
  canRemoveBoneMapping,
  hasBoneMapping,
  mappedClip,
  mappedPose,
  matchSkeletons,
  previewBoneMapping,
  rebaseBoneMappings,
} from './boneMapping'
import {validateGlb, type StoredAsset} from './domainAssets'
import {domainFixture} from './domainFixture'
import {createLocalEditBus} from './editBus'
import {createProjectAnchorSampler} from './projectAnchorSampler'

const graph = {
  nodes: [{name: 'Root', children: [1, 2]}, {name: 'Arm'}, {name: 'Arm'}],
  scenes: [{nodes: [0]}],
  skins: [{joints: [0, 1, 2]}],
}
test('equal siblings are distinct and never resolved by node order; overrides are one-to-one', () => {
  const skeleton = glbSkeleton(graph, false)
  const [, a, b] = skeleton.bones
  expect(a.id).not.toBe(b.id)
  expect(a.binding).not.toBe(b.binding)
  expect(matchSkeletons(skeleton, skeleton).ambiguous).toEqual([a.id, b.id])
  const manual = matchSkeletons(skeleton, skeleton, {[a.id]: b.id})
  expect(manual.pairs[b.id]).toBe(a.id)
  expect(manual.ambiguous).toEqual([])
  expect(() =>
    matchSkeletons(skeleton, skeleton, {[a.id]: a.id, [b.id]: a.id}),
  ).toThrow()
  expect(() => matchSkeletons(skeleton, skeleton, {unknown: a.id})).toThrow()
})
test('topology distinguishes repeated labels and stable paths survive reordered GLB node indices', () => {
  const first = glbSkeleton(
    {
      ...graph,
      nodes: [
        {name: 'Root', children: [1, 2]},
        {name: 'LeftArm'},
        {name: 'RightArm'},
      ],
    },
    false,
  )
  const second = glbSkeleton(
    {
      ...graph,
      scenes: [{nodes: [2]}],
      nodes: [
        {name: 'RightArm'},
        {name: 'LeftArm'},
        {name: 'Root', children: [0, 1]},
      ],
    },
    false,
  )
  expect(first.id).toBe(second.id)
  expect(first.bones[1].id).toBe(second.bones[2].id)
  const asymmetric = glbSkeleton(
    {
      ...graph,
      nodes: [
        ...graph.nodes.slice(0, 2),
        {name: 'Arm', children: [3]},
        {name: 'Hand'},
      ],
      skins: [{joints: [0, 1, 2, 3]}],
    },
    false,
  )
  expect(matchSkeletons(asymmetric, asymmetric).ambiguous).toEqual([])
})

function stored(data: ArrayBuffer, animation = false): StoredAsset {
  const bytes = new Uint8Array(data)
  const id = (animation ? 'animation-' : 'model-') + geometryId(bytes)
  const entry = {
    id,
    name: 'Example',
    blobId: 'project:' + id,
    contentHash: id.split('-')[1],
    createdAt: 1,
    rig: animation ? 'source' : 'target',
  }
  const modelBytes = inlineBytes(bytes)
  const {bones, materialSlots} = validateGlb(bytes, animation)
  return animation
    ? {entry: {...entry, kind: 'animation', duration: 1}, modelBytes}
    : {
        entry: {
          ...entry,
          kind: 'model',
          boneCount: bones.length,
          vertexCount: 3,
        },
        modelBytes,
        bones,
        materialSlots,
      }
}
const context = {models: new Set(['chair'])}
function stage(source: StoredAsset) {
  const model = stored(anchorGlbFixture())
  const targetId = model.entry.id,
    sourceId = source.entry.id
  const state = {...domainFixture(), libraryAssets: [model, source]}
  const byObject = state.sheetsById.Scene.staticOverrides.byObject
  byObject.Placements.list = String(byObject.Placements.list).replace(
    'figure',
    targetId,
  )
  const settings = {
    state,
    scene: 'map',
    actorId: 'alice',
    domainContext: context,
  }
  const bus = createLocalEditBus(settings)
  const command = (version = 0, overrides = {}) =>
    bindEdit('asset:' + targetId, {
      operation: 'map_bones',
      args: [JSON.stringify({sourceId, version, overrides})],
    })
  return {bus, targetId, sourceId, command, settings}
}
test('mapped clip converts bind displacement through parent scale and samples identically after restore', async () => {
  const root = new Bone()
  root.name = 'Pelvis'
  root.position.x = 5
  const clip = new AnimationClip('move', 1, [
    new VectorKeyframeTrack('Pelvis.position', [0, 1], [5, 0, 0, 9, 0, 0]),
    new QuaternionKeyframeTrack(
      'Pelvis.quaternion',
      [0, 1],
      [0, 0, 0, 1, 0, 1, 0, 0],
    ),
  ])
  const {bus, targetId, sourceId, command, settings} = stage(
    stored(await exportAnimationGLB(root, clip), true),
  )
  const track = bindEdit('actor', {operation: 'add_bone_track', args: ['body']})
  const insert = bindEdit('actor', {
    operation: 'insert_strip',
    args: ['body', 'step', sourceId, 0, 1000, 1],
  })
  expect(await bus.submit([track, insert], 0)).toMatchObject({ok: false})
  expect(await bus.submit([command()], 0)).toMatchObject({ok: true})
  expect(await bus.submit([command()], 1)).toMatchObject({ok: false})
  expect(await bus.submit([track, insert], 1)).toMatchObject({ok: true})
  const reopened = createLocalEditBus({...settings, restore: bus.record()})
  const {state} = reopened.snapshot()
  expect(canRemoveBoneMapping(state, targetId, sourceId)).toBe(false)
  expect(
    await reopened.submit(
      [
        bindEdit('asset:' + targetId, {
          operation: 'map_bones',
          args: [JSON.stringify({sourceId, version: 1, remove: true})],
        }),
      ],
      2,
    ),
  ).toMatchObject({ok: false})
  const mapped = mappedClip(state, targetId, sourceId)!
  expect(mapped.tracks[0].name).toBe('Hips.position')
  expect([...mapped.tracks[0].values]).toEqual([0, 0, 0, 2, 0, 0])
  const sample = createProjectAnchorSampler(context)
  const at = (seconds: number) =>
    sample({
      project: state,
      uid: 'actor',
      target: 'bone:Actor#head',
      seconds,
    })![12]
  expect(at(0.5) - at(0)).toBeCloseTo(2)
  expect(previewBoneMapping(state, targetId, sourceId).version).toBe(1)
})

test('manual pose mapping rotates deltas into target bind axes, checks reimport and rejects forged data', async () => {
  const rotation = new Quaternion()
    .setFromAxisAngle(new Vector3(0, 1, 0), Math.PI / 2)
    .toArray() as [number, number, number, number]
  const source: StoredAsset = {
    entry: {
      kind: 'pose',
      id: 'pose-' + 'a'.repeat(64),
      name: 'test',
      rig: 'source',
      createdAt: 1,
      bones: {Skull: {position: [1, 1, 0]}},
      coordinateSystem: {
        version: 1,
        space: 'skeleton',
        bones: {
          Skull: {
            position: [0, 1, 0],
            rotation: [0, 0, 0, 1],
            parent: null,
            parentRotation: rotation,
          },
        },
      },
    },
  }
  const {bus, targetId, sourceId, command} = stage(source)
  const {source: from, target} = previewBoneMapping(
    bus.snapshot().state,
    targetId,
    sourceId,
  )
  expect(await bus.submit([command()], 0)).toMatchObject({ok: false})
  const overrides = {[from.bones[0].id]: target.bones[1].id}
  expect(await bus.submit([command(0, overrides)], 0)).toMatchObject({ok: true})
  const state = JSON.parse(JSON.stringify(bus.snapshot().state))
  expect(canRemoveBoneMapping(state, targetId, sourceId)).toBe(true)
  expect(
    await bus.submit(
      [
        bindEdit('asset:' + targetId, {
          operation: 'map_bones',
          args: [JSON.stringify({sourceId, version: 1, remove: true})],
        }),
      ],
      1,
    ),
  ).toMatchObject({ok: true})
  expect(hasBoneMapping(bus.snapshot().state, targetId, sourceId)).toBe(false)
  const bones = mappedPose(state, targetId, sourceId).bones
  expect(bones.Head.position![1]).toBeCloseTo(2)
  expect(bones.Head.position![2]).toBeCloseTo(-0.5)
  const revised = anchorGlbFixture()
  new Float32Array(revised, revised.byteLength - 96)[0] = 0.5
  const replacement = stored(revised)
  const next = {libraryAssets: [replacement, source]}
  const migrated = rebaseBoneMappings(
    state,
    next,
    targetId,
    replacement.entry.id,
  )
  expect(hasBoneMapping(migrated, replacement.entry.id, sourceId)).toBe(true)
  expect(
    previewBoneMapping(migrated, replacement.entry.id, sourceId).version,
  ).toBe(2)
  const bad = new Uint8Array(anchorGlbFixture())
  bad.set(
    new TextEncoder().encode('Neck'),
    new TextDecoder().decode(bad).indexOf('Head'),
  )
  const changed = stored(bad.buffer)
  expect(() =>
    rebaseBoneMappings(
      state,
      {libraryAssets: [changed, source]},
      targetId,
      changed.entry.id,
    ),
  ).toThrow()
  const old = state.libraryAssets[0].boneMappings[0]
  old.pairs[from.bones[0].id] = assetSkeleton(state, targetId).bones[0].id
  expect(hasBoneMapping(state, targetId, sourceId)).toBe(false)
})

test('real GLTFLoader joint associations agree with headless bindings for duplicate labels', async () => {
  const bytes = new Uint8Array(anchorGlbFixture())
  bytes.set(
    new TextEncoder().encode('Hips'),
    new TextDecoder().decode(bytes).indexOf('Head'),
  )
  const gltf = await new GLTFLoader().parseAsync(bytes.buffer, '')
  bindJointNames(gltf)
  const verified = validateGlb(bytes, false)
  const skeleton = glbSkeleton(verified.gltf, false)
  const rest = calibrateAnchor(verified.gltf, verified.binary, true).bones!
  for (const joint of skeleton.bones) {
    const object = gltf.scene.getObjectByName(joint.binding)!
    expect(object).toBeInstanceOf(Bone)
    expect(object.position.toArray()).toEqual(rest[joint.binding].position)
    expect(object.parent?.name).toBe(rest[joint.binding].parent)
  }
})

test('delegated preview, map and apply resolve a cross-rig pose to model-local channels', async () => {
  const {targetId, sourceId, settings} = stage({
    entry: {
      kind: 'pose',
      id: 'pose-' + 'b'.repeat(64),
      name: 'Look',
      rig: 'actorSource',
      createdAt: 1,
      bones: {'mixamorig:Head': {position: [1, 3, 0]}},
    },
  })
  const byObject = settings.state.sheetsById.Scene.staticOverrides.byObject
  byObject.Placements.list = String(byObject.Placements.list).replace(
    '"uid":"actor"',
    '"uid":"actor","poseRigId":"target"',
  )
  const actor: SharedActor = {
    id: 'bot',
    session: 'pose',
    type: 'agent',
    scene: settings.scene,
    delegation: {
      from: 'owner',
      expires: 100,
      operations: ['*'],
      resources: ['*'],
      maxEdits: 10,
    },
  }
  const authority = createSharedAuthority({...settings, now: () => 5, ttl: 30})
  const client = createSharedClient({
    transport: {
      async send(request) {
        return authority.handle(actor, request)
      },
    },
  })
  await client.join()
  try {
    const api = createDelegatedAgentApi(client)
    const query = {targetId, sourceId, expectedRevision: 0}
    const preview = await api.bones.preview(query)
    expect(preview.unresolved).toEqual([])
    await api.bones.map({
      ...query,
      overrides: preview.overrides,
      version: preview.version,
    })
    await api.poses.apply({
      objectId: 'model:Actor',
      assetId: sourceId,
      expectedRevision: 1,
    })
    expect(
      readScene(client.view().snapshot!.state).objects.Actor.pose,
    ).toContain('"Head":{"position":[1,3,0]}')
  } finally {
    await client.close()
  }
})
