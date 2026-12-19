import {assetFailure} from './assetValidation'
import {readAnchorClip} from './readAnchorClip'
import {modelBoneNames} from './boneIdentity'
import {createProjectAnchorSampler} from './projectAnchorSampler'
import {calibrateAnchor, anchorSurface} from './anchorCalibration'
import type {AnchorPivot} from './domainAnchor'
import {glbSlots} from '../materials/glbSlots'
import type {SharedDomainContext} from './domainTexture'
import {posePreset} from './domainPosePreset'
import {validatePoseJson} from '../assetLibrary/classify'
import {ensure, identifier} from './domainPipe'
import type {ModelEntry, PoseEntry, AnimationEntry} from '../assetLibrary/types'
import {geometryId} from '../modeling/geometryId'
import {
  externalAssetBytes,
  hasExternalAssetBytes,
  inlineBytes,
  readAssetBytes,
  registerExternalAssetBytes,
} from '../modeling/importBytes'
import {maxModelAssetBytes} from '../modeling/limits'
import type {SharedChange, SharedEdit} from './shared'
import type {SceneIndex} from './domainScene'
import {cachedRigFromGltf, sharedRigFromGltf} from './rigCatalog'
import type {SharedRig} from './domainIK'

export type StoredModel = {
  boneMappings?: import('./boneMapping').BoneMapping[]
  entry: ModelEntry
  modelBytes: string
  bones: string[]
  materialSlots: string[]
}
export type StoredAsset =
  | StoredModel
  | {entry: AnimationEntry; modelBytes: string}
  | {entry: PoseEntry; poseDigest?: string}
export function rawProjectAssets(state: unknown): StoredAsset[] {
  const value = (state as {libraryAssets?: StoredAsset[]})?.libraryAssets
  return Array.isArray(value) ? value : []
}
export function projectAssets(state: unknown): StoredAsset[] {
  return rawProjectAssets(state).filter(
    (asset) =>
      identifier(asset?.entry?.id) &&
      ['model', 'animation', 'pose'].includes(asset.entry.kind),
  )
}
export function usableAssets(state: unknown) {
  const counts = new Map<string, number>()
  const assets = projectAssets(state)
  for (const {entry} of assets)
    counts.set(entry.id, (counts.get(entry.id) ?? 0) + 1)
  return assets.filter(
    (asset) => counts.get(asset.entry.id) === 1 && !assetFailure(asset),
  )
}
export function catalogContext(state: unknown, context?: SharedDomainContext) {
  const assets = projectAssets(state)
  if (!assets.length || !context?.models?.size) return context
  const catalog = context.animationCatalog
  const models = new Set(context.models)
  let pivots: Map<string, AnchorPivot> | undefined
  const modelRigs = new Map(catalog?.modelRigs)
  const rigBones = new Map(catalog?.rigBones)
  const rigs = new Map(catalog?.rigs)
  const clips = new Map(catalog?.clips)
  const gestures = new Map(catalog?.gestures)
  for (const asset of usableAssets(state)) {
    const {entry} = asset
    if (entry.kind === 'model' && 'modelBytes' in asset) {
      models.add(entry.id)
      modelRigs.set(entry.id, entry.rig)
      if (!rigBones.has(entry.rig) && 'bones' in asset && asset.bones?.length)
        rigBones.set(entry.rig, new Set(asset.bones))
      const key =
        entry.id +
        (asset.modelBytes.startsWith('blob:') ? '@' + asset.modelBytes : '')
      let rig: SharedRig | null = rigs.get(entry.id) ?? null
      if (!rig && derivedProjectRigs.has(key))
        rig = derivedProjectRigs.get(key)!
      if (!rig && !derivedProjectRigs.has(key)) {
        try {
          if (
            entry.boneCount === 0 ||
            ('bones' in asset && asset.bones.length === 0)
          )
            rig = null
          else {
            const {gltf} = verifiedAssetGlb(entry.id, asset.modelBytes, false)
            rig = cachedRigFromGltf(key, gltf)
          }
        } catch {
          // A damaged asset still lists its declared rig ID; IK stays unavailable.
          rig = null
        }
        if (derivedProjectRigs.size >= maxDerivedProjectRigs)
          derivedProjectRigs.delete(derivedProjectRigs.keys().next().value!)
        derivedProjectRigs.set(key, rig)
      }
      if (rig) {
        rigs.set(entry.id, rig)
        if (!rigs.has(entry.rig)) rigs.set(entry.rig, rig)
        if (!rigBones.has(entry.rig))
          rigBones.set(entry.rig, new Set(Object.keys(rig.parents)))
      }
    }
    if (entry.kind === 'pose') gestures.set(entry.id, entry)
    if (entry.kind === 'animation')
      clips.set(entry.id, {durationMs: entry.duration * 1000, rig: entry.rig})
  }
  return {
    ...context,
    models,
    animationCatalog: {
      ...catalog,
      sampleAnchorWorld:
        catalog?.sampleAnchorWorld ?? createProjectAnchorSampler(context),
      // Avoid decoding all imported meshes for unrelated scene edits.
      get anchorPivots() {
        if (!pivots) {
          pivots = new Map(catalog?.anchorPivots)
          for (const model of projectModels(state)) {
            const pivot = projectAnchorPivot(model)
            if (pivot) pivots.set(model.entry.id, pivot)
            else pivots.delete(model.entry.id)
          }
        }
        return pivots
      },
      modelRigs,
      rigBones,
      rigs,
      clips,
      gestures,
    },
  }
}
export function projectModels(state: unknown): StoredModel[] {
  return projectAssets(state).filter(
    (m): m is StoredModel => m.entry.kind === 'model',
  )
}

const maxDerivedProjectRigs = 128
const derivedProjectRigs = new Map<string, SharedRig | null>()

export function sharedRigFromGlb(bytes: Uint8Array): SharedRig {
  const {gltf} = validateGlb(bytes, false)
  return sharedRigFromGltf(gltf)
}

// An explicit upgrade also repairs unplaced assets, so future placements
// and replacements use the same verified slots as a fresh upload.
export function upgradeProjectModelSlots(state: unknown) {
  const assets = rawProjectAssets(state)
  let changed = false
  const next = assets.map((asset) => {
    if (
      asset?.entry?.kind !== 'model' ||
      !('modelBytes' in asset) ||
      ('materialSlots' in asset && asset.materialSlots !== undefined)
    )
      return asset
    const bytes = readAssetBytes(asset.modelBytes)
    ensure(
      asset.entry.id === 'model-' + geometryId(bytes),
      'Invalid model digest',
    )
    const {materialSlots} = validateGlb(bytes, false)
    changed = true
    return {...asset, materialSlots}
  })
  return changed ? {...(state as object), libraryAssets: next} : state
}

export function verifyAssetUpload({uid, upload, blobId}: SharedEdit) {
  const bytes =
    upload ??
    (blobId && hasExternalAssetBytes(blobId)
      ? externalAssetBytes(blobId)
      : undefined)
  ensure(
    bytes &&
      bytes.length > 28 &&
      bytes.length <= maxModelAssetBytes &&
      /^(model|animation|pose)-/.test(uid) &&
      uid.split('-')[1] === geometryId(bytes) &&
      (blobId === undefined || blobId === geometryId(bytes)),
    'Invalid model upload',
  )
  return bytes
}

// Only accept standalone GLB files. Never let another user's upload trigger
// URL resolution on a collaborator's device.
export function validateGlb(bytes: Uint8Array, animation: boolean) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length)
  const read = (i: number) => view.getUint32(i, true)
  const end = 20 + read(12)
  ensure(
    read(0) === 0x46546c67 &&
      read(4) === 2 &&
      read(8) === bytes.length &&
      read(16) === 0x4e4f534a &&
      end + 8 < bytes.length &&
      read(end + 4) === 0x004e4942 &&
      end + 8 + read(end) === bytes.length,
    'Invalid GLB container',
  )
  const gltf = JSON.parse(
    new TextDecoder('utf-8', {fatal: true}).decode(bytes.subarray(20, end)),
    (key, value) => {
      ensure(
        !['uri', '__proto__', 'constructor', 'prototype'].includes(key),
        'Unsafe model resource',
      )
      return value
    },
  )
  ensure(
    gltf.asset?.version === '2.0' &&
      gltf.buffers?.length === 1 &&
      Number.isSafeInteger(gltf.buffers[0].byteLength) &&
      gltf.buffers[0].byteLength > 0 &&
      gltf.buffers[0].byteLength <= read(end) &&
      (animation
        ? gltf.animations?.length === 1
        : Array.isArray(gltf.meshes) && gltf.meshes.length) &&
      Array.isArray(gltf.nodes) &&
      gltf.nodes.length <= 16384,
    'Expected embedded GLB mesh',
  )
  let total = 0
  for (const accessor of gltf.accessors ?? [])
    ensure(
      Number.isSafeInteger(accessor.count) &&
        accessor.count > 0 &&
        accessor.count <= 4000000 &&
        (total += accessor.count) <= 8000000 &&
        !accessor.sparse,
      'Invalid mesh accessor',
    )
  for (const buffer of gltf.bufferViews ?? []) {
    const offset = buffer.byteOffset ?? 0
    ensure(
      buffer.buffer === 0 &&
        Number.isSafeInteger(offset) &&
        offset >= 0 &&
        Number.isSafeInteger(buffer.byteLength) &&
        buffer.byteLength > 0 &&
        offset + buffer.byteLength <= gltf.buffers[0].byteLength,
      'Invalid GLB buffer',
    )
  }
  // Check the byte spans actually read by GLTFLoader. A valid container
  // digest alone cannot exclude a bad stride or a nonfinite position.
  const widths = new Map([
    [5120, 1],
    [5121, 1],
    [5122, 2],
    [5123, 2],
    [5125, 4],
    [5126, 4],
  ])
  const sizes = new Map([
    ['SCALAR', 1],
    ['VEC2', 2],
    ['VEC3', 3],
    ['VEC4', 4],
    ['MAT2', 4],
    ['MAT3', 9],
    ['MAT4', 16],
  ])
  let budget = 16_000_000
  for (const accessor of gltf.accessors ?? []) {
    const size = sizes.get(accessor.type)
    const width = widths.get(accessor.componentType)
    ensure(
      size && width && (budget -= size * accessor.count) >= 0,
      'Invalid GLB accessor',
    )
    if (accessor.bufferView === undefined) continue // compressed geometry
    const buffer = gltf.bufferViews[accessor.bufferView]
    const offset = accessor.byteOffset ?? 0
    const stride = buffer.byteStride ?? size * width
    ensure(
      Number.isSafeInteger(offset) &&
        offset >= 0 &&
        Number.isSafeInteger(stride) &&
        stride >= size * width &&
        offset + (accessor.count - 1) * stride + size * width <=
          buffer.byteLength,
      'Invalid GLB accessor bounds',
    )
    if (accessor.componentType === 5126 && !buffer.extensions) {
      let start = end + 8 + (buffer.byteOffset ?? 0) + offset
      for (let i = 0; i < accessor.count; i++, start += stride)
        for (let k = 0; k < size; k++)
          ensure(
            Number.isFinite(view.getFloat32(start + k * 4, true)),
            'Invalid GLB float',
          )
    }
  }
  const seen = new Set<number>()
  function visit(i: number, depth: number) {
    ensure(
      depth < 256 && Number.isInteger(i) && gltf.nodes[i] && !seen.has(i),
      'Invalid GLB hierarchy',
    )
    seen.add(i)
    for (const child of gltf.nodes[i].children ?? []) visit(child, depth + 1)
  }
  for (const root of gltf.scenes[gltf.scene ?? 0].nodes) visit(root, 0)
  const binary = bytes.subarray(end + 8, end + 8 + gltf.buffers[0].byteLength)
  if (!animation) {
    ensure(
      [...seen].some((i) => gltf.nodes[i].mesh !== undefined),
      'Missing GLB mesh',
    )
    for (const mesh of gltf.meshes)
      for (const primitive of mesh.primitives) {
        const position = gltf.accessors?.[primitive.attributes.POSITION]
        const compression = primitive.extensions?.KHR_draco_mesh_compression
        ensure(
          position?.type === 'VEC3' &&
            (position.bufferView !== undefined ||
              (compression && gltf.bufferViews?.[compression.bufferView])),
          'Invalid mesh positions',
        )
      }
  } else
    readAnchorClip(
      gltf,
      binary,
      new Map(gltf.nodes.map((_: unknown, i: number) => [i, 'joint_' + i])),
    )
  const bones = new Set<string>(modelBoneNames(gltf))
  if (animation)
    for (const channel of gltf.animations[0].channels) {
      ensure(
        ['rotation', 'translation', 'scale'].includes(channel.target.path) &&
          seen.has(channel.target.node),
        'Invalid animation channel',
      )
    }
  return {
    gltf,
    binary,
    bones: [...bones],
    materialSlots: animation ? [] : glbSlots(gltf),
  }
}

export function verifiedAssetGlb(
  id: string,
  modelBytes: string,
  animation: boolean,
) {
  const bytes = readAssetBytes(modelBytes)
  ensure(
    bytes.length <= maxModelAssetBytes &&
      id === (animation ? 'animation-' : 'model-') + geometryId(bytes),
    'Invalid asset digest',
  )
  return validateGlb(bytes, animation)
}

// Derived data stays out of the project and is recomputed on restore. Never
// authorize a serialized pivot, or reuse one after the stored bytes change.
const calibrationCache = new WeakMap<
  StoredModel,
  {id: string; source: string; pivot: AnchorPivot}
>()
function projectAnchorPivot(asset: StoredModel) {
  const {
    entry: {id},
    modelBytes: source,
  } = asset
  const known = calibrationCache.get(asset)
  if (known && known.id === id && known.source === source) return known.pivot
  try {
    const {gltf, binary} = verifiedAssetGlb(id, source, false)
    const pivot = calibrateAnchor(gltf, binary, true)
    pivot.surface = () => {
      const verified = verifiedAssetGlb(id, source, false)
      return anchorSurface(verified.gltf, verified.binary)
    }
    calibrationCache.set(asset, {id, source, pivot})
    return pivot
  } catch {
    // An unsupported or damaged asset cannot supply an anchor transform.
    // Other edits, including removing the asset, must remain available.
    return undefined
  }
}

export function editLibraryAsset(
  index: SceneIndex,
  edit: SharedEdit,
  operation: string,
  args: unknown[],
): SharedChange {
  const {uid, blobId} = edit
  const models = rawProjectAssets(index.project).slice()
  const at = models.findIndex((m) => m?.entry?.id === uid)
  const key = 'asset:' + uid
  if (operation === 'import_asset') {
    ensure(at < 0, 'Duplicate model')
    const bytes = verifyAssetUpload(edit)
    const [name, rig, boneCount, vertexCount, createdAt] = args as [
      string,
      string,
      number,
      number,
      number,
    ]
    const metadata = {id: uid, name, rig, createdAt}
    if (uid.startsWith('pose-')) {
      const data = JSON.parse(
        new TextDecoder('utf-8', {fatal: true}).decode(bytes),
        (key, value) => {
          ensure(!key || identifier(key), 'Invalid pose key')
          return value
        },
      )
      const pose = validatePoseJson(data)
      ensure(pose && pose.rig === rig, 'Invalid pose')
      posePreset(JSON.stringify(pose.bones))
      models.push({
        entry: {...metadata, ...pose, kind: 'pose'},
        poseDigest: geometryId(new TextEncoder().encode(JSON.stringify(pose))),
      })
    } else {
      const animation = uid.startsWith('animation-')
      const {bones, materialSlots} = validateGlb(bytes, animation)
      const entry = {
        ...metadata,
        blobId: 'project:' + uid,
        contentHash: uid.split('-')[1],
      }
      const externalBlob = blobId === geometryId(bytes) ? blobId : undefined
      const modelBytes = externalBlob
        ? 'blob:' + externalBlob
        : inlineBytes(bytes)
      if (externalBlob) {
        if (!hasExternalAssetBytes(externalBlob))
          registerExternalAssetBytes(externalBlob, bytes)
        entry.blobId = externalBlob
      }
      if (animation) {
        ensure(boneCount > 0 && boneCount <= 86400000000, 'Invalid clip length')
        models.push({
          entry: {...entry, kind: 'animation', duration: boneCount / 1000000},
          modelBytes,
        })
      } else
        models.push({
          entry: {...entry, kind: 'model', boneCount, vertexCount},
          modelBytes,
          bones,
          materialSlots,
        })
    }
  } else {
    ensure(at >= 0 && !edit.upload, 'Unknown project model')
    if (operation === 'rename_asset') {
      const model = models[at]
      models[at] = {
        ...model,
        entry: {...model.entry, name: String(args[0])},
      } as StoredAsset
    } else {
      ensure(
        !index.entries.some(
          (e) => e.libraryEntryId === uid || e.assetId === uid,
        ),
        'Model in use',
      )
      if (models[at].entry.kind !== 'model')
        ensure(!JSON.stringify(index.scene).includes(uid), 'Asset in use')
      ensure(
        !models.some(
          (m) =>
            m &&
            'boneMappings' in m &&
            JSON.stringify(m.boneMappings ?? []).includes(uid),
        ),
        'Asset used by a bone mapping',
      )
      models.splice(at, 1)
    }
  }
  return {
    state: {...index.project, libraryAssets: models},
    reads: [],
    writes: [key],
    exclusive: true,
    ...(operation === 'import_asset'
      ? {created: [key]}
      : operation === 'delete_asset'
        ? {removed: [key]}
        : {}),
  }
}
