import type {PoseEntry} from '../assetLibrary/types'
import {
  glbSkeleton,
  poseSkeleton,
  type BoneIdentity,
  type Skeleton,
} from './boneIdentity'
import {
  projectModels,
  rawProjectAssets,
  usableAssets,
  verifiedAssetGlb,
  type StoredModel,
} from './domainAssets'
import {ensure, identifier} from './domainPipe'
import {fields, readScene, type SceneIndex} from './domainScene'
import type {SharedDomainContext} from './domainTexture'
import type {SharedChange} from './shared'
import {retargetClip, retargetPose} from './boneRetarget'
export type {BoneIdentity, Skeleton} from './boneIdentity'

type Pairs = Record<string, string>
export type BoneMapping = {
  schema: 1
  version: number
  sourceId: string
  sourceSkeleton: string
  targetSkeleton: string
  pairs: Pairs
  overrides: Pairs
}
export type BoneMappingPreview = {
  version: number
  source: Skeleton
  target: Skeleton
  pairs: Pairs
  overrides: Pairs
  unresolved: string[]
  ambiguous: string[]
}

function asset(project: unknown, id: string) {
  const found = usableAssets(project).find((a) => a.entry.id === id)
  ensure(found, 'Missing or invalid skeleton asset')
  return found
}

export function assetSkeleton(project: unknown, id: string): Skeleton {
  const found = asset(project, id)
  if (found.entry.kind === 'pose') return poseSkeleton(found.entry)
  ensure('modelBytes' in found, 'Missing skeleton bytes')
  const animation = found.entry.kind === 'animation'
  return glbSkeleton(
    verifiedAssetGlb(id, found.modelBytes, animation).gltf,
    animation,
  )
}

function mapping(project: unknown, targetId: string, sourceId: string) {
  const target = projectModels(project).find((m) => m.entry.id === targetId)
  const mappings = target?.boneMappings ?? []
  ensure(Array.isArray(mappings), 'Invalid bone mappings')
  const records = mappings.filter((m) => m?.sourceId === sourceId)
  ensure(records.length <= 1, 'Duplicate bone mapping')
  return records[0] as BoneMapping | undefined
}

export function matchSkeletons(
  source: Skeleton,
  target: Skeleton,
  overrides: Pairs = {},
  version = 0,
): BoneMappingPreview {
  const pairs: Pairs = {}
  const unresolved: string[] = [],
    ambiguous: string[] = []
  const taken = new Set<string>()
  const sourceIds = new Set(source.bones.map((b) => b.id))
  const targets = new Map(target.bones.map((b) => [b.id, b]))
  for (const [from, to] of Object.entries(overrides)) {
    ensure(
      sourceIds.has(from) && (to === '' || targets.has(to)) && !taken.has(to),
      'Invalid or duplicate manual joint',
    )
    if (to) {
      pairs[from] = to
      taken.add(to)
    }
  }
  // Compare all candidates before assigning. Neither iteration order nor
  // a coincident node index from an unrelated file can resolve a tie.
  const choices = new Map<BoneIdentity, {best: BoneIdentity[]; score: number}>()
  const claims = new Map<string, number>()
  for (const bone of source.bones) {
    if (Object.hasOwn(overrides, bone.id)) {
      if (bone.required && !pairs[bone.id]) unresolved.push(bone.id)
      continue
    }
    const choice = {best: [] as BoneIdentity[], score: 0}
    for (const other of target.bones) {
      if (taken.has(other.id)) continue
      const path =
        bone.id === other.id && !bone.ambiguousPath && !other.ambiguousPath
      const exact = bone.name && bone.name === other.name
      const alias = bone.semantic && bone.semantic === other.semantic
      const parent =
        bone.parent && (pairs[bone.parent] ?? bone.parent) === other.parent
      const shape = bone.topology === other.topology
      if (!path && !exact && !alias && !(parent && shape && !bone.semantic))
        continue
      const score =
        (path ? 100 : exact ? 60 : alias ? 40 : 10) +
        (parent ? 10 : 0) +
        (shape ? 5 : 0)
      if (score > choice.score) {
        choice.score = score
        choice.best = []
      }
      if (score === choice.score) choice.best.push(other)
    }
    if (choice.best.length === 1) {
      const id = choice.best[0].id
      claims.set(id, (claims.get(id) ?? 0) + 1)
    }
    choices.set(bone, choice)
  }
  for (const [bone, {best}] of choices) {
    if (best.length === 1 && claims.get(best[0].id) === 1)
      pairs[bone.id] = best[0].id
    else if (bone.required) (best.length ? ambiguous : unresolved).push(bone.id)
  }
  return {source, target, version, pairs, overrides, unresolved, ambiguous}
}

export function previewBoneMapping(
  project: unknown,
  targetId: string,
  sourceId: string,
  overrides?: Pairs,
) {
  ensure(
    targetId.startsWith('model-') && /^(animation|pose)-/.test(sourceId),
    'Expected a model and animation or pose',
  )
  const previous = mapping(project, targetId, sourceId)
  return matchSkeletons(
    assetSkeleton(project, sourceId),
    assetSkeleton(project, targetId),
    {...(overrides ?? previous?.overrides)},
    previous?.version,
  )
}
function complete(preview: BoneMappingPreview) {
  ensure(
    !preview.unresolved.length && !preview.ambiguous.length,
    'Incomplete or ambiguous bone mapping',
  )
}
function record(sourceId: string, preview: BoneMappingPreview): BoneMapping {
  complete(preview)
  return {
    schema: 1,
    version: preview.version + 1,
    sourceId,
    sourceSkeleton: preview.source.id,
    targetSkeleton: preview.target.id,
    pairs: preview.pairs,
    overrides: preview.overrides,
  }
}
function compatible(old: BoneMapping, preview: BoneMappingPreview) {
  complete(preview)
  ensure(
    old.schema === 1 &&
      Number.isSafeInteger(old.version) &&
      old.version > 0 &&
      fields(old.overrides) &&
      fields(old.pairs) &&
      old.sourceSkeleton === preview.source.id &&
      old.targetSkeleton === preview.target.id &&
      Object.keys(old.pairs).length === Object.keys(preview.pairs).length &&
      Object.entries(preview.pairs).every(([id, to]) => old.pairs[id] === to),
    'Incompatible skeleton revision',
  )
}
function resolved(project: unknown, targetId: string, sourceId: string) {
  const saved = mapping(project, targetId, sourceId)
  ensure(saved, 'No saved bone mapping')
  const preview = previewBoneMapping(project, targetId, sourceId)
  compatible(saved, preview)
  return preview
}
export function hasBoneMapping(
  project: unknown,
  targetId: string,
  sourceId: string,
) {
  try {
    if (!mapping(project, targetId, sourceId)) return false
    resolved(project, targetId, sourceId)
    return true
  } catch {
    return false
  }
}

export function mappedPose(
  project: unknown,
  targetId: string,
  sourceId: string,
): PoseEntry {
  const {entry} = asset(project, sourceId)
  ensure(entry.kind === 'pose', 'Missing pose')
  const target = asset(project, targetId)
  const bones = retargetPose(entry, resolved(project, targetId, sourceId))
  const {coordinateSystem: _, ...meta} = entry
  return {
    ...meta,
    id: 'mapped-' + targetId + '-' + sourceId,
    rig: target.entry.rig,
    bones,
  }
}

export function mappedClip(
  project: unknown,
  targetId: string,
  sourceId: string,
) {
  if (!mapping(project, targetId, sourceId)) return
  const found = asset(project, sourceId)
  ensure(
    found.entry.kind === 'animation' && 'modelBytes' in found,
    'Missing clip',
  )
  const {gltf, binary} = verifiedAssetGlb(sourceId, found.modelBytes, true)
  return retargetClip(gltf, binary, resolved(project, targetId, sourceId))
}

function mappingIsActive(
  index: SceneIndex,
  targetId: string,
  sourceId: string,
) {
  for (const item of index.items.values()) {
    if ((item.entry.libraryEntryId ?? item.entry.assetId) !== targetId) continue
    if (JSON.stringify([item.props, index.tracks[item.key]]).includes(sourceId))
      return true
  }
  return false
}
export function canRemoveBoneMapping(
  project: unknown,
  targetId: string,
  sourceId: string,
) {
  try {
    return (
      !!mapping(project, targetId, sourceId) &&
      !mappingIsActive(readScene(project), targetId, sourceId)
    )
  } catch {
    return false
  }
}

export function editBoneMapping(
  index: SceneIndex,
  uid: string,
  payload: string,
  _context?: SharedDomainContext,
): SharedChange {
  ensure(
    uid.startsWith('asset:model-') &&
      typeof payload === 'string' &&
      payload.length <= 131072,
    'Invalid mapping request',
  )
  const targetId = uid.slice(6)
  const input: unknown = JSON.parse(payload)
  ensure(
    fields(input) &&
      identifier(input.sourceId) &&
      Number.isSafeInteger(input.version) &&
      Object.keys(input).every((k) =>
        ['sourceId', 'overrides', 'version', 'remove'].includes(k),
      ) &&
      (input.remove === true
        ? input.overrides === undefined
        : input.remove === undefined && fields(input.overrides)),
    'Invalid mapping payload',
  )
  const {sourceId} = input
  const old = mapping(index.project, targetId, sourceId)
  ensure((old?.version ?? 0) === input.version, 'Stale mapping version')
  const target = projectModels(index.project).find(
    (m) => m.entry.id === targetId,
  )
  ensure(target, 'Unknown target model')
  const boneMappings = (target.boneMappings ?? []).filter((m) => m !== old)
  if (input.remove) {
    ensure(
      old && !mappingIsActive(index, targetId, sourceId),
      'Missing or active mapping',
    )
  } else {
    const preview = previewBoneMapping(
      index.project,
      targetId,
      sourceId,
      input.overrides as Pairs,
    )
    boneMappings.push(record(sourceId, preview))
    if (sourceId.startsWith('animation-')) {
      const found = asset(index.project, sourceId)
      ensure('modelBytes' in found, 'Missing clip')
      const {gltf, binary} = verifiedAssetGlb(sourceId, found.modelBytes, true)
      retargetClip(gltf, binary, preview)
    }
  }
  const libraryAssets = rawProjectAssets(index.project).map((a) =>
    a === target ? {...target, boneMappings} : a,
  )
  return {
    state: {...index.project, libraryAssets},
    reads: ['asset:' + sourceId],
    writes: [uid],
    exclusive: true,
  }
}

// Recovery may operate on missing bytes. Compare against the committed
// skeleton identities and pairs, never a damaged file's claimed rig label.
export function rebaseBoneMappings<T>(
  previous: unknown,
  next: T,
  oldId: string,
  newId: string,
): T {
  if (oldId === newId) return next
  const edits = new Map<StoredModel, BoneMapping[]>()
  for (const model of projectModels(previous)) {
    for (const old of model.boneMappings ?? []) {
      if (model.entry.id !== oldId && old.sourceId !== oldId) continue
      const targetId = model.entry.id === oldId ? newId : model.entry.id
      const sourceId = old.sourceId === oldId ? newId : old.sourceId
      const target = projectModels(next).find((m) => m.entry.id === targetId)
      ensure(target, 'Missing replacement skeleton')
      const preview = previewBoneMapping(
        next,
        targetId,
        sourceId,
        old.overrides,
      )
      compatible(old, preview)
      const changed = model.entry.id === oldId ? preview.target : preview.source
      ensure(
        !changed.bones.some((b) => b.ambiguousPath),
        'Reimport requires explicit joint confirmation',
      )
      const mappings =
        edits.get(target) ??
        (target.boneMappings ?? []).filter((m) => m.sourceId !== oldId)
      const existing = mappings.find((m) => m.sourceId === sourceId)
      if (existing) {
        compatible(old, previewBoneMapping(next, targetId, sourceId))
        compatible(existing, preview)
        continue
      }
      mappings.push({...old, version: old.version + 1, sourceId})
      edits.set(target, mappings)
    }
  }
  if (!edits.size) return next
  return {
    ...next,
    libraryAssets: rawProjectAssets(next).map((a) =>
      edits.has(a as StoredModel)
        ? {...a, boneMappings: edits.get(a as StoredModel)}
        : a,
    ),
  }
}
