/* @jest-environment jsdom */
import {Bone, Group, PerspectiveCamera, Quaternion, Scene, Vector3} from 'three'
import {beginInteraction, getInteractionSnapshot} from '../interaction'
import {applyPose, capturePose} from '../assetLibrary/pose'
import {
  deriveHumanoidFacing,
  measureSkeletonScale,
  resolveControlSpec,
} from './controlSpec'
import {createFullbodyControls} from './fullbodyControls'
import {resolveFullbodyRig} from './fullbodyPoints'
import {FullbodySolver} from '@dreamerbird/threeik/fullbody'
import {parsePoseValue, serializeCustomPose} from './poseValue'

function humanoid(scale = 1) {
  const model = new Group()
  model.position.set(3, 0, -2)
  model.rotation.y = 0.4
  model.scale.setScalar(scale)
  const add = (parent: Group | Bone, name: string, position: number[]) => {
    const bone = new Bone()
    bone.name = `mixamorig${name}`
    bone.position.fromArray(position)
    parent.add(bone)
    return bone
  }
  const hips = add(model, 'Hips', [0, 0.9, 0])
  const spine = add(hips, 'Spine', [0, 0.18, 0])
  const chest = add(spine, 'Spine1', [0, 0.17, 0])
  const upperChest = add(chest, 'Spine2', [0, 0.17, 0])
  const head = add(upperChest, 'Head', [0, 0.26, 0])
  for (const side of ['Left', 'Right']) {
    const sign = side === 'Left' ? 1 : -1
    const shoulder = add(upperChest, `${side}Shoulder`, [sign * 0.1, 0, 0])
    const arm = add(shoulder, `${side}Arm`, [sign * 0.1, 0, 0])
    const elbow = add(arm, `${side}ForeArm`, [sign * 0.25, -0.1, 0])
    add(elbow, `${side}Hand`, [sign * 0.2, -0.13, 0.08])
    const leg = add(hips, `${side}UpLeg`, [sign * 0.1, 0, 0])
    const knee = add(leg, `${side}Leg`, [0, -0.45, 0.04])
    add(knee, `${side}Foot`, [0, -0.42, -0.04])
  }
  return {model, hips, head}
}

test('resolves Fullbody IK controls on a rig with optional bones missing', () => {
  const {model, hips, head} = humanoid()
  const rig = resolveFullbodyRig(model, new Vector3(0, 0, 1))!
  expect(rig.hips).toBe(hips)
  expect(rig.points.find(({id}) => id === 'head')).toMatchObject({bone: head})
  expect(
    rig.points.find(({id}) => id === 'head')?.offset?.length(),
  ).toBeGreaterThan(0)
  expect(
    rig.points.filter(({positionEnabled}) => positionEnabled).map(({id}) => id),
  ).toEqual(['armL', 'legL', 'armR', 'legR'])
  expect(rig.points.some(({id}) => id === 'legL:toe')).toBe(false)
})

test('UE humanoid controls match the arm hierarchy across both pose solvers', () => {
  const {model} = humanoid(2)
  const names: Record<string, string> = {
    Hips: 'pelvis',
    Spine: 'spine_01',
    Spine1: 'spine_03',
    Spine2: 'spine_05',
    Head: 'head',
  }
  const limbs = {
    Shoulder: 'clavicle',
    Arm: 'upperarm',
    ForeArm: 'lowerarm',
    Hand: 'hand',
    UpLeg: 'thigh',
    Leg: 'calf',
    Foot: 'foot',
  }
  for (const [side, suffix] of [
    ['Left', 'l'],
    ['Right', 'r'],
  ]) {
    for (const [joint, name] of Object.entries(limbs))
      names[side + joint] = `${name}_${suffix}`
  }
  model.traverse((object) => {
    if ((object as Bone).isBone)
      object.name = names[object.name.slice('mixamorig'.length)]
  })

  const facing = deriveHumanoidFacing(model)!
  expect(facing.length()).toBeCloseTo(1)
  expect(measureSkeletonScale(model)).toBeGreaterThan(1.5)
  expect(resolveControlSpec(model, facing)).toContainEqual(
    expect.objectContaining({
      name: 'armL',
      rootBone: 'upperarm_l',
      middleBone: 'lowerarm_l',
      endBone: 'hand_l',
    }),
  )
  const rig = resolveFullbodyRig(model, facing)
  expect(rig?.points.find((point) => point.id === 'armL')).toMatchObject({
    bone: {name: 'hand_l'},
    localRoot: {name: 'upperarm_l'},
    positionEnabled: true,
  })
  expect(rig?.points.find((point) => point.id === 'armL:root')?.bone.name).toBe(
    'upperarm_l',
  )
})

test('local mode shows one hand, elbow and knee point per side', () => {
  const {model} = humanoid()
  for (const side of ['Left', 'Right']) {
    const hand = model.getObjectByName(`mixamorig${side}Hand`)!
    for (const [finger, offset] of [
      ['Middle', 0],
      ['Pinky', 0.04],
    ] as const) {
      const bone = new Bone()
      bone.name = `mixamorig${side}Hand${finger}1`
      bone.position.set(0.08, 0, offset)
      hand.add(bone)
    }
  }
  model.updateWorldMatrix(true, true)
  const controls = createFullbodyControls({
    poseRoot: model,
    rig: resolveFullbodyRig(model, new Vector3(0, 0, 1))!,
    scene: new Scene(),
    camera: new PerspectiveCamera(),
    dom: document.createElement('canvas'),
    scale: 1,
    dragControl: {lock() {}, unlock() {}},
    invalidate() {},
    onEdit() {},
  })
  try {
    for (const side of ['L', 'R']) {
      for (const id of [`arm${side}`, `arm${side}:elbow`, `leg${side}:elbow`]) {
        expect(
          controls.targets.find(({name}) => name === id)?.ball.visible,
        ).toBe(true)
      }
      for (const id of [
        `arm${side}:elbow-direction`,
        `leg${side}:knee-direction`,
        `arm${side}:palm`,
        `arm${side}:side`,
      ]) {
        expect(
          controls.targets.find(({name}) => name === id)?.ball.visible,
        ).toBe(false)
        expect(
          controls.listIkPoints().some(({pointId}) => pointId === id),
        ).toBe(true)
      }
    }
  } finally {
    controls.dispose()
  }
})

test('local wrist adjustment leaves the torso and opposite limb fixed, even for unreachable targets', () => {
  const {model, hips} = humanoid()
  const rig = resolveFullbodyRig(model, new Vector3(0, 0, 1))!
  const point = rig.points.find(({id}) => id === 'armL')!
  const other = model.getObjectByName('mixamorigRightHand')!
  const beforeHips = hips.quaternion.clone()
  const beforePosition = hips.position.clone()
  const beforeOther = other.getWorldPosition(new Vector3())
  const before = point.bone.getWorldPosition(new Vector3())
  const solver = new FullbodySolver()
  solver.solveLocalPoint(
    point,
    before.clone().add(new Vector3(0, 5, 0)),
    undefined,
    1,
  )
  solver.dispose()
  expect(hips.quaternion.angleTo(beforeHips)).toBeLessThan(1e-7)
  expect(hips.position.distanceTo(beforePosition)).toBeLessThan(1e-7)
  expect(
    other.getWorldPosition(new Vector3()).distanceTo(beforeOther),
  ).toBeLessThan(1e-7)
  expect(
    point.bone.getWorldPosition(new Vector3()).distanceTo(before),
  ).toBeGreaterThan(0.01)
})

test('switching modes preserves the current pose and aligns targets with the bones', () => {
  const {model} = humanoid()
  const rig = resolveFullbodyRig(model, new Vector3(0, 0, 1))!
  const controls = createFullbodyControls({
    poseRoot: model,
    rig,
    scene: new Scene(),
    camera: new PerspectiveCamera(),
    dom: document.createElement('canvas'),
    scale: 1,
    dragControl: {lock() {}, unlock() {}},
    invalidate() {},
    onEdit() {},
  })
  try {
    const wrist = controls
      .listIkPoints()
      .find(({pointId}) => pointId === 'armL')!
    controls.setIkTarget({
      pointId: 'armL',
      position: {...wrist.position, y: wrist.position.y + 0.1},
    })
    expect(controls.backend).toBe('wasm')
    const before = capturePose(model)
    controls.setEditMode('fullbody')
    controls.update()
    expect(capturePose(model)).toEqual(before)
    const visible = controls.targets
      .filter(({ball}) => ball.visible)
      .map(({name}) => name)
    expect(visible).toHaveLength(11)
    expect(visible).toEqual(
      expect.arrayContaining([
        'armL:elbow',
        'armR:elbow',
        'legL:elbow',
        'legR:elbow',
      ]),
    )
    controls.setEditMode('local')
    controls.update()
    expect(capturePose(model)).toEqual(before)
    expect(
      controls.targets.filter(({ball}) => ball.visible).length,
    ).toBeGreaterThan(7)
    for (const point of controls.listIkPoints()) {
      const target = controls.targets.find(({name}) => name === point.pointId)!
      expect(
        target.position.distanceTo(
          new Vector3(point.position.x, point.position.y, point.position.z),
        ),
      ).toBeLessThan(1e-6)
    }
  } finally {
    controls.dispose()
  }
})

test.each([
  ['armL:elbow', 'mixamorigLeftForeArm'],
  ['armR:elbow', 'mixamorigRightForeArm'],
  ['legL:elbow', 'mixamorigLeftLeg'],
  ['legR:elbow', 'mixamorigRightLeg'],
])('moves %s in fullbody mode', (pointId, boneName) => {
  const {model} = humanoid()
  const controls = createFullbodyControls({
    poseRoot: model,
    rig: resolveFullbodyRig(model, new Vector3(0, 0, 1))!,
    scene: new Scene(),
    camera: new PerspectiveCamera(),
    dom: document.createElement('canvas'),
    scale: 1,
    dragControl: {lock() {}, unlock() {}},
    invalidate() {},
    onEdit() {},
  })
  try {
    controls.setEditMode('fullbody')
    const target = controls.targets.find(({name}) => name === pointId)!
    const bone = model.getObjectByName(boneName)!
    const initial = bone.getWorldPosition(new Vector3())
    expect(target.ball.visible).toBe(true)
    target.position.z += 0.1
    target.onMoved?.()
    for (let frame = 0; frame < 8; frame++) controls.update()
    expect(
      bone.getWorldPosition(new Vector3()).distanceTo(initial),
    ).toBeGreaterThan(0.01)
  } finally {
    controls.dispose()
  }
})

test('dragging a wrist in local mode keeps the torso and other arm in place', () => {
  const {model, hips} = humanoid()
  const controls = createFullbodyControls({
    poseRoot: model,
    rig: resolveFullbodyRig(model, new Vector3(0, 0, 1))!,
    scene: new Scene(),
    camera: new PerspectiveCamera(),
    dom: document.createElement('canvas'),
    scale: 1,
    dragControl: {lock() {}, unlock() {}},
    invalidate() {},
    onEdit() {},
  })
  try {
    const target = controls.targets.find(({name}) => name === 'armL')!
    const wrist = model.getObjectByName('mixamorigLeftHand')!
    const other = model.getObjectByName('mixamorigRightHand')!
    const startWrist = wrist.getWorldPosition(new Vector3())
    const startOther = other.getWorldPosition(new Vector3())
    const startHips = hips.quaternion.clone()
    target.position.y += 0.12
    target.onMoved?.()
    for (let frame = 0; frame < 8; frame++) controls.update()
    expect(
      wrist.getWorldPosition(new Vector3()).distanceTo(startWrist),
    ).toBeGreaterThan(0.01)
    expect(
      other.getWorldPosition(new Vector3()).distanceTo(startOther),
    ).toBeLessThan(1e-7)
    expect(hips.quaternion.angleTo(startHips)).toBeLessThan(1e-7)
  } finally {
    controls.dispose()
  }
})

test.each([
  ['armL:clavicle', 'mixamorigLeftShoulder', 'mixamorigRightHand'],
  ['armL:root', 'mixamorigLeftArm', 'mixamorigRightHand'],
  ['legL:root', 'mixamorigLeftUpLeg', 'mixamorigRightFoot'],
])(
  'moving %s changes only the selected branch and remains bounded',
  (id, boneName, otherName) => {
    const {model, hips} = humanoid()
    const controls = createFullbodyControls({
      poseRoot: model,
      rig: resolveFullbodyRig(model, new Vector3(0, 0, 1))!,
      scene: new Scene(),
      camera: new PerspectiveCamera(),
      dom: document.createElement('canvas'),
      scale: 1,
      dragControl: {lock() {}, unlock() {}},
      invalidate() {},
      onEdit() {},
    })
    try {
      const target = controls.targets.find(({name}) => name === id)!
      const bone = model.getObjectByName(boneName)!
      const other = model.getObjectByName(otherName)!
      const initial = bone.getWorldPosition(new Vector3())
      const otherInitial = other.getWorldPosition(new Vector3())
      const hipsInitial = hips.position.clone()
      target.position.y += 0.08
      target.onMoved?.()
      for (let frame = 0; frame < 8; frame++) controls.update()
      expect(
        bone.getWorldPosition(new Vector3()).distanceTo(initial),
      ).toBeGreaterThan(0.04)
      expect(
        other.getWorldPosition(new Vector3()).distanceTo(otherInitial),
      ).toBeLessThan(1e-7)
      expect(hips.position.distanceTo(hipsInitial)).toBeLessThan(1e-7)
      const restored = humanoid()
      const saved = parsePoseValue(serializeCustomPose(capturePose(model)))
      if (saved?.kind !== 'custom')
        throw new Error('Expected a saved custom pose')
      applyPose(restored.model, saved.bones)
      expect(
        restored.model
          .getObjectByName(boneName)!
          .getWorldPosition(new Vector3())
          .distanceTo(bone.getWorldPosition(new Vector3())),
      ).toBeLessThan(1e-7)
      target.position.y += 10
      target.onMoved?.()
      for (let frame = 0; frame < 8; frame++) controls.update()
      expect(
        bone.getWorldPosition(new Vector3()).distanceTo(initial),
      ).toBeLessThanOrEqual(0.201)
    } finally {
      controls.dispose()
    }
  },
)

test.each([0.5, 1, 4])(
  'reduces wrist translation and rotation errors at scale %s',
  (scale) => {
    const {model, hips} = humanoid(scale)
    const wrist = model.getObjectByName('mixamorigLeftHand')!
    const currentPosition = wrist.getWorldPosition(new Vector3())
    const target = currentPosition.clone().add(new Vector3(0, 0.12 * scale, 0))
    const currentRotation = wrist.getWorldQuaternion(new Quaternion())
    const targetRot = new Quaternion()
      .setFromAxisAngle(new Vector3(0, 0, 1), 0.35)
      .multiply(currentRotation)
    const solver = new FullbodySolver()
    solver.solve(
      [{effector: wrist, root: hips, target, targetRot, rotWeight: 1}],
      {iterations: 24, step: 0.12, scale},
    )
    solver.dispose()
    expect(
      wrist.getWorldPosition(new Vector3()).distanceTo(target),
    ).toBeLessThan(0.03 * scale)
    expect(
      wrist.getWorldQuaternion(new Quaternion()).angleTo(targetRot),
    ).toBeLessThan(0.05)
    expect(hips.position.y).not.toBeCloseTo(0.9, 4)

    const restored = humanoid(scale)
    const saved = parsePoseValue(serializeCustomPose(capturePose(model)))
    if (saved?.kind !== 'custom')
      throw new Error('Expected a saved custom pose')
    applyPose(restored.model, saved.bones)
    expect(capturePose(restored.model)).toEqual(capturePose(model))
  },
)

test('modal local wrist previews respect the selected branch without committing an edit', () => {
  const {model, hips} = humanoid()
  const onEdit = jest.fn()
  const controls = createFullbodyControls({
    poseRoot: model,
    rig: resolveFullbodyRig(model, new Vector3(0, 0, 1))!,
    scene: new Scene(),
    camera: new PerspectiveCamera(),
    dom: document.createElement('canvas'),
    scale: 1,
    dragControl: {lock() {}, unlock() {}},
    invalidate() {},
    onEdit,
  })
  try {
    const wrist = model.getObjectByName('mixamorigLeftHand')!
    const other = model.getObjectByName('mixamorigRightHand')!
    const otherStart = other.getWorldPosition(new Vector3())
    const hipsStart = hips.quaternion.clone()
    const move = controls.getModalTarget('armL', 'translate')!
    move.apply(
      move.startPos.clone().add(new Vector3(0, 0.12, 0)),
      new Quaternion(),
    )
    expect(
      wrist.getWorldPosition(new Vector3()).distanceTo(move.startPos),
    ).toBeGreaterThan(0.01)
    const rotate = controls.getModalTarget('armL', 'rotate')!
    rotate.apply(
      rotate.startPos,
      new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), Math.PI / 6),
    )
    expect(
      wrist.getWorldQuaternion(new Quaternion()).angleTo(rotate.orientation),
    ).toBeGreaterThan(0.1)
    expect(
      other.getWorldPosition(new Vector3()).distanceTo(otherStart),
    ).toBeLessThan(1e-7)
    expect(hips.quaternion.angleTo(hipsStart)).toBeLessThan(1e-7)
    expect(onEdit).not.toHaveBeenCalled()
  } finally {
    controls.dispose()
  }
})

test('cancelling an IK gesture restores its pose without committing', () => {
  const {model, hips} = humanoid()
  const dom = document.createElement('canvas')
  const onEdit = jest.fn()
  const controls = createFullbodyControls({
    rig: resolveFullbodyRig(model, new Vector3(0, 0, 1))!,
    poseRoot: model,
    scene: new Scene(),
    camera: new PerspectiveCamera(),
    dom,
    scale: 1,
    dragControl: {lock() {}, unlock() {}},
    invalidate() {},
    onEdit,
  })
  try {
    const before = capturePose(model)
    const target = controls.targets.find(({name}) => name === 'armL')!
    const other = beginInteraction({tool: 'timeline.drag'})!
    try {
      target.onPress?.()
      target.onMoved?.()
      expect(onEdit).not.toHaveBeenCalled()
      expect(other.active()).toBe(true)
    } finally {
      other.end()
    }
    target.onPress?.()
    hips.position.x += 1
    target.onMoved?.()
    dom.dispatchEvent(new Event('pointercancel'))
    expect(capturePose(model)).toEqual(before)
    expect(onEdit).not.toHaveBeenCalled()
  } finally {
    controls.dispose()
  }
})

test('confirming an IK gesture commits its edit once', () => {
  const {model} = humanoid()
  const dom = document.createElement('canvas')
  const onEdit = jest.fn()
  const controls = createFullbodyControls({
    rig: resolveFullbodyRig(model, new Vector3(0, 0, 1))!,
    poseRoot: model,
    scene: new Scene(),
    camera: new PerspectiveCamera(),
    dom,
    scale: 1,
    dragControl: {lock() {}, unlock() {}},
    invalidate() {},
    onEdit,
  })
  try {
    const target = controls.targets.find(({name}) => name === 'armL')!
    target.onPress?.()
    target.onMoved?.()
    target.onMoved?.()
    expect(onEdit).not.toHaveBeenCalled()
    window.dispatchEvent(new Event('pointerup'))
    expect(onEdit).toHaveBeenCalledTimes(1)
  } finally {
    controls.dispose()
  }
})

function poseFixture() {
  const {model} = humanoid(1.5)
  const onEdit = jest.fn()
  const controls = createFullbodyControls({
    poseRoot: model,
    rig: resolveFullbodyRig(model, new Vector3(0, 0, 1))!,
    scene: new Scene(),
    camera: new PerspectiveCamera(),
    dom: document.createElement('canvas'),
    scale: 1.5,
    dragControl: {lock() {}, unlock() {}},
    invalidate() {},
    onEdit,
  })
  return {model, controls, onEdit}
}

test('FK writes one local joint, follows parent space and rebases IK targets', () => {
  const {model, controls, onEdit} = poseFixture()
  try {
    const before = capturePose(model)
    const hand = model.getObjectByName('mixamorigLeftHand')!
    const start = hand.getWorldPosition(new Vector3())
    const elbow = model.getObjectByName('mixamorigLeftForeArm')!
    const jointId = 'armL:elbow'
    expect(
      controls.listFkJoints().find((j) => j.jointId === jointId)?.boneName,
    ).toBe(elbow.name)
    controls.setPoseSettings({limits: true})
    const quaternion = {x: 0, y: 0, z: 2, w: 0}
    expect(controls.setFkRotation({jointId, quaternion})?.maxAngle).toBe(155)
    expect(controls.getPoseSettings()).toEqual({mode: 'fk', limits: true})
    expect(controls.getSelectionModes()).toEqual({move: false, rotate: true})
    expect(elbow.quaternion.angleTo(new Quaternion())).toBeCloseTo(
      (155 * Math.PI) / 180,
    )
    expect(
      start.distanceTo(hand.getWorldPosition(new Vector3())),
    ).toBeGreaterThan(0.25)
    const after = capturePose(model)
    expect(after).toEqual({...before, [elbow.name]: after[elbow.name]})
    expect(controls.getModalTarget(jointId, 'translate')).toBeUndefined()
    controls.setEditMode('fullbody')
    controls.update()
    expect(capturePose(model)).toEqual(after)
    expect(
      controls.targets
        .find((t) => t.name === 'armL')!
        .position.distanceTo(hand.getWorldPosition(new Vector3())),
    ).toBeLessThan(1e-6)
    expect(onEdit).toHaveBeenCalledTimes(1)
  } finally {
    controls.dispose()
  }
})

test('modal FK rotates the selected bone without moving its parent or dirtying the preview', () => {
  const {model, controls, onEdit} = poseFixture()
  try {
    controls.setEditMode('fk')
    const head = model.getObjectByName('mixamorigHead')!
    const rotate = controls.getModalTarget('head', 'rotate')!
    const before = capturePose(model)
    const delta = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), 0.4)
    expect(
      rotate.startPos.distanceTo(head.getWorldPosition(new Vector3())),
    ).toBeLessThan(1e-6)
    rotate.apply(rotate.startPos, delta)
    const after = capturePose(model)
    expect(after).toEqual({...before, [head.name]: after[head.name]})
    expect(
      head
        .getWorldQuaternion(new Quaternion())
        .angleTo(delta.multiply(rotate.orientation)),
    ).toBeLessThan(1e-6)
    expect(onEdit).not.toHaveBeenCalled()
  } finally {
    controls.dispose()
  }
})

test('directional mirror leaves source untouched and a full swap is reversible', () => {
  const {model, controls, onEdit} = poseFixture()
  try {
    const left = model.getObjectByName('mixamorigLeftForeArm')!
    const right = model.getObjectByName('mixamorigRightForeArm')!
    const hips = model.getObjectByName('mixamorigHips')!
    left.rotation.z = 0.6
    hips.position.x = 0.15
    expect(controls.mirrorPose('leftToRight')).toBe(true)
    expect(left.rotation.z).toBeCloseTo(0.6)
    expect(right.rotation.z).toBeCloseTo(-0.6)
    expect(hips.position.x).toBeCloseTo(0.15)
    right.rotation.z = -0.25
    expect(controls.mirrorPose('swap')).toBe(true)
    expect(hips.position.x).toBeCloseTo(-0.15)
    expect(left.rotation.z).toBeCloseTo(0.25)
    expect(right.rotation.z).toBeCloseTo(-0.6)
    controls.mirrorPose('swap')
    controls.update()
    expect(hips.position.x).toBeCloseTo(0.15)
    expect(right.rotation.z).toBeCloseTo(-0.25)
    expect(left.rotation.z).toBeCloseTo(0.6)
    expect(onEdit).toHaveBeenCalledTimes(3)
  } finally {
    controls.dispose()
  }
})

test('bad and concurrent FK edits do not displace the session, and a valid preset clears stale targets', () => {
  const {model, controls, onEdit} = poseFixture()
  try {
    const jointId = 'armL'
    const before = capturePose(model)
    const invalid = {x: 0, y: 0, z: 0, w: 0}
    expect(
      controls.setFkRotation({jointId, quaternion: invalid}),
    ).toBeUndefined()
    const busy = beginInteraction({tool: 'timeline.drag'})!
    try {
      expect(
        controls.setFkRotation({jointId, quaternion: {...invalid, w: 1}}),
      ).toBeUndefined()
      expect(controls.mirrorPose('swap')).toBe(false)
    } finally {
      busy.end()
    }
    expect(capturePose(model)).toEqual(before)
    expect(onEdit).not.toHaveBeenCalled()
    controls.setEditMode('fk')
    const wrist = controls.listIkPoints().find((p) => p.pointId === 'armL')!
    controls.setIkTarget({
      pointId: 'armL',
      position: {...wrist.position, y: wrist.position.y + 0.1},
    })
    expect(controls.getPoseSettings().mode).toBe('fullbody')
    expect(controls.applyPreset(before)).toBe(true)
    controls.update()
    expect(capturePose(model)).toEqual(before)
  } finally {
    controls.dispose()
  }
})

test('explicit local targets preserve the torso and opposite arm, omitted mode uses fullbody', () => {
  const {model, controls} = poseFixture()
  try {
    controls.setEditMode('fk')
    const before = capturePose(model)
    const pointId = 'armL'
    const wrist = controls.listIkPoints().find((p) => p.pointId === pointId)!
    const position = {...wrist.position, y: wrist.position.y + 0.16}
    const moved = controls.setIkTarget({pointId, position, mode: 'local'})!
    expect(controls.getPoseSettings().mode).toBe('local')
    expect(moved.position.y).toBeGreaterThan(wrist.position.y + 0.01)
    const after = capturePose(model)
    for (const name of [
      'Hips',
      'Spine',
      'RightArm',
      'RightForeArm',
      'RightHand',
    ]) {
      expect(after['mixamorig' + name]).toEqual(before['mixamorig' + name])
    }
    controls.setIkTarget({pointId, position})
    expect(controls.getPoseSettings().mode).toBe('fullbody')
  } finally {
    controls.dispose()
  }
})

test('fullbody touch drag isolates pointers and restores canceled or unchanged gestures', () => {
  const {model} = humanoid()
  const camera = new PerspectiveCamera(45, 1, 0.1, 100)
  camera.position.set(3, 1.3, 2)
  camera.lookAt(3, 1.3, -2)
  camera.updateMatrixWorld()
  const dom = document.createElement('canvas')
  const size = 500
  const rect = {
    x: 0,
    y: 0,
    left: 0,
    top: 0,
    right: size,
    bottom: size,
    width: size,
    height: size,
  }
  dom.getBoundingClientRect = () => ({...rect, toJSON: () => rect})
  document.body.append(dom)
  let editing = 0
  let locked = false
  const controls = createFullbodyControls({
    rig: resolveFullbodyRig(model, new Vector3(0, 0, 1))!,
    poseRoot: model,
    scene: new Scene(),
    camera,
    dom,
    scale: 1,
    dragControl: {
      lock() {
        locked = true
      },
      unlock() {
        locked = false
      },
    },
    invalidate() {},
    onEdit() {
      editing++
    },
  })
  function pointer(
    type: string,
    id: number,
    x: number,
    y: number,
    pointerType = 'touch',
  ) {
    const event = new MouseEvent(type, {bubbles: true, clientX: x, clientY: y})
    Object.defineProperties(event, {
      pointerId: {value: id},
      pointerType: {value: pointerType},
    })
    dom.dispatchEvent(event)
  }
  try {
    controls.setEditMode('fullbody')
    const targets = ['armL', 'armR'].map(
      (name) => controls.targets.find((target) => target.name === name)!,
    )
    const positions = targets.map((target) => target.position.clone())
    const [left, right] = positions.map((position) => {
      const p = position.clone().project(camera)
      return {x: ((p.x + 1) * size) / 2, y: ((1 - p.y) * size) / 2}
    })
    const before = capturePose(model)
    const start = () => {
      pointer('pointerdown', 2, left.x, left.y)
      pointer('pointerdown', 3, right.x, right.y)
      expect(targets.every((target) => target.isDragging)).toBe(true)
      expect(locked).toBe(true)
      pointer('pointermove', 2, left.x, left.y + 24)
      expect(targets[0].position.distanceTo(positions[0])).toBeGreaterThan(0.1)
      expect(targets[1].position).toEqual(positions[1])
      pointer('pointermove', 3, right.x, right.y + 16)
      expect(targets[1].position.distanceTo(positions[1])).toBeGreaterThan(0.05)
      controls.flush()
      expect(capturePose(model)).not.toEqual(before)
    }

    start()
    const goals = targets.map((target) => target.position.clone())
    pointer('pointerdown', 4, 0, 0)
    pointer('pointermove', 4, 200, 100)
    pointer('pointerup', 4, 200, 100)
    pointer('pointermove', 1, 300, 140, 'mouse')
    pointer('pointerup', 1, 300, 140, 'mouse')
    expect(targets.every((target) => target.isDragging)).toBe(true)
    expect(targets.map((target) => target.position)).toEqual(goals)
    pointer('pointerdown', 5, 0, 0)
    pointer('pointercancel', 2, left.x, left.y + 24)
    expect(editing).toBe(0)
    expect(locked).toBe(false)
    expect(capturePose(model)).toEqual(before)

    targets[0].onPress?.()
    expect(getInteractionSnapshot().busy).toBe(true)
    pointer('pointermove', 3, right.x, right.y + 28)
    pointer('pointerup', 3, right.x, right.y + 28)
    pointer('pointerup', 5, 200, 100)
    expect(getInteractionSnapshot().busy).toBe(true)
    controls.cancelGesture()

    start()
    pointer('pointermove', 2, left.x, left.y)
    pointer('pointermove', 3, right.x, right.y)
    pointer('pointerup', 2, left.x, left.y)
    pointer('pointerup', 3, right.x, right.y)
    expect(locked).toBe(false)
    expect(editing).toBe(0)
    expect(capturePose(model)).toEqual(before)

    start()
    pointer('pointerup', 2, left.x, left.y + 24)
    expect(targets[0].isDragging).toBe(false)
    expect(targets[1].isDragging).toBe(true)
    expect(locked).toBe(true)
    expect(editing).toBe(0)
    const leftGoal = targets[0].position.clone()
    pointer('pointermove', 3, right.x, right.y + 32)
    expect(targets[0].position).toEqual(leftGoal)
    pointer('pointerup', 3, right.x, right.y + 32)
    expect(targets.every((target) => !target.isDragging)).toBe(true)
    expect(locked).toBe(false)
    expect(editing).toBe(1)
  } finally {
    controls.dispose()
    dom.remove()
  }
})
