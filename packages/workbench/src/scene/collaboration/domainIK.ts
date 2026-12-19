import type {FullbodySolver} from '@dreamerbird/threeik/fullbody'
import {Bone, Object3D, Quaternion, Vector3} from 'three'
import type {Item} from './domainScene'
import {applyPose, capturePose} from '../assetLibrary/pose'
import {mirrorPoseBones, type MirrorDirection} from '../poseMode/jointEditing'
import type {PoseBones} from '../poseMode/poseOverride'
import {serializeCustomPose} from '../poseMode/poseValue'
import {pose} from './domainAnimation'
import {ensure, identifier, tuple} from './domainPipe'

let solverType: typeof FullbodySolver | undefined
export function configureSharedIK(Solver: typeof FullbodySolver) {
  solverType = Solver
}

export function hasSharedIK() {
  return solverType !== undefined
}

export type SharedRig = {
  parents: Record<string, string | null>
  points: Record<string, {root: string; bone: string}>
  scale: number
  rest?: Record<
    string,
    {
      parent: string | null
      position: [number, number, number]
      rotation: [number, number, number, number]
      parentRotation: [number, number, number, number]
    }
  >
}

function targetRotation(value: unknown) {
  const [x, y, z, w] = tuple(value, 4)
  const length = Math.hypot(x, y, z, w)
  ensure(Number.isFinite(length) && length > 1e-10, '无效旋转目标')
  return new Quaternion(x / length, y / length, z / length, w / length)
}

export function solvePose(
  bones: PoseBones,
  owner: Item,
  pointId: string,
  target: unknown,
  fullbody = false,
  additional: [string, unknown, unknown?][] = [],
  rotation?: unknown,
) {
  const rig = owner.entry.rig!
  ensure(
    Object.hasOwn(rig.points, pointId) &&
      Number.isFinite(rig.scale) &&
      rig.scale > 0,
    '无效控制点或骨架单位',
  )
  const joints = new Map<string, Bone>()
  const names = Object.keys(rig.parents)
  ensure(
    names.length > 0 &&
      names.length <= 512 &&
      names.length === Object.keys(bones).length,
    '骨骼数目不匹配',
  )
  for (const name of names) {
    ensure(identifier(name) && Object.hasOwn(bones, name), '无效骨骼绑定')
    const joint = new Bone()
    joint.name = name
    tuple(bones[name].position, 3)
    ensure(
      Math.abs(Math.hypot(...tuple(bones[name].rotation, 4)) - 1) < 1e-5,
      '无效骨骼旋转',
    )
    joints.set(name, joint)
  }
  const roots = names.filter((name) => rig.parents[name] === null)
  ensure(roots.length > 0, '骨架需要根节点')
  for (const [name, joint] of joints) {
    if (rig.parents[name] === null) continue
    const parent = joints.get(rig.parents[name]!)
    ensure(parent && parent !== joint, '无效父骨骼')
    parent.add(joint)
  }
  const topJoint = (joint: Bone) => {
    let current = joint
    while (current.parent) current = current.parent as Bone
    return current
  }
  let solverRoot: Bone | undefined
  const angles = owner.props.rotation as
    | Partial<Record<'x' | 'y' | 'z', number>>
    | undefined
  const scale = owner.props.scale as
    | Partial<Record<'x' | 'y' | 'z', number>>
    | undefined
  const size = scale?.x ?? 1
  ensure(
    size > 0 && (scale?.y ?? 1) === size && (scale?.z ?? 1) === size,
    'IK 要求等比缩放',
  )
  const origin = new Object3D()
  origin.position.fromArray(owner.position)
  origin.rotation.set(angles?.x ?? 0, angles?.y ?? 0, angles?.z ?? 0)
  origin.scale.setScalar(size)
  for (const name of roots) origin.add(joints.get(name)!)
  ensure(applyPose(origin, bones).missed.length === 0, '骨骼层级不连通')
  const seen = new Set<Bone>()
  const constraint = ([id, value, rot]: [string, unknown, unknown?]) => {
    ensure(Object.hasOwn(rig.points, id), '控制点未登记')
    const point = rig.points[id]
    const localRoot = joints.get(point.root)
    const bone = joints.get(point.bone)
    ensure(localRoot && bone && bone !== localRoot, '未找到完整 IK 链')
    ensure(!seen.has(bone), '控制点重复绑定同一骨骼')
    seen.add(bone)
    let ancestor = bone.parent
    while (ancestor && ancestor !== localRoot) ancestor = ancestor.parent
    ensure(ancestor === localRoot, '控制点骨骼不属于指定 IK 链')
    const top = topJoint(bone)
    if (!solverRoot) solverRoot = top
    else ensure(solverRoot === top, 'IK 控制点不属于同一骨架根')
    const targetRot = rot === undefined ? undefined : targetRotation(rot)
    return {
      localRoot,
      effector: bone,
      root: solverRoot,
      target: new Vector3().fromArray(tuple(value, 3)),
      posWeight: 1,
      ...(targetRot ? {targetRot, rotWeight: 1} : {rotWeight: 0}),
    }
  }
  const primary = constraint([pointId, target, rotation])
  const primaryRotation = 'targetRot' in primary ? primary.targetRot : undefined
  const constraints = [primary, ...additional.map(constraint)]
  ensure(solverType, '宿主未加载 IK 求解器')
  const solver = new solverType({backend: 'typescript'})
  try {
    origin.updateMatrixWorld(true)
    for (let frame = 0; frame < 8; frame++) {
      if (fullbody) {
        solver.solve(constraints, {
          iterations: 6,
          step: 0.12,
          scale: rig.scale * size,
          rootStep: 0.15,
          rootClamp: 0.06,
          rotGain: 0.5,
        })
        continue
      }
      solver.solveLocalPoint(
        {id: pointId, localRoot: primary.localRoot, bone: primary.effector},
        primary.target,
        primaryRotation,
        rig.scale * size,
      )
    }
    const output = capturePose(origin)
    for (const joint of Object.values(output)) {
      tuple(joint.position, 3)
      tuple(joint.rotation, 4)
    }
    return serializeCustomPose(output)
  } finally {
    solver.dispose()
  }
}

export function mirrorPose(
  raw: unknown,
  rig: SharedRig | undefined,
  direction: MirrorDirection,
) {
  ensure(rig?.rest, '模型缺少骨架静止姿态')
  const previous = pose(raw)
  ensure(previous, '需要已有自定义姿势')
  const mirrored = mirrorPoseBones(previous, rig.rest, direction)
  ensure(mirrored, '无法映射骨架左右骨骼')
  const next: PoseBones = {...previous}
  for (const [name, components] of Object.entries(mirrored))
    next[name] = {...next[name], ...components}
  const value = serializeCustomPose(next)
  const restore: PoseBones = {}
  let reversible = true
  for (const [name, components] of Object.entries(mirrored)) {
    const before = previous[name]
    restore[name] = {}
    if (components.rotation) {
      if (before?.rotation) restore[name].rotation = before.rotation
      else reversible = false
    }
    if (components.position) {
      if (before?.position) restore[name].position = before.position
      else reversible = false
    }
  }
  return {
    value,
    restore: reversible ? JSON.stringify(restore) : undefined,
  }
}
