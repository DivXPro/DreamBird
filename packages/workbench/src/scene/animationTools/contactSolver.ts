import type {FootPlacementTarget} from '@dreamerbird/threeik'
import {Vector3, type Bone, type Object3D, type Quaternion} from 'three'
import {collectBoneNames} from '../assetLibrary/rig'

import {parse, type Limb, type Contact} from './contactData'

type IK = typeof import('@dreamerbird/threeik')
type Chain = {upper: Bone; middle: Bone; end: Bone; root: Bone}
export function chain(
  {suggestBoneMap}: IK,
  instance: Object3D,
  limb: Limb,
): Chain | undefined {
  const {map} = suggestBoneMap(collectBoneNames(instance))
  const side = limb.startsWith('left') ? 'Left' : 'Right'
  const joint = limb.endsWith('Hand') ? 'Arm' : 'Leg'
  const bone = (name: string) => {
    const mapped = map.findModelBone(side + name)
    const match =
      mapped && (instance.getObjectByName(mapped) as Bone | undefined)
    return match && match.isBone ? match : undefined
  }
  const upper = bone('Upper' + joint)
  const middle = bone('Lower' + joint)
  const end = bone(joint === 'Arm' ? 'Hand' : 'Foot')
  if (
    !upper ||
    !middle ||
    !end ||
    !upper.getObjectById(middle.id) ||
    !middle.getObjectById(end.id)
  )
    return
  let root = upper
  while ((root.parent as Bone | null)?.isBone) root = root.parent as Bone
  return {upper, middle, end, root}
}

// FootLockModifier solves a generic three-joint chain, preserving the sampled
// end orientation. Hands use shoulder/elbow/wrist in the same slots as legs.
function createSolver({SkeletonRig, FootLockModifier}: IK, root: Bone) {
  const rig = new SkeletonRig(root)
  const modifier = new FootLockModifier()
  rig.addModifier(modifier)
  return {rig, modifier}
}
type Restore = {bone: Bone; before: Quaternion; after: Quaternion}
type State = {
  source?: string
  rows?: Contact[]
  chains: Map<Limb, Chain>
  solvers: Map<Bone, ReturnType<typeof createSolver>>
  restore: Restore[]
}
const states = new WeakMap<Object3D, State>()

/** Remove only our last overlay before the next sample. Idle poses and
 * unkeyed bones may not get written by the base animation on every tick. */
export function restoreContacts(instance: Object3D) {
  const state = states.get(instance)
  if (!state?.restore.length) return
  for (const {bone, before, after} of state.restore)
    if (bone.quaternion.equals(after)) bone.quaternion.copy(before)
  state.restore = []
  instance.updateWorldMatrix(true, true)
}

/** Sample a detached rig or a viewport model with the same contact pass. */
export function solveContacts(
  ik: IK,
  instance: Object3D,
  source: string,
  timeMs: number,
  resolveTarget: (id: string) => Object3D | undefined,
) {
  if (!source) return
  let state = states.get(instance)
  if (!state) {
    state = {chains: new Map(), solvers: new Map(), restore: []}
    states.set(instance, state)
  }
  if (state.source !== source) {
    state.source = source
    state.rows = parse(source)
  }
  const targets = new Map<Bone, FootPlacementTarget[]>()
  for (const c of state.rows ?? []) {
    if (timeMs < c.startMs || timeMs >= c.endMs) continue
    const weight =
      c.weight *
      (c.fadeMs
        ? Math.min(
            1,
            (timeMs - c.startMs) / c.fadeMs,
            (c.endMs - timeMs) / c.fadeMs,
          )
        : 1)
    if (!weight) continue
    const position = new Vector3().copy(c.point)
    if (c.targetId) {
      const group = resolveTarget(c.targetId)
      if (!group) continue
      group.localToWorld(position)
    }
    let bones = state.chains.get(c.limb)
    if (!bones) {
      bones = chain(ik, instance, c.limb)
      if (!bones) continue
      state.chains.set(c.limb, bones)
    }
    const {root, upper, middle, end} = bones
    const list = targets.get(root) ?? []
    targets.set(root, list)
    list.push({
      hip: upper.name,
      knee: middle.name,
      ankle: end.name,
      position,
      weight,
    })
    for (const bone of [upper, middle, end])
      state.restore.push({
        bone,
        before: bone.quaternion.clone(),
        after: bone.quaternion.clone(),
      })
  }
  for (const [root, list] of targets) {
    let solver = state.solvers.get(root)
    if (!solver) {
      solver = createSolver(ik, root)
      state.solvers.set(root, solver)
    }
    solver.modifier.setTargets(list)
    solver.rig.solveSample()
  }
  for (const saved of state.restore) saved.after.copy(saved.bone.quaternion)
}
