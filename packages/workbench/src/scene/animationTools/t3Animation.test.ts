import {mkdirSync, writeFileSync} from 'node:fs'
import {join} from 'node:path'
import type {ISheetObject} from '@dreamerbird/core'
import {Bone, Group, Quaternion, Vector3, type Object3D} from 'three'
import {buildCharacterPathSampler} from '../characterPaths/sampler'
import {applyCharacterFollowPath} from '../followPath'
import {registerContactModel, restoreContacts, solveAt} from './contact'

const fps = 60
type Metric = {name: string; value: number; unit: string; limit: number}
const metrics: Metric[] = []

function check(peaks: Metric[]) {
  metrics.push(...peaks)
  // Include the scene, metric and threshold in Jest's diff on failure.
  expect(
    peaks.filter(({value, limit}) => !Number.isFinite(value) || value > limit),
  ).toEqual([])
}

afterAll(() => {
  const dir = process.env.SCENE_REPORT_DIR
  if (dir) {
    mkdirSync(dir, {recursive: true})
    writeFileSync(join(dir, 't3.json'), JSON.stringify(metrics, null, 2))
  }
})

function mount(id: string, sheet: object, animationContacts = '') {
  const group = new Group()
  const instance = new Group()
  group.add(instance)
  const object = {
    sheet,
    value: {animationContacts},
  } as unknown as ISheetObject<any>
  const dispose = registerContactModel(id, {object, instance, group})
  return {group, instance, dispose}
}

function bone(parent: Object3D, name: string, x: number, y: number, z: number) {
  const child = new Bone()
  child.name = name
  child.position.set(x, y, z)
  parent.add(child)
  return child
}

function rider(moving: boolean) {
  const sheet = {}
  const grip = new Vector3(0.78, 1.29, 0.21)
  const ankleHeight = 0.06
  const locks = [
    {limb: 'leftFoot', point: new Vector3(-0.12, ankleHeight, 0)},
    {limb: 'rightFoot', point: new Vector3(0.12, ankleHeight, 0)},
    {limb: 'rightHand', point: grip},
  ].map(({limb, point}) => ({
    contactId: limb,
    limb,
    point,
    targetId: moving ? 'model:deck' : undefined,
    startMs: 0,
    endMs: 2000,
    weight: 1,
    fadeMs: 0,
  }))
  const deck = mount('deck', sheet)
  const actor = mount('actor', sheet, JSON.stringify(locks))
  const hips = bone(actor.instance, 'Hips', 0, 0.88, 0)
  const feet = (['Left', 'Right'] as const).map((side) => {
    const x = side === 'Left' ? -0.12 : 0.12
    const thigh = bone(hips, side + 'UpLeg', x, 0, 0)
    const knee = bone(thigh, side + 'Leg', 0, -0.44, 0.1)
    const foot = bone(knee, side + 'Foot', 0, -0.44, -0.1)
    return {x, foot}
  })
  const arm = bone(hips, 'RightArm', 0.2, 0.51, 0)
  const elbow = bone(arm, 'RightForeArm', 0.34, 0, -0.09)
  const hand = bone(elbow, 'RightHand', 0.34, 0, 0.09)

  function sample(frame: number) {
    restoreContacts(actor.instance)
    const phase = (frame * Math.PI) / fps
    if (moving) {
      deck.group.position.set(
        frame / fps,
        0.3 * Math.sin(phase),
        0.4 * Math.cos(phase),
      )
      deck.group.rotation.set(
        0.1 * Math.sin(phase),
        phase,
        0.08 * Math.cos(phase),
      )
      actor.group.position.copy(deck.group.position)
      actor.group.quaternion.copy(deck.group.quaternion)
    }
    // A moving pelvis would pull both feet off their marks without IK.
    hips.position.set(
      0.04 * Math.sin(phase),
      0.88 + 0.02 * Math.cos(phase * 2),
      0.03 * Math.cos(phase),
    )
    actor.group.updateMatrixWorld(true)
    solveAt('actor', (frame * 1000) / fps)
  }
  return {
    sample,
    feet,
    hand,
    grip,
    ankleHeight,
    hips,
    deck: deck.group,
    dispose() {
      actor.dispose()
      deck.dispose()
    },
  }
}

test.each(['ground', 'platform'])(
  'T3 %s keeps feet planted and hand on rail during sway',
  (scene) => {
    const rig = rider(scene === 'platform')
    const previous = new Map<Bone, Quaternion>()
    let slide = 0,
      penetration = 0,
      lift = 0,
      reach = 0,
      turn = 0
    try {
      for (let frame = 0; frame < fps * 2; frame++) {
        rig.sample(frame)
        rig.hips.traverse((bone) => {
          if (!(bone instanceof Bone)) return
          if (!bone.matrixWorld.elements.every(Number.isFinite)) {
            throw new Error(
              `${scene} frame ${frame}: invalid transform on ${bone.name}`,
            )
          }
          const before = previous.get(bone)
          if (before) turn = Math.max(turn, before.angleTo(bone.quaternion))
          previous.set(bone, bone.quaternion.clone())
        })
        // Use sole markers in deck space, including the deck's changing normal.
        for (const {foot, x} of rig.feet) {
          for (const z of [-0.06, 0.12]) {
            const sole = foot.localToWorld(new Vector3(0, -rig.ankleHeight, z))
            rig.deck.worldToLocal(sole)
            slide = Math.max(slide, Math.hypot(sole.x - x, sole.z - z))
            penetration = Math.max(penetration, -sole.y)
            lift = Math.max(lift, sole.y)
          }
        }
        const hand = rig.deck.worldToLocal(
          rig.hand.getWorldPosition(new Vector3()),
        )
        reach = Math.max(reach, hand.distanceTo(rig.grip))
      }
    } finally {
      rig.dispose()
    }
    check([
      {name: scene + '.footSlide', value: slide * 1000, unit: 'mm', limit: 5},
      {
        name: scene + '.penetration',
        value: penetration * 1000,
        unit: 'mm',
        limit: 3,
      },
      {name: scene + '.footLift', value: lift * 1000, unit: 'mm', limit: 3},
      {name: scene + '.handError', value: reach * 1000, unit: 'mm', limit: 5},
      {
        name: scene + '.jointStep',
        value: (turn * 180) / Math.PI,
        unit: 'deg/frame',
        limit: 5,
      },
    ])
  },
)

test('T3 closed character path crosses the seam without position or heading jumps', () => {
  // Four cubic quarter circles, radius 1 m. The analytic circle is an
  // independent reference for both progress and orientation.
  const handle = (4 / 3) * Math.tan(Math.PI / 8)
  const points = Array.from({length: 4}, (_, index) => {
    const theta = (index * Math.PI) / 2
    const x = Math.cos(theta),
      z = Math.sin(theta)
    const right = new Vector3(-z, 0, x).multiplyScalar(handle)
    return {
      key: String(index),
      closed: index === 0,
      position: new Vector3(x, 0, z),
      handleType: 'aligned' as const,
      handles: {right, left: right.clone().negate()},
    }
  })
  const path = buildCharacterPathSampler(points, {
    position: new Vector3(),
    rotation: new Vector3(),
    scale: new Vector3(1, 1, 1),
  })!
  const actor = new Group()
  const forward = new Vector3(0, 0, 1)
  const last = new Quaternion()
  let drift = 0,
    heading = 0,
    step = 0,
    distanceError = 0
  const lapFrames = fps * 4
  for (let frame = 0; frame <= lapFrames + fps; frame++) {
    const progress = (frame / lapFrames) * 100
    const sample = path.sample(progress, forward)
    applyCharacterFollowPath(actor, {...sample, orient: true}, 1, false)
    const theta = (frame / lapFrames) * Math.PI * 2
    const expected = new Vector3(Math.cos(theta), 0, Math.sin(theta))
    const tangent = new Vector3(-expected.z, 0, expected.x)
    drift = Math.max(drift, actor.position.distanceTo(expected))
    heading = Math.max(
      heading,
      forward.clone().applyQuaternion(actor.quaternion).angleTo(tangent),
    )
    if (frame) step = Math.max(step, actor.quaternion.angleTo(last))
    last.copy(actor.quaternion)
    distanceError = Math.max(
      distanceError,
      Math.abs(path.distanceAt(progress) - theta),
    )
  }
  check([
    {name: 'path.positionError', value: drift * 1000, unit: 'mm', limit: 2},
    {
      name: 'path.distanceError',
      value: distanceError * 1000,
      unit: 'mm',
      limit: 2,
    },
    {
      name: 'path.headingError',
      value: (heading * 180) / Math.PI,
      unit: 'deg',
      limit: 0.5,
    },
    {
      name: 'path.headingStep',
      value: (step * 180) / Math.PI,
      unit: 'deg/frame',
      limit: 2,
    },
  ])
})
