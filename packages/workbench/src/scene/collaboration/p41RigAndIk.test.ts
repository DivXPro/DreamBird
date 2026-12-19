import {FullbodySolver} from '@dreamerbird/threeik/fullbody'
import {bindEdit} from '../agent/editCommands'
import {createSharedAuthority} from './authority'
import {applySharedEdits, configureSharedIK} from './domain'
import {pose} from './domainAnimation'
import {domainFixture} from './domainFixture'
import {readScene} from './domainScene'
import {createLocalEditBus} from './editBus'
import {cachedRigFromGltf, sharedRigFromGltf} from './rigCatalog'
import {serializeCustomPose} from '../poseMode/poseValue'
import {maxJointAngle} from '../poseMode/jointEditing'
import {resolveFullbodyRig} from '../poseMode/fullbodyPoints'
import {Bone, Quaternion, Vector3} from 'three'

type Graph = Parameters<typeof sharedRigFromGltf>[0]

function graph(
  nodes: {name: string; children?: number[]; translation?: number[]}[],
): Graph {
  return {
    nodes,
    scenes: [{nodes: [0]}],
    skins: [{joints: nodes.map((_, index) => index)}],
  } as Graph
}

function completeMixamoGraph(): Graph {
  const names = [
    'Hips',
    'Spine',
    'Spine1',
    'Spine2',
    'Neck',
    'Head',
    'LeftShoulder',
    'LeftArm',
    'LeftForeArm',
    'LeftHand',
    'LeftUpLeg',
    'LeftLeg',
    'LeftFoot',
    'RightShoulder',
    'RightArm',
    'RightForeArm',
    'RightHand',
    'RightUpLeg',
    'RightLeg',
    'RightFoot',
  ]
  const offsets: Record<string, number[]> = {
    Hips: [0, 1, 0],
    Spine: [0, 0.1, 0],
    Spine1: [0, 0.15, 0],
    Spine2: [0, 0.2, 0],
    Neck: [0, 0.15, 0],
    Head: [0, 0.1, 0],
    LeftShoulder: [0.05, 0.1, 0],
    LeftArm: [0.12, 0, 0],
    LeftForeArm: [0.25, 0, 0],
    LeftHand: [0.24, 0, 0],
    RightShoulder: [-0.05, 0.1, 0],
    RightArm: [-0.12, 0, 0],
    RightForeArm: [-0.25, 0, 0],
    RightHand: [-0.24, 0, 0],
    LeftUpLeg: [-0.1, -0.05, 0],
    LeftLeg: [0, -0.4, 0],
    LeftFoot: [0, -0.4, 0],
    RightUpLeg: [0.1, -0.05, 0],
    RightLeg: [0, -0.4, 0],
    RightFoot: [0, -0.4, 0],
  }
  const nodes: {name: string; children?: number[]; translation?: number[]}[] =
    names.map((name) => ({
      name: 'mixamorig' + name,
      translation: offsets[name],
    }))
  const index = (name: string) => names.indexOf(name)
  nodes[index('Hips')].children = [
    index('Spine'),
    index('LeftUpLeg'),
    index('RightUpLeg'),
  ]
  nodes[index('Spine')].children = [index('Spine1')]
  nodes[index('Spine1')].children = [index('Spine2')]
  nodes[index('Spine2')].children = [
    index('Neck'),
    index('LeftShoulder'),
    index('RightShoulder'),
  ]
  nodes[index('Neck')].children = [index('Head')]
  nodes[index('LeftShoulder')].children = [index('LeftArm')]
  nodes[index('LeftArm')].children = [index('LeftForeArm')]
  nodes[index('LeftForeArm')].children = [index('LeftHand')]
  nodes[index('RightShoulder')].children = [index('RightArm')]
  nodes[index('RightArm')].children = [index('RightForeArm')]
  nodes[index('RightForeArm')].children = [index('RightHand')]
  nodes[index('LeftUpLeg')].children = [index('LeftLeg')]
  nodes[index('LeftLeg')].children = [index('LeftFoot')]
  nodes[index('RightUpLeg')].children = [index('RightLeg')]
  nodes[index('RightLeg')].children = [index('RightFoot')]
  return graph(nodes)
}

function ueGraph(): Graph {
  const names = [
    'pelvis',
    'spine_01',
    'spine_03',
    'spine_05',
    'neck_01',
    'head',
    'upperarm_l',
    'lowerarm_l',
    'hand_l',
    'upperarm_r',
    'lowerarm_r',
    'hand_r',
    'thigh_l',
    'calf_l',
    'foot_l',
    'thigh_r',
    'calf_r',
    'foot_r',
  ]
  const offsets: Record<string, number[]> = {
    pelvis: [0, 1, 0],
    spine_01: [0, 0.1, 0],
    spine_03: [0, 0.2, 0],
    spine_05: [0, 0.2, 0],
    neck_01: [0, 0.15, 0],
    head: [0, 0.1, 0],
    upperarm_l: [0.12, 0.05, 0],
    lowerarm_l: [0.3, 0, 0],
    hand_l: [0.3, 0, 0],
    upperarm_r: [-0.12, 0.05, 0],
    lowerarm_r: [-0.3, 0, 0],
    hand_r: [-0.3, 0, 0],
    thigh_l: [-0.1, -0.05, 0],
    calf_l: [0, -0.4, 0],
    foot_l: [0, -0.4, 0],
    thigh_r: [0.1, -0.05, 0],
    calf_r: [0, -0.4, 0],
    foot_r: [0, -0.4, 0],
  }
  const nodes: {name: string; children?: number[]; translation?: number[]}[] =
    names.map((name) => ({name, translation: offsets[name]}))
  const index = (name: string) => names.indexOf(name)
  nodes[index('pelvis')].children = [
    index('spine_01'),
    index('thigh_l'),
    index('thigh_r'),
  ]
  nodes[index('spine_01')].children = [index('spine_03')]
  nodes[index('spine_03')].children = [
    index('spine_05'),
    index('upperarm_l'),
    index('upperarm_r'),
  ]
  nodes[index('spine_05')].children = [index('neck_01')]
  nodes[index('neck_01')].children = [index('head')]
  nodes[index('upperarm_l')].children = [index('lowerarm_l')]
  nodes[index('lowerarm_l')].children = [index('hand_l')]
  nodes[index('upperarm_r')].children = [index('lowerarm_r')]
  nodes[index('lowerarm_r')].children = [index('hand_r')]
  nodes[index('thigh_l')].children = [index('calf_l')]
  nodes[index('calf_l')].children = [index('foot_l')]
  nodes[index('thigh_r')].children = [index('calf_r')]
  nodes[index('calf_r')].children = [index('foot_r')]
  return graph(nodes)
}

test('rig catalog derives parents, rest transforms and twelve IK points for Mixamo and UE naming', () => {
  const mixamo = sharedRigFromGltf(completeMixamoGraph())
  expect(mixamo.points).toEqual(
    expect.objectContaining({
      armL: {root: 'mixamorigLeftArm', bone: 'mixamorigLeftHand'},
      armR: {root: 'mixamorigRightArm', bone: 'mixamorigRightHand'},
      legL: {root: 'mixamorigLeftUpLeg', bone: 'mixamorigLeftFoot'},
      legR: {root: 'mixamorigRightUpLeg', bone: 'mixamorigRightFoot'},
      head: {root: 'mixamorigHips', bone: 'mixamorigHead'},
      spine: {root: 'mixamorigHips', bone: 'mixamorigSpine'},
    }),
  )
  expect(Object.keys(mixamo.points)).toHaveLength(12)
  expect(mixamo.scale).toBeGreaterThanOrEqual(0.25)
  expect(mixamo.rest!.mixamorigHips).toMatchObject({
    parent: null,
    rotation: [0, 0, 0, 1],
    parentRotation: [0, 0, 0, 1],
  })
  expect(mixamo.parents.mixamorigLeftHand).toBe('mixamorigLeftForeArm')

  const ue = sharedRigFromGltf(ueGraph())
  expect(Object.keys(ue.points)).toHaveLength(12)
  expect(ue.points.armL).toEqual({root: 'upperarm_l', bone: 'hand_l'})
  expect(ue.points.armR).toEqual({root: 'upperarm_r', bone: 'hand_r'})
  expect(ue.points.legL).toEqual({root: 'thigh_l', bone: 'foot_l'})
  expect(ue.points.chest).toEqual({root: 'pelvis', bone: 'spine_05'})
})

test.each([
  {heads: ['Head'], expected: 'Head'},
  {heads: ['Head', 'HEAD', 'head'], expected: 'head'},
  {heads: ['Head', 'HEAD'], expected: undefined},
])(
  'Studio and authority resolve UE head variants $heads consistently',
  ({heads, expected}) => {
    const doc = ueGraph()
    const neck = doc.nodes.find((node) => node.name === 'neck_01')!
    const head = doc.nodes[neck.children![0]!]!
    head.name = heads[0]
    for (const name of heads.slice(1)) {
      const index = doc.nodes.push({...head, name}) - 1
      neck.children!.push(index)
      doc.skins![0]!.joints.push(index)
    }
    const bones = doc.nodes.map((node) => {
      const bone = new Bone()
      bone.name = node.name!
      bone.position.fromArray(node.translation!)
      return bone
    })
    for (const [index, node] of doc.nodes.entries()) {
      for (const child of node.children ?? []) bones[index]!.add(bones[child]!)
    }
    const studio = resolveFullbodyRig(bones[0]!, new Vector3(0, 0, 1))
    const authority = sharedRigFromGltf(doc)
    expect(studio?.points.find((point) => point.id === 'head')?.bone.name).toBe(
      expected,
    )
    expect(authority.points.head?.bone).toBe(expected)
    for (const point of studio?.points ?? []) {
      if (point.offset || !authority.points[point.id]) continue
      expect(authority.points[point.id]).toEqual({
        root: point.localRoot.name,
        bone: point.bone.name,
      })
    }
    expect(studio?.points.find((p) => p.id === 'spine')?.bone.name).toBe(
      expected ? 'spine_01' : undefined,
    )
    expect(studio?.points.find((point) => point.id === 'armL')?.bone.name).toBe(
      expected ? 'hand_l' : undefined,
    )
    expect(authority.points.armL?.bone).toBe(expected ? 'hand_l' : undefined)
  },
)

test('non-human graphs keep the rest skeleton without inventing humanoid IK points', () => {
  const rig = sharedRigFromGltf(
    graph([
      {name: 'Root', children: [1]},
      {name: 'Branch', children: [2]},
      {name: 'Leaf'},
    ]),
  )
  expect(rig.points).toEqual({})
  expect(rig.scale).toBe(1)
  expect(rig.parents).toEqual({Root: null, Branch: 'Root', Leaf: 'Branch'})
  expect(Object.keys(rig.rest ?? {})).toHaveLength(3)
})

test('rig cache reuses equal digests and separates different ones', () => {
  const first = cachedRigFromGltf('digest-a', completeMixamoGraph())
  expect(cachedRigFromGltf('digest-a', completeMixamoGraph())).toBe(first)
  expect(cachedRigFromGltf('digest-b', completeMixamoGraph())).not.toBe(first)
  expect(first.points.armL).toBeDefined()
})

function actorState(rig: ReturnType<typeof sharedRigFromGltf> | undefined) {
  const state = domainFixture()
  const {objects, entries} = readScene(state)
  objects.Placements.list = JSON.stringify(
    entries.map((entry) =>
      entry.key === 'Actor'
        ? {
            ...entry,
            ...(rig ? {rig} : {}),
          }
        : entry,
    ),
  )
  return state
}

function rigCatalog(
  entries: [string, string, ReturnType<typeof sharedRigFromGltf>][],
) {
  const models = new Set<string>()
  const modelRigs = new Map<string, string>()
  const rigBones = new Map<string, Set<string>>()
  const rigs = new Map<string, ReturnType<typeof sharedRigFromGltf>>()
  for (const [model, rigId, rig] of entries) {
    models.add(model)
    modelRigs.set(model, rigId)
    rigBones.set(rigId, new Set(Object.keys(rig.parents)))
    rigs.set(model, rig)
    rigs.set(rigId, rig)
  }
  return {
    models,
    animationCatalog: {
      modelRigs,
      rigBones,
      rigs,
      clips: new Map<string, {rig: string; durationMs: number}>(),
    },
  }
}

function placedRig(
  model: string,
  rigId: string,
  rig: ReturnType<typeof sharedRigFromGltf>,
  name = 'MannyMix',
) {
  const catalog = rigCatalog([[model, rigId, rig]])
  const state = applySharedEdits(
    domainFixture(),
    [
      bindEdit('fresh', {
        operation: 'place_model',
        args: [model, [0, 0, 0]],
        options: {name},
      }),
    ],
    catalog,
  ).state
  return {catalog, rig, state, name}
}

function quaternionAngle(
  rotation: [number, number, number, number],
  bind: [number, number, number, number],
) {
  return (
    (new Quaternion()
      .fromArray(bind)
      .angleTo(new Quaternion().fromArray(rotation)) *
      180) /
    Math.PI
  )
}

test('mirror_pose mirrors authored rotations and restores them through undo and redo', async () => {
  const rig = sharedRigFromGltf(completeMixamoGraph())
  const state = actorState(rig)
  const bones = Object.fromEntries(
    Object.keys(rig.parents).map((name) => [
      name,
      name === 'mixamorigLeftArm'
        ? {
            rotation: [0, 0, 0.3826834, 0.9238795] as [
              number,
              number,
              number,
              number,
            ],
          }
        : name === 'mixamorigRightArm'
          ? {
              rotation: [0, 0, -0.258819, 0.9659258] as [
                number,
                number,
                number,
                number,
              ],
            }
          : {
              position: [0, 0, 0] as [number, number, number],
              rotation: [0, 0, 0, 1] as [number, number, number, number],
            },
    ]),
  ) as Record<
    string,
    {
      rotation?: [number, number, number, number]
      position?: [number, number, number]
    }
  >
  const objects = readScene(state).objects
  objects.Actor.pose = serializeCustomPose(bones)
  const before = JSON.parse(JSON.stringify(objects.Actor.pose))
  const bus = createLocalEditBus({scene: 'mirror', actorId: 'alice', state})
  const edit = bindEdit('actor', {
    operation: 'mirror_pose',
    args: ['leftToRight'],
  })
  expect(await bus.submit([edit], 0)).toMatchObject({
    ok: true,
    receipt: {reversible: true},
  })
  const after = pose(readScene(bus.snapshot().state).objects.Actor.pose)!
  expect(after.mixamorigRightArm.rotation).not.toEqual(
    bones.mixamorigRightArm.rotation,
  )
  expect(await bus.undo()).toMatchObject({ok: true})
  expect(pose(readScene(bus.snapshot().state).objects.Actor.pose)).toEqual(
    pose(before),
  )
  expect(await bus.redo()).toMatchObject({ok: true})
  expect(pose(readScene(bus.snapshot().state).objects.Actor.pose)).toEqual(
    after,
  )
})

test('mirror_pose rejects invalid directions and models without rest data', () => {
  expect(() =>
    bindEdit('actor', {operation: 'mirror_pose', args: ['sideways']}),
  ).toThrow()
  const state = actorState(undefined)
  const command = bindEdit('actor', {operation: 'mirror_pose', args: ['swap']})
  expect(() => applySharedEdits(state, [command])).toThrow()
})

test('mirror_pose authoritative history survives restart and redoes through the controlled inverse', () => {
  const rig = sharedRigFromGltf(completeMixamoGraph())
  const state = actorState(rig)
  readScene(state).objects.Actor.pose = serializeCustomPose(
    Object.fromEntries(
      Object.keys(rig.parents).map((name) => [
        name,
        {
          position: [0, 0, 0] as [number, number, number],
          rotation: [0, 0, 0, 1] as [number, number, number, number],
        },
      ]),
    ),
  )
  const authority = createSharedAuthority({
    scene: 'stage',
    state,
    now: () => 100,
    ttl: 100,
  })
  const before = JSON.parse(JSON.stringify(authority.record().state))
  const actor = {
    scene: authority.record().scene,
    id: 'alice',
    type: 'human' as const,
    session: 'mirror-session',
  }
  const acquired = authority.handle(actor, {
    kind: 'acquire',
    base: 0,
    incarnation: authority.record().incarnation,
    intent: {
      kind: 'edit',
      edits: [bindEdit('actor', {operation: 'mirror_pose', args: ['swap']})],
    },
  })
  expect(acquired).toMatchObject({ok: true, lease: expect.any(Object)})
  if (!acquired.ok || !acquired.lease) throw new Error('missing lease')
  expect(
    authority.handle(actor, {
      kind: 'commit',
      id: acquired.lease.id,
      fence: acquired.lease.fence,
      requestId: 'mirror-restart',
    }),
  ).toMatchObject({ok: true, receipt: {reversible: true}})
  const committed = JSON.parse(JSON.stringify(authority.record()))
  const restored = createSharedAuthority({
    scene: 'stage',
    state: [],
    now: () => 100,
    ttl: 100,
    restore: committed,
  })
  const undo = restored.handle(actor, {
    kind: 'acquire',
    base: committed.revision,
    incarnation: committed.incarnation,
    intent: {kind: 'undo'},
  })
  expect(undo).toMatchObject({ok: true, lease: expect.any(Object)})
  if (!undo.ok || !undo.lease) throw new Error('missing undo lease')
  expect(
    restored.handle(actor, {
      kind: 'commit',
      id: undo.lease.id,
      fence: undo.lease.fence,
      requestId: 'mirror-undo',
    }),
  ).toMatchObject({ok: true, receipt: {revision: 2}})
  expect(restored.record().state).toEqual(before)
  const redo = restored.handle(actor, {
    kind: 'acquire',
    base: 2,
    incarnation: committed.incarnation,
    intent: {kind: 'redo'},
  })
  expect(redo).toMatchObject({ok: true, lease: expect.any(Object)})
  if (!redo.ok || !redo.lease) throw new Error('missing redo lease')
  expect(
    restored.handle(actor, {
      kind: 'commit',
      id: redo.lease.id,
      fence: redo.lease.fence,
      requestId: 'mirror-redo',
    }),
  ).toMatchObject({ok: true, receipt: {revision: 3}})
  expect(restored.record().state).toEqual(committed.state)
})

test('rotation targets and fullbody multi-target IK validate inputs and move the pose', () => {
  configureSharedIK(FullbodySolver)
  const state = domainFixture()
  const {objects, entries} = readScene(state)
  const rig = {
    parents: {
      Upper: null,
      Middle: 'Upper',
      Hand: 'Middle',
      Middle2: 'Upper',
      Foot: 'Middle2',
    },
    points: {
      hand: {root: 'Middle', bone: 'Hand'},
      foot: {root: 'Middle2', bone: 'Foot'},
    },
    scale: 1,
  }
  objects.Placements.list = JSON.stringify(
    entries.map((entry) => (entry.key === 'Actor' ? {...entry, rig} : entry)),
  )
  const bones = {
    Upper: {position: [0, 0, 0], rotation: [0, 0, 0, 1]},
    Middle: {position: [1, 0, 0], rotation: [0, 0, 0, 1]},
    Hand: {position: [1, 0, 0], rotation: [0, 0, 0, 1]},
    Middle2: {position: [1, 0, 0], rotation: [0, 0, 0, 1]},
    Foot: {position: [1, 0, 0], rotation: [0, 0, 0, 1]},
  }
  objects.Actor.pose = JSON.stringify({kind: 'custom', bones})
  const local = applySharedEdits(state, [
    bindEdit('actor', {
      operation: 'ik',
      args: ['hand', [1, 1, 0]],
      options: {
        mode: 'local',
        rotation: [0, 0, Math.sin(Math.PI / 4), Math.cos(Math.PI / 4)],
      },
    }),
  ])
  const rotated = pose(readScene(local.state).objects.Actor.pose)!
  expect(rotated.Hand.rotation).not.toEqual(bones.Hand.rotation)
  const plain = applySharedEdits(state, [
    bindEdit('actor', {
      operation: 'ik',
      args: ['hand', [1, 1, 0]],
      options: {mode: 'local'},
    }),
  ])
  expect(rotated).not.toEqual(pose(readScene(plain.state).objects.Actor.pose))

  const fullbody = applySharedEdits(state, [
    bindEdit('actor', {
      operation: 'ik',
      args: ['hand', [1, 1, 0]],
      options: {
        mode: 'fullbody',
        targets: JSON.stringify([['foot', [1, -1, 0]]]),
      },
    }),
  ])
  const solved = pose(readScene(fullbody.state).objects.Actor.pose)!
  expect(solved.Upper.rotation).not.toEqual(bones.Upper.rotation)
  const single = applySharedEdits(state, [
    bindEdit('actor', {
      operation: 'ik',
      args: ['hand', [1, 1, 0]],
      options: {mode: 'fullbody'},
    }),
  ])
  expect(solved).not.toEqual(pose(readScene(single.state).objects.Actor.pose))

  const invalid = (options: Record<string, unknown>) => () =>
    bindEdit('actor', {operation: 'ik', args: ['hand', [1, 1, 0]], options})
  expect(
    invalid({mode: 'local', targets: JSON.stringify([['foot', [0, 0, 0]]])}),
  ).toThrow()
  expect(
    invalid({mode: 'fullbody', targets: JSON.stringify([['hand', [0, 0, 0]]])}),
  ).toThrow()
  expect(invalid({mode: 'local', rotation: [0, 0, 0, 0]})).toThrow()
  expect(invalid({mode: 'local', limits: 'yes'})).toThrow()
  expect(() =>
    applySharedEdits(state, [
      bindEdit('actor', {
        operation: 'ik',
        args: ['hand', [1, 1, 0]],
        options: {mode: 'local', limits: true},
      }),
    ]),
  ).toThrow(/静止姿态/)
  expect(() =>
    applySharedEdits(state, [
      bindEdit('actor', {
        operation: 'ik',
        args: ['unknown', [1, 1, 0]],
        options: {mode: 'local'},
      }),
    ]),
  ).toThrow()
  const cyclicRig = {
    ...rig,
    parents: {
      Upper: 'Middle',
      Middle: 'Upper',
      Hand: 'Middle',
      Middle2: 'Upper',
      Foot: 'Middle2',
    },
  }
  const cyclicState = domainFixture()
  const cyclicScene = readScene(cyclicState)
  cyclicScene.objects.Placements.list = JSON.stringify(
    cyclicScene.entries.map((entry) =>
      entry.key === 'Actor' ? {...entry, rig: cyclicRig} : entry,
    ),
  )
  cyclicScene.objects.Actor.pose = JSON.stringify({kind: 'custom', bones})
  expect(() =>
    applySharedEdits(cyclicState, [
      bindEdit('actor', {
        operation: 'ik',
        args: ['hand', [1, 1, 0]],
        options: {mode: 'local'},
      }),
    ]),
  ).toThrow()
})

test('newly placed rig models initialize empty poses from rest and undo back to the empty state', async () => {
  configureSharedIK(FullbodySolver)
  const {
    catalog,
    rig,
    state: placed,
    name,
  } = placedRig('manny', 'human', sharedRigFromGltf(completeMixamoGraph()))
  const initial = readScene(placed)
  expect(initial.objects[name].pose).toBeUndefined()
  expect(initial.items.get('fresh')?.operations).toEqual(
    expect.arrayContaining(['fk', 'ik', 'mirror_pose']),
  )
  const options = {
    scene: 'rig-empty',
    actorId: 'alice',
    state: placed,
    domainContext: catalog,
  }
  const bus = createLocalEditBus(options)
  const edit = bindEdit('fresh', {
    operation: 'fk',
    args: ['mixamorigLeftHand', [0, 0, 1, 0]],
  })
  expect(await bus.submit([edit], 0)).toMatchObject({
    ok: true,
    receipt: {reversible: true},
  })
  const posedState = bus.snapshot().state
  const posed = pose(readScene(posedState).objects[name].pose)!
  expect(Object.keys(posed).sort()).toEqual(Object.keys(rig.parents).sort())
  expect(posed.mixamorigLeftHand.rotation).toEqual([0, 0, 1, 0])
  expect(posed.mixamorigHips.position).toEqual(rig.rest!.mixamorigHips.position)
  expect(posed.mixamorigSpine.rotation).toEqual(
    rig.rest!.mixamorigSpine.rotation,
  )

  const restored = createLocalEditBus({
    ...options,
    state: undefined,
    restore: JSON.parse(JSON.stringify(bus.record())),
  })
  expect(await restored.undo()).toMatchObject({ok: true})
  expect(
    readScene(restored.snapshot().state).objects[name].pose,
  ).toBeUndefined()
  expect(restored.snapshot().state).toEqual(placed)
  expect(await restored.redo()).toMatchObject({ok: true})
  expect(restored.snapshot().state).toEqual(posedState)

  const mirrored = createLocalEditBus({...options, state: placed})
  expect(
    await mirrored.submit(
      [bindEdit('fresh', {operation: 'mirror_pose', args: ['swap']})],
      0,
    ),
  ).toMatchObject({ok: true, receipt: {reversible: true}})
  const mirroredBones = pose(
    readScene(mirrored.snapshot().state).objects[name].pose,
  )!
  expect(Object.keys(mirroredBones).sort()).toEqual(
    Object.keys(rig.parents).sort(),
  )
  expect(await mirrored.undo()).toMatchObject({ok: true})
  expect(mirrored.snapshot().state).toEqual(placed)
})

test('sparse custom poses fill from rest for fk, ik and mirror_pose and undo restores the sparse snapshot', async () => {
  configureSharedIK(FullbodySolver)
  const {
    catalog,
    rig,
    state: placed,
    name,
  } = placedRig('manny', 'human', sharedRigFromGltf(completeMixamoGraph()))
  const sparseBones = {
    mixamorigHips: {position: [0, 1.15, 0] as [number, number, number]},
    mixamorigLeftArm: {
      rotation: [0, 0, 0.3826834, 0.9238795] as [
        number,
        number,
        number,
        number,
      ],
    },
  }
  const sparse = applySharedEdits(
    placed,
    [
      bindEdit('fresh', {
        operation: 'pose_preset',
        args: [JSON.stringify(sparseBones)],
      }),
    ],
    catalog,
  ).state
  const options = {
    scene: 'rig-sparse',
    actorId: 'alice',
    state: sparse,
    domainContext: catalog,
  }
  const run = async (edit: ReturnType<typeof bindEdit>) => {
    const bus = createLocalEditBus(options)
    const before = bus.snapshot().state
    expect(await bus.submit([edit], 0)).toMatchObject({
      ok: true,
      receipt: {reversible: true},
    })
    const afterState = bus.snapshot().state
    const after = pose(readScene(afterState).objects[name].pose)!
    expect(Object.keys(after).sort()).toEqual(Object.keys(rig.parents).sort())
    expect(await bus.undo()).toMatchObject({ok: true})
    expect(pose(readScene(bus.snapshot().state).objects[name].pose)).toEqual(
      sparseBones,
    )
    expect(bus.snapshot().state).toEqual(before)
    expect(await bus.redo()).toMatchObject({ok: true})
    expect(bus.snapshot().state).toEqual(afterState)
    return after
  }

  const fk = await run(
    bindEdit('fresh', {
      operation: 'fk',
      args: ['mixamorigLeftHand', [0, 0, 0.3826834, 0.9238795]],
    }),
  )
  expect(fk.mixamorigHips.position).toEqual([0, 1.15, 0])
  expect(fk.mixamorigLeftArm.rotation).toEqual(
    sparseBones.mixamorigLeftArm.rotation,
  )
  expect(fk.mixamorigSpine.position).toEqual(rig.rest!.mixamorigSpine.position)

  const ik = await run(
    bindEdit('fresh', {
      operation: 'ik',
      args: ['armL', [0.5, 1.4, 0.1]],
      options: {mode: 'local'},
    }),
  )
  expect(ik.mixamorigHips.position).toEqual([0, 1.15, 0])
  expect(ik.mixamorigHips.rotation).toEqual(rig.rest!.mixamorigHips.rotation)
  expect(
    Object.values(ik).every((bone) =>
      (bone.rotation ?? []).every(Number.isFinite),
    ),
  ).toBe(true)

  const mirrored = await run(
    bindEdit('fresh', {operation: 'mirror_pose', args: ['leftToRight']}),
  )
  expect(mirrored.mixamorigHips.position).toEqual([0, 1.15, 0])
  expect(mirrored.mixamorigLeftArm.rotation).toEqual(
    sparseBones.mixamorigLeftArm.rotation,
  )
  expect(mirrored.mixamorigRightArm.rotation).not.toEqual(
    rig.rest!.mixamorigRightArm.rotation,
  )
})

test('legacy UE rig placements accept fk, ik and mirror_pose from an empty pose with stable bone IDs', () => {
  configureSharedIK(FullbodySolver)
  const rig = sharedRigFromGltf(ueGraph())
  const {
    catalog,
    state: placed,
    name,
  } = placedRig('quinn', 'ue', rig, 'QuinnMix')
  const apply = (edit: ReturnType<typeof bindEdit>) =>
    applySharedEdits(placed, [edit], catalog)
  const fk = apply(
    bindEdit('fresh', {
      operation: 'fk',
      args: ['upperarm_l', [0, 0, 0.3826834, 0.9238795]],
    }),
  )
  const posed = pose(readScene(fk.state).objects[name].pose)!
  expect(Object.keys(posed).sort()).toEqual(Object.keys(rig.parents).sort())
  expect(posed.upperarm_l.rotation![2]).toBeCloseTo(0.3826834, 5)
  expect(posed.upperarm_l.rotation![3]).toBeCloseTo(0.9238795, 5)
  expect(posed.pelvis.position).toEqual(rig.rest!.pelvis.position)

  const ik = apply(
    bindEdit('fresh', {
      operation: 'ik',
      args: ['armL', [0.4, 1.45, 0.1]],
      options: {mode: 'local'},
    }),
  )
  const solved = pose(readScene(ik.state).objects[name].pose)!
  expect(Object.keys(solved).sort()).toEqual(Object.keys(rig.parents).sort())
  expect(solved.hand_l.rotation!.every(Number.isFinite)).toBe(true)
  expect(solved.pelvis.position).toEqual(rig.rest!.pelvis.position)

  const mirror = apply(
    bindEdit('fresh', {operation: 'mirror_pose', args: ['swap']}),
  )
  const mirroredPose = pose(readScene(mirror.state).objects[name].pose)!
  expect(Object.keys(mirroredPose).sort()).toEqual(
    Object.keys(rig.parents).sort(),
  )
  expect(mirroredPose.pelvis.position).toEqual(rig.rest!.pelvis.position)
})

test('fk and ik limits clamp changed joints relative to rest while false and omitted keep full rotations', () => {
  configureSharedIK(FullbodySolver)
  const {
    catalog,
    rig,
    state: placed,
    name,
  } = placedRig('manny', 'human', sharedRigFromGltf(completeMixamoGraph()))
  const apply = (edit: ReturnType<typeof bindEdit>) =>
    applySharedEdits(placed, [edit], catalog)
  const fk = (options?: Record<string, unknown>) =>
    pose(
      readScene(
        apply(
          bindEdit('fresh', {
            operation: 'fk',
            args: ['mixamorigLeftHand', [0, 0, 1, 0]],
            options,
          }),
        ).state,
      ).objects[name].pose,
    )!.mixamorigLeftHand.rotation!
  const freeFk = fk({limits: false})
  const defaultFk = fk()
  const limitedFk = fk({limits: true})
  expect(freeFk).toEqual(defaultFk)
  expect(
    quaternionAngle(freeFk, rig.rest!.mixamorigLeftHand.rotation),
  ).toBeCloseTo(180, 0)
  const handLimit = maxJointAngle('armL')
  expect(
    quaternionAngle(limitedFk, rig.rest!.mixamorigLeftHand.rotation),
  ).toBeLessThanOrEqual(handLimit + 0.5)
  expect(
    quaternionAngle(limitedFk, rig.rest!.mixamorigLeftHand.rotation),
  ).toBeGreaterThan(handLimit - 0.5)

  const ikState = domainFixture()
  const ikView = readScene(ikState)
  const ikRig = {
    parents: {Upper: null, Hand: 'Upper'},
    points: {hand: {root: 'Upper', bone: 'Hand'}},
    scale: 1,
    rest: {
      Upper: {
        parent: null,
        position: [0, 0, 0] as [number, number, number],
        rotation: [0, 0, 0, 1] as [number, number, number, number],
        parentRotation: [0, 0, 0, 1] as [number, number, number, number],
      },
      Hand: {
        parent: 'Upper',
        position: [1, 0, 0] as [number, number, number],
        rotation: [0, 0, 0, 1] as [number, number, number, number],
        parentRotation: [0, 0, 0, 1] as [number, number, number, number],
      },
    },
  }
  ikView.objects.Placements.list = JSON.stringify(
    ikView.entries.map((entry) =>
      entry.key === 'Actor' ? {...entry, rig: ikRig} : entry,
    ),
  )
  ikView.objects.Actor.pose = serializeCustomPose({
    Upper: {position: [0, 0, 0], rotation: [0, 0, 0, 1]},
  })
  const ik = (limits: boolean) =>
    pose(
      readScene(
        applySharedEdits(ikState, [
          bindEdit('actor', {
            operation: 'ik',
            args: ['hand', [1, 0, 0]],
            options: {mode: 'local', rotation: [0, 0, 1, 0], limits},
          }),
        ]).state,
      ).objects.Actor.pose,
    )!.Hand.rotation!
  const handIkLimit = maxJointAngle('hand')
  expect(quaternionAngle(ik(false), ikRig.rest.Hand.rotation)).toBeGreaterThan(
    handIkLimit,
  )
  expect(
    quaternionAngle(ik(true), ikRig.rest.Hand.rotation),
  ).toBeLessThanOrEqual(handIkLimit + 0.5)

  const fullbody = apply(
    bindEdit('fresh', {
      operation: 'ik',
      args: ['armL', [0.66, 1.55, 0]],
      options: {
        mode: 'fullbody',
        targets: JSON.stringify([['legL', [0.1, 1.0, 0]]]),
        limits: true,
      },
    }),
  )
  expect(pose(readScene(fullbody.state).objects[name].pose)).toBeDefined()
  expect(() =>
    bindEdit('fresh', {
      operation: 'fk',
      args: ['mixamorigLeftHand', [0, 0, 1, 0]],
      options: {limits: 'yes'},
    }),
  ).toThrow()
  expect(() =>
    bindEdit('fresh', {
      operation: 'ik',
      args: ['armL', [0.66, 1.55, 0]],
      options: {mode: 'local', limits: 'yes'},
    }),
  ).toThrow()
})

test('placed and legacy models receive authoritative rigs and compatible replacement updates them', () => {
  const rig = sharedRigFromGltf(completeMixamoGraph())
  const catalog = {
    models: new Set(['hero', 'figure', 'other', 'alien']),
    animationCatalog: {
      modelRigs: new Map([
        ['hero', 'human'],
        ['figure', 'human'],
        ['other', 'human'],
        ['alien', 'creature'],
      ]),
      rigBones: new Map([['human', new Set(Object.keys(rig.parents))]]),
      rigs: new Map<string, typeof rig>([
        ['hero', rig],
        ['other', rig],
      ]),
      clips: new Map(),
    },
  }
  const placed = applySharedEdits(
    domainFixture(),
    [
      bindEdit('fresh', {
        operation: 'place_model',
        args: ['hero', [0, 0, 0]],
        options: {name: 'Newcomer'},
      }),
    ],
    catalog,
  )
  const placedScene = readScene(placed.state)
  const newcomer = JSON.parse(String(placedScene.objects.Placements.list)).find(
    (entry: {uid: string}) => entry.uid === 'fresh',
  )
  expect(newcomer).toMatchObject({poseRigId: 'human', rig})
  expect(placedScene.items.get('fresh')?.operations).toContain('pose_preset')
  const posed = applySharedEdits(
    placed.state,
    [
      {
        uid: 'fresh',
        source:
          'target | pose_preset(' +
          JSON.stringify(
            JSON.stringify({mixamorigHead: {rotation: [0, 0, 0, 1]}}),
          ) +
          ')',
      },
    ],
    catalog,
  )
  expect(readScene(posed.state).items.get('fresh')?.operations).toEqual(
    expect.arrayContaining(['ik', 'mirror_pose']),
  )

  const legacy = domainFixture()
  const legacyScene = readScene(legacy)
  legacyScene.objects.Placements.list = JSON.stringify(
    legacyScene.entries.map((entry) =>
      entry.key === 'Actor' ? {...entry, poseRigId: 'human'} : entry,
    ),
  )
  const upgraded = readScene(legacy, new Map([['human', rig]]))
  expect(upgraded.entries.find((entry) => entry.key === 'Actor')?.rig).toBe(rig)
  expect(upgraded.items.get('actor')?.operations).toEqual(
    expect.arrayContaining(['ik', 'mirror_pose']),
  )

  const snapshot = domainFixture()
  const replaced = applySharedEdits(
    snapshot,
    [bindEdit('actor', {operation: 'replace_model', args: ['other']})],
    catalog,
  )
  const replacedEntry = readScene(replaced.state).entries.find(
    (entry) => entry.key === 'Actor',
  )
  expect(replacedEntry).toMatchObject({
    libraryEntryId: 'other',
    poseRigId: 'human',
    rig,
  })
  expect(() =>
    applySharedEdits(
      snapshot,
      [bindEdit('actor', {operation: 'replace_model', args: ['alien']})],
      catalog,
    ),
  ).toThrow(/骨架/)
})
