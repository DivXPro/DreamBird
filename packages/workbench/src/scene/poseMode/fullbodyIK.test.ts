/* @jest-environment jsdom */
import {Bone, Group, PerspectiveCamera, Quaternion, Scene, Vector3} from 'three'
import {beginInteraction} from '../interaction'
import {applyPose, capturePose} from '../assetLibrary/pose'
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
