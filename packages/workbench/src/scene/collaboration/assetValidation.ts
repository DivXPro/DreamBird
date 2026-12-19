import {identifier} from './domainPipe'
import {verifiedAssetGlb, type StoredAsset} from './domainAssets'
import {validatePoseJson} from '../assetLibrary/classify'
import {posePreset} from './domainPosePreset'
import {geometryId} from '../modeling/geometryId'
import {hasExternalAssetBytes} from '../modeling/importBytes'
import {maxImportBytes} from '../modeling/limits'

export const assetMessages = {
  MISSING: '资产文件缺失，请从缓存、备份或历史版本恢复。',
  DIGEST_MISMATCH: '资产文件与登记的 SHA-256 摘要不一致。',
  INVALID_BYTES: '资产文件编码无效或数据不完整。',
  INVALID_GLB: 'GLB 文件结构、网格或动画数据无效。',
  UNSAFE_RESOURCE: '模型包含外部或不安全的资源引用。',
  INVALID_METADATA: '资产信息与文件内容不一致。',
  INVALID_POSE: '姿势文件中的骨骼数据无效。',
  DUPLICATE: '项目内有多个相同标识的资产。',
  INVALID_REFERENCE: '引用的资产类型不符合要求。',
  SIZE_LIMIT: '资产文件超过大小限制。',
}
export type AssetCode = keyof typeof assetMessages
export const projectId = /^(model|animation|pose)-[a-f0-9]{64}$/

// Cache only exact payloads. A duplicate ID or a mutation in place cannot
// inherit a positive result. Bound retention independently of project size.
type Check = {
  source: string
  bones?: string[]
  slots?: string[]
  code?: AssetCode
}
const cache = new Map<string, Check>()
const snapshots = new WeakMap<StoredAsset, {id: string; result: Check}>()
let retained = 0
function inspect(id: string, source: string, animation: boolean): Check {
  const hit = cache.get(id)
  if (hit?.source === source) return hit
  const result: Check = {source}
  try {
    const verified = verifiedAssetGlb(id, source, animation)
    result.bones = verified.bones
    result.slots = verified.materialSlots
  } catch (err) {
    const message = err instanceof Error ? err.message : ''
    result.code =
      message === 'Invalid asset digest'
        ? 'DIGEST_MISMATCH'
        : message === 'Unsafe model resource'
          ? 'UNSAFE_RESOURCE'
          : message === 'Invalid asset bytes' || !source.startsWith('raw:')
            ? 'INVALID_BYTES'
            : 'INVALID_GLB'
  }
  if (hit) retained -= hit.source.length
  cache.set(id, result)
  retained += source.length
  while (retained > 16 * 1024 * 1024 || cache.size > 256) {
    const [old, check] = cache.entries().next().value!
    cache.delete(old)
    retained -= check.source.length
  }
  return result
}

export function assetFailure(asset: StoredAsset): AssetCode | undefined {
  const entry = asset?.entry
  if (
    !identifier(entry?.id) ||
    !projectId.test(entry.id) ||
    !['model', 'pose', 'animation'].includes(entry.kind) ||
    !entry.id.startsWith(entry.kind + '-') ||
    !identifier(entry.name) ||
    !identifier(entry.rig) ||
    !Number.isSafeInteger(entry.createdAt) ||
    entry.createdAt < 0
  )
    return 'INVALID_METADATA'
  if (entry.kind === 'pose') {
    try {
      const data = validatePoseJson(entry)
      if (!data) return 'INVALID_POSE'
      posePreset(JSON.stringify(data.bones))
      // Legacy uploads accepted whitespace and arbitrary key order, but new
      // records carry an independent digest of their normalized content.
      if (
        'poseDigest' in asset &&
        asset.poseDigest !==
          geometryId(new TextEncoder().encode(JSON.stringify(data)))
      )
        return 'DIGEST_MISMATCH'
    } catch {
      return 'INVALID_POSE'
    }
    return
  }
  if (!('modelBytes' in asset) || !asset.modelBytes) return 'MISSING'
  if (typeof asset.modelBytes !== 'string') return 'INVALID_BYTES'
  const external = /^blob:[a-f0-9]{64}$/.test(asset.modelBytes)
  if (external) {
    if (entry.blobId !== asset.modelBytes.slice(5)) return 'INVALID_METADATA'
    if (!hasExternalAssetBytes(entry.blobId)) return
  } else if (asset.modelBytes.length > maxImportBytes + 4) return 'SIZE_LIMIT'
  if (
    (!external && entry.blobId !== 'project:' + entry.id) ||
    entry.contentHash !== entry.id.split('-')[1]
  )
    return 'INVALID_METADATA'
  const known = snapshots.get(asset)
  const result =
    known?.id === entry.id && known.result.source === asset.modelBytes
      ? known.result
      : inspect(entry.id, asset.modelBytes, entry.kind === 'animation')
  snapshots.set(asset, {id: entry.id, result})
  if (result.code) return result.code
  if (entry.kind === 'model') {
    if (
      !Number.isSafeInteger(entry.vertexCount) ||
      entry.vertexCount < 0 ||
      !Number.isSafeInteger(entry.boneCount) ||
      entry.boneCount < 0 ||
      !('bones' in asset) ||
      JSON.stringify(asset.bones) !== JSON.stringify(result.bones) ||
      (asset.materialSlots !== undefined &&
        JSON.stringify(asset.materialSlots) !== JSON.stringify(result.slots))
    )
      return 'INVALID_METADATA'
  } else if (
    !Number.isFinite(entry.duration) ||
    entry.duration <= 0 ||
    entry.duration > 86400
  )
    return 'INVALID_METADATA'
}
