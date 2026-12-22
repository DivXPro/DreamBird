import {assetSkeleton} from './boneMapping'
import {projectModels, usableAssets, type StoredModel} from './domainAssets'
import {animation} from './domainAnimation'
import {ensure, identifier} from './domainPipe'
import {fields, type Item, type SceneIndex} from './domainScene'
import type {SharedDomainContext} from './domainTexture'

export class ModelEditError extends Error {
  constructor(
    readonly reason:
      | 'modelUnavailable'
      | 'modelDamaged'
      | 'objectNameConflict'
      | 'resourceConflict',
    message: string,
  ) {
    super(message)
  }
}

export function replacement(
  index: SceneIndex,
  id: string,
  context?: SharedDomainContext,
) {
  const imported = projectModels(index.project).find((m) => m.entry.id === id)
  if (!context?.models?.size || (!imported && !context.models.has(id)))
    throw new ModelEditError(
      'modelUnavailable',
      'Model is not registered in this scene.',
    )
  if (imported && !usableAssets(index.project).includes(imported))
    throw new ModelEditError(
      'modelDamaged',
      'Project model failed asset validation.',
    )
  return {
    id,
    imported,
    rig: imported?.entry.rig ?? context.animationCatalog?.modelRigs.get(id),
    slots: imported?.materialSlots ?? context.modelSlots?.get(id),
  }
}

export function compatibleReplacement(
  index: SceneIndex,
  item: Item,
  model: ReturnType<typeof replacement>,
  context?: SharedDomainContext,
) {
  const {entry, key, props} = item
  const {id, rig, slots, imported} = model
  const oldId = entry.libraryEntryId ?? entry.assetId
  const old = projectModels(index.project).find((m) => m.entry.id === oldId)
  const catalog = context?.animationCatalog
  const sourceRig =
    entry.poseRigId ??
    old?.entry.rig ??
    (oldId && catalog?.modelRigs.get(oldId)) ??
    entry.skeletonId
  const tracks = index.tracks[key]
  const channels =
    fields(tracks) && fields(tracks.trackIdByPropPath)
      ? Object.keys(tracks.trackIdByPropPath).map((p) => JSON.parse(p))
      : []
  const doc = animation(props.animationTracks)
  const skeletal =
    entry.skeletonId ||
    entry.rig ||
    props.animation ||
    props.pose ||
    props.defaultPose ||
    props.poseAdjustments ||
    props.animationContacts ||
    props.gestureL ||
    props.gestureR ||
    props.poseOverride ||
    doc?.tracks.some((t) => t.kind !== 'object') ||
    channels.some(([name]) =>
      ['pose', 'defaultPose', 'gestureL', 'gestureR', 'animation'].includes(
        name,
      ),
    ) ||
    index.bindings.has(key) ||
    index.bindings.has(item.uid)
  if (skeletal) {
    const names = (m: StoredModel | undefined, r: string | undefined) =>
      m?.bones ? new Set(m.bones) : r ? catalog?.rigBones?.get(r) : undefined
    if (
      old &&
      imported &&
      old !== imported &&
      old.bones?.length &&
      usableAssets(index.project).includes(old)
    ) {
      const before = assetSkeleton(index.project, old.entry.id)
      const after = assetSkeleton(index.project, id)
      ensure(
        before.id === after.id && !before.bones.some((b) => b.ambiguousPath),
        '替换模型的骨骼层级不兼容或存在重名关节',
      )
    }
    const required = names(old, sourceRig)
    const actual = names(imported, rig)
    ensure(
      identifier(sourceRig) &&
        sourceRig === rig &&
        rig !== 'static' &&
        (!required?.size || [...required].every((b) => actual?.has(b))),
      '替换模型的骨架与已有动画或骨骼绑定不兼容',
    )
  }
  const overrides = props.materialOverrides
  ensure(!overrides || fields(overrides), '无效材质绑定')
  const requiredSlots = new Set(Object.keys(overrides ?? {}))
  if (entry.materialId)
    entry.materialSlots?.forEach((s) => requiredSlots.add(s))
  for (const [name, slot] of channels)
    if (name === 'materialOverrides') requiredSlots.add(slot)
  ensure(
    [...requiredSlots].every((s) => slots?.includes(s)),
    '替换模型缺少已绑定的材质槽',
  )
  delete entry.assetId
  delete entry.primitive
  if (!skeletal) delete entry.poseRigId
  if (slots?.length) entry.materialSlots = [...slots]
  else delete entry.materialSlots
  entry.libraryEntryId = id
  if (rig && (imported?.bones.length || catalog?.rigBones?.get(rig)?.size))
    entry.poseRigId = rig
  const rigDefinition = rig
    ? catalog?.rigs?.get(id) ?? catalog?.rigs?.get(rig)
    : undefined
  if (rigDefinition) entry.rig = rigDefinition
  else if (entry.rig) delete entry.rig
}
