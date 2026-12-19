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
  const nodes: {name: string; children?: number[]; translation?: number[]}[] =
    names.map((name) => ({
      name: 'mixamorig' + name,
      ...(name === 'Hips' ? {translation: [0, 1, 0]} : {}),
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
  nodes[index('LeftUpLeg')].translation = [-0.1, -0.05, 0]
  nodes[index('LeftLeg')].translation = [0, -0.4, 0]
  nodes[index('RightUpLeg')].translation = [0.1, -0.05, 0]
  nodes[index('RightLeg')].translation = [0, -0.4, 0]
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
  const nodes: {name: string; children?: number[]; translation?: number[]}[] =
    names.map((name) => ({
      name,
      ...(name === 'pelvis' ? {translation: [0, 1, 0]} : {}),
    }))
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
  expect(invalid({mode: 'local', limits: true})).toThrow()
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
