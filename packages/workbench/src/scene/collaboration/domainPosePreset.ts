import {serializeCustomPose} from '../poseMode/poseValue'
import type {PoseBones} from '../poseMode/poseOverride'
import {ensure, identifier, tuple} from './domainPipe'
import {fields, type Item} from './domainScene'
import type {SharedDomainContext} from './domainTexture'
import {pose} from './domainAnimation'

// Presets are resolved into model-local components by the originating client.
// The authority never looks up a client-local library ID or fetches a URL.
export function posePreset(raw: unknown): PoseBones {
  ensure(typeof raw === 'string', '需要骨骼数据')
  const bones: unknown = JSON.parse(raw)
  ensure(
    fields(bones) &&
      Object.keys(bones).length > 0 &&
      Object.keys(bones).length <= 512,
    '无效骨骼数目',
  )
  for (const [name, transform] of Object.entries(bones)) {
    ensure(
      identifier(name) &&
        fields(transform) &&
        Object.keys(transform).length > 0 &&
        Object.keys(transform).every(
          (key) => key === 'position' || key === 'rotation',
        ),
      '无效骨骼数据',
    )
    if (Object.hasOwn(transform, 'position')) tuple(transform.position, 3)
    if (Object.hasOwn(transform, 'rotation'))
      ensure(
        Math.abs(Math.hypot(...tuple(transform.rotation, 4)) - 1) < 1e-5,
        '需要单位四元数',
      )
  }
  return bones as PoseBones
}

export function applyPosePreset(
  previous: PoseBones,
  patch: PoseBones,
  parents?: Record<string, string | null>,
) {
  const next = {...previous}
  const restore: PoseBones = {}
  let reversible = true
  for (const [name, components] of Object.entries(patch)) {
    ensure(
      Object.hasOwn(previous, name) &&
        fields(previous[name]) &&
        (!parents || Object.hasOwn(parents, name)),
      '骨骼未登记',
    )
    next[name] = {...previous[name], ...components}
    const old = previous[name]
    restore[name] = {}
    if (components.position) {
      if (old.position) restore[name].position = old.position
      else reversible = false
    }
    if (components.rotation) {
      if (old.rotation) restore[name].rotation = old.rotation
      else reversible = false
    }
  }
  return {
    value: serializeCustomPose(next),
    restore: reversible ? JSON.stringify(restore) : undefined,
  }
}

// A placement records its rig for capability discovery only. Recheck the
// authoritative model-to-rig mapping even on replay and on history restores.
export function registeredPreset(
  owner: Item,
  patch: PoseBones | undefined,
  replace: boolean,
  context?: SharedDomainContext,
) {
  const {libraryEntryId, poseRigId} = owner.entry
  const catalog = context?.animationCatalog
  const names = poseRigId && catalog?.rigBones?.get(poseRigId)
  ensure(
    names &&
      libraryEntryId &&
      !owner.entry.assetId &&
      context?.models?.has(libraryEntryId) &&
      catalog?.modelRigs.get(libraryEntryId) === poseRigId,
    '模型骨架未登记',
  )
  const props = {...owner.props}
  const old = pose(props.pose)
  const previous = old ? JSON.stringify(old) : ''
  if (old) {
    posePreset(previous)
    ensure(props.pose === serializeCustomPose(old), '无法无损还原现有姿势')
  }
  const next: PoseBones = replace ? {} : {...old}
  for (const name of [...Object.keys(old ?? {}), ...Object.keys(patch ?? {})])
    ensure(
      names.has(name) &&
        (!owner.entry.rig || Object.hasOwn(owner.entry.rig.parents, name)),
      '骨骼未登记',
    )
  if (patch) {
    for (const [name, transform] of Object.entries(patch))
      next[name] = {...next[name], ...transform}
    ensure(Object.keys(next).length <= 512, '无效骨骼数目')
    props.pose = serializeCustomPose(next)
  } else {
    ensure(replace && old, '没有可撤销的姿势')
    delete props.pose
  }
  // A sparse first pose may introduce entire bones or just one component.
  // Restore the exact old snapshot so undo also removes these additions.
  return {props, restore: JSON.stringify(previous) + ',replace=true'}
}
