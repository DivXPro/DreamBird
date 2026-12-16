import {getWorkbenchSync, type ISheetObject} from '@dreamerbird/core'
import {
  FootLockModifier,
  SkeletonRig,
  suggestBoneMap,
  type FootPlacementTarget,
} from '@dreamerbird/threeik'
import {Vector3, type Bone, type Object3D, type Quaternion} from 'three'
import {AgentApiError} from '../agent/errors'
import {collectBoneNames} from '../assetLibrary/rig'

export const limbs = ['leftHand', 'rightHand', 'leftFoot', 'rightFoot'] as const
type Limb = (typeof limbs)[number]
type Point = {x: number; y: number; z: number}
type Contact = {
  contactId: string
  limb: Limb
  startMs: number
  endMs: number
  targetId?: string
  point: Point
  weight: number
  fadeMs: number
}
type Model = {object: ISheetObject<any>; instance: Object3D; group: Object3D}
const models = new Map<string, Model>()
export function registerContactModel(id: string, model: Model) {
  models.set(id, model)
  return () => {
    if (models.get(id) === model) models.delete(id)
  }
}

function isPoint(value: unknown): value is Point {
  const p = value as Point | undefined
  return !!p && [p.x, p.y, p.z].every(Number.isFinite)
}

function valid(c: Contact) {
  return (
    c &&
    typeof c.contactId === 'string' &&
    c.contactId.length > 0 &&
    limbs.includes(c.limb) &&
    isPoint(c.point) &&
    (c.targetId === undefined ||
      (typeof c.targetId === 'string' &&
        c.targetId.startsWith('model:') &&
        c.targetId.length > 6)) &&
    [c.startMs, c.endMs, c.weight, c.fadeMs].every(Number.isFinite) &&
    c.startMs >= 0 &&
    c.endMs > c.startMs &&
    c.weight >= 0 &&
    c.weight <= 1 &&
    c.fadeMs >= 0 &&
    c.fadeMs * 2 <= c.endMs - c.startMs
  )
}

function parse(json: string): Contact[] | undefined {
  if (!json) return []
  try {
    const rows = JSON.parse(json)
    if (Array.isArray(rows) && rows.every(valid)) return rows
  } catch {
    /* An unreadable track must not break playback or be overwritten. */
  }
}

type Chain = {upper: Bone; middle: Bone; end: Bone; root: Bone}
function chain(instance: Object3D, limb: Limb): Chain | undefined {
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

function targetGroup(model: Model, targetId: string) {
  const target = models.get(targetId.slice(6))
  if (target && target !== model && target.object.sheet === model.object.sheet)
    return target.group
}

let nextId = 0
export function contact(
  id: string,
  options: Record<string, unknown>,
  validateOnly: boolean,
) {
  const model = models.get(id)
  if (!model)
    throw new AgentApiError('OBJECT_NOT_FOUND', 'Model is not mounted')
  const {object} = model
  const rows = parse(object.value.animationContacts)
  if (!rows) throw new AgentApiError('INVALID_STATE', 'Invalid contact data')
  const {action = 'add', contactId} = options
  if (action === 'list') return {contacts: rows}
  if (action === 'remove') {
    const index = rows.findIndex((c) => c.contactId === contactId)
    if (index < 0)
      throw new AgentApiError('INVALID_ARGUMENT', 'Unknown contact')
    rows.splice(index, 1)
  } else if (action === 'add') {
    const {
      limb,
      targetId,
      point,
      startMs = object.sheet.sequence.position * 1000,
      weight = 1,
      fadeMs = 0,
    } = options
    if (!limbs.includes(limb as Limb))
      throw new AgentApiError('INVALID_ARGUMENT', 'Unknown contact limb')
    const bones = chain(model.instance, limb as Limb)
    if (!bones)
      throw new AgentApiError('INVALID_STATE', 'Unsupported bone chain')
    if (
      targetId !== undefined &&
      (typeof targetId !== 'string' || !targetId.startsWith('model:'))
    )
      throw new AgentApiError('INVALID_ARGUMENT', 'Use a model: target')
    const target =
      typeof targetId === 'string' ? targetGroup(model, targetId) : undefined
    if (targetId && !target)
      throw new AgentApiError(
        'INVALID_ARGUMENT',
        'Choose another mounted target',
      )
    let value = point
    if (value === undefined) {
      const position = bones.end.getWorldPosition(new Vector3())
      if (target) {
        target.updateWorldMatrix(true, false)
        if (target.matrixWorld.determinant() === 0)
          throw new AgentApiError(
            'INVALID_STATE',
            'Target transform is singular',
          )
        target.worldToLocal(position)
      }
      value = position
    }
    if (!isPoint(value))
      throw new AgentApiError('INVALID_ARGUMENT', 'Expected finite x, y, z')
    const candidate = {
      contactId:
        contactId === undefined
          ? globalThis.crypto?.randomUUID?.() ??
            'contact-' + Date.now() + '-' + ++nextId
          : contactId,
      limb,
      startMs,
      endMs:
        options.endMs === undefined ? Number(startMs) + 1000 : options.endMs,
      ...(targetId ? {targetId} : {}),
      point: {x: value.x, y: value.y, z: value.z},
      weight,
      fadeMs,
    } as Contact
    if (!valid(candidate))
      throw new AgentApiError(
        'INVALID_ARGUMENT',
        'Invalid contact range, fade or weight',
      )
    if (
      rows.some(
        (c) =>
          c.contactId === candidate.contactId ||
          (c.limb === candidate.limb &&
            c.startMs < candidate.endMs &&
            c.endMs > candidate.startMs),
      )
    )
      throw new AgentApiError(
        'INVALID_ARGUMENT',
        'Duplicate or overlapping contact',
      )
    rows.push(candidate)
    rows.sort((a, b) => a.startMs - b.startMs)
  } else throw new AgentApiError('INVALID_ARGUMENT', 'Unknown contact action')

  if (!validateOnly) {
    const studio = getWorkbenchSync()
    if (!studio)
      throw new AgentApiError('API_NOT_READY', 'Workbench is unavailable')
    studio.transaction(({set}) =>
      set(
        object.props.animationContacts,
        rows.length ? JSON.stringify(rows) : '',
      ),
    )
  }
  return {contacts: rows}
}

// FootLockModifier solves a generic three-joint chain, preserving the sampled
// end orientation. Hands use shoulder/elbow/wrist in the same slots as legs.
function createSolver(root: Bone) {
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

/** Evaluate after all placements have sampled this frame, including export. */
export function solveAt(id: string, timeMs: number) {
  const model = models.get(id)
  if (!model) return
  const {instance, object} = model
  const source = object.value.animationContacts as string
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
      const group = targetGroup(model, c.targetId)
      if (!group) continue
      group.localToWorld(position)
    }
    let bones = state.chains.get(c.limb)
    if (!bones) {
      bones = chain(instance, c.limb)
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
      solver = createSolver(root)
      state.solvers.set(root, solver)
    }
    solver.modifier.setTargets(list)
    solver.rig.solveSample()
  }
  for (const saved of state.restore) saved.after.copy(saved.bone.quaternion)
}
