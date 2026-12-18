import type {FullbodySolver} from '@dreamerbird/threeik/fullbody'
import {Bone, Vector3} from 'three'
import type {Item} from './domainScene'
import {applyPose, capturePose} from '../assetLibrary/pose'
import type {PoseBones} from '../poseMode/poseOverride'
import {serializeCustomPose} from '../poseMode/poseValue'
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
}

export function solvePose(
  bones: PoseBones,
  owner: Item,
  pointId: string,
  target: unknown,
  fullbody = false,
  additional: [string, unknown][] = [],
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
  ensure(roots.length === 1, '骨架必须有一个根节点')
  const root = joints.get(roots[0])!
  for (const [name, joint] of joints) {
    if (joint === root) continue
    const parent = joints.get(rig.parents[name]!)
    ensure(parent && parent !== joint, '无效父骨骼')
    parent.add(joint)
  }
  ensure(applyPose(root, bones).missed.length === 0, '骨骼层级不连通')
  const origin = new Bone()
  origin.position.fromArray(owner.position)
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
  origin.rotation.set(angles?.x ?? 0, angles?.y ?? 0, angles?.z ?? 0)
  origin.scale.setScalar(size)
  origin.add(root)
  const seen = new Set<Bone>()
  const constraint = ([id, value]: [string, unknown]) => {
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
    return {
      localRoot,
      effector: bone,
      root,
      target: new Vector3().fromArray(tuple(value, 3)),
      posWeight: 1,
      rotWeight: 0,
    }
  }
  const primary = constraint([pointId, target])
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
        undefined,
        rig.scale * size,
      )
    }
    const output = capturePose(root)
    for (const joint of Object.values(output)) {
      tuple(joint.position, 3)
      tuple(joint.rotation, 4)
    }
    return serializeCustomPose(output)
  } finally {
    solver.dispose()
  }
}
