import type {Call} from '../agent/pipe/parser'
import {ensure, identifier} from './domainPipe'
import {fields, update, type Item, type SceneIndex} from './domainScene'

export const textureFields = [
  'mapBlobId',
  'normalMapBlobId',
  'roughnessMapBlobId',
  'metalnessMapBlobId',
  'emissiveMapBlobId',
]

export type SharedDomainContext = {
  runtime?: import('./runtimeExtensions').RuntimeRegistry
  /** Selected internally by the authority. Never accepted in client requests. */
  runtimePhase?: 'preview' | 'commit' | 'history'
  /** Host-only lookup. Never deserialize a replacement or URL from an edit. */
  assetRecovery?(
    id: string,
    action: 'retry' | 'cache' | 'backup' | 'history',
    revision?: number,
  ): unknown
  /** Host-declared Scene properties and file IDs. Never supplied by an edit. */
  properties?: ReadonlyMap<
    string,
    ReadonlyMap<string, import('./domainProperty').PropertyKind>
  >
  assets?: ReadonlySet<string>
  /** Opaque uploads never qualify as images or material textures. */
  files?: ReadonlySet<string>
  textures?: ReadonlySet<string>
  /** Trusted host catalog. A request cannot supply model data or URLs. */
  models?: ReadonlySet<string>
  /** Keys returned by collectMaterialSlots on each authorized model. */
  modelSlots?: ReadonlyMap<string, readonly string[]>
  animationCatalog?: {
    /** Deterministic authority-side sampler for mixer-driven models or bones.
     * Read the provided project at the requested time, never a live viewport.
     * Return a column-major affine world matrix or undefined for native sampling.
     */
    sampleAnchorWorld?(request: {
      project: unknown
      uid: string
      target: string
      seconds: number
    }): readonly number[] | undefined
    /** Host-calibrated model origins and rest skeletons, keyed by asset ID. */
    anchorPivots?: ReadonlyMap<string, import('./domainAnchor').AnchorPivot>
    gestures?: ReadonlyMap<
      string,
      Pick<import('../assetLibrary/types').PoseEntry, 'name' | 'rig' | 'bones'>
    >
    modelRigs: ReadonlyMap<string, string>
    rigBones?: ReadonlyMap<string, ReadonlySet<string>>
    /** Authority-derived rig topology and rest transforms, keyed by rig ID. */
    rigs?: ReadonlyMap<string, import('./domainIK').SharedRig>
    clips: ReadonlyMap<string, {rig: string; durationMs: number}>
  }
}

export function configureSharedTextures(
  ids: Iterable<string>,
): SharedDomainContext {
  const textures = new Set(ids)
  for (const id of textures) ensure(isTextureId(id), '无效贴图资源标识')
  return {textures}
}

export function isTextureId(id: unknown): id is string {
  return identifier(id) && !/[:/\\]/.test(id)
}

export function materialTextureReads(item: Item): string[] {
  const result = new Set<string>()
  if (item.entry.textureId) result.add('texture:' + item.entry.textureId)
  const overrides = item.props.materialOverrides
  if (fields(overrides))
    for (const slot of Object.values(overrides)) {
      if (!fields(slot)) continue
      for (const property of textureFields)
        if (identifier(slot[property])) result.add('texture:' + slot[property])
    }
  return [...result]
}

// Registered slot keys come from collectMaterialSlots on the host's model.
export function materialSlot(item: Item, op: Call) {
  const slots = item.solid ? ['body_tbs0x9'] : item.entry.materialSlots
  const option = op.options.get('slot')
  const key = option === undefined || option === 0 ? slots?.[0] : option
  ensure(identifier(key) && slots?.includes(key), '材质槽未登记')
  return key
}

export function editTexture(
  index: SceneIndex,
  item: Item,
  op: Call,
  context: SharedDomainContext | undefined,
) {
  const [field, blobId] = op.args.map(String) as [string, string]
  const registered = context?.textures
  ensure(
    registered && (!blobId || (isTextureId(blobId) && registered.has(blobId))),
    '贴图资源未登记',
  )
  const {material, uid} = item
  const slot = materialSlot(item, op)
  const objects = {...index.objects}
  const reads: string[] = []
  const inherit = op.options.get('inherit')
  const previous = new Set<string>()
  for (const owner of index.items.values()) {
    if (owner.material !== material) continue
    ensure(owner.operations.includes('texture'), '共享材质槽不可编辑')
    ensure(materialSlot(owner, op) === slot, '共享材质槽不一致')
    const asset = owner.entry.assetId ?? owner.entry.libraryEntryId
    if (asset) reads.push('asset:' + asset)
    reads.push('object:' + owner.uid)
    reads.push(...materialTextureReads(owner))
    const overrides = Object.hasOwn(owner.props, 'materialOverrides')
      ? owner.props.materialOverrides
      : {}
    ensure(fields(overrides), '无效材质')
    const body = Object.hasOwn(overrides, slot) ? overrides[slot] : {}
    ensure(fields(body), '无效材质槽')
    const old = Object.hasOwn(body, field) ? body[field] : ''
    ensure(typeof old === 'string', '无效贴图引用')

    // An explicit empty binding and an inherited texture are distinct on
    // disk. Remember the first missing level without capturing other fields.
    const missing = !Object.hasOwn(owner.props, 'materialOverrides')
      ? 'overrides'
      : !Object.hasOwn(overrides, slot)
        ? 'slot'
        : !Object.hasOwn(body, field)
          ? 'field'
          : undefined
    previous.add(
      old && (!isTextureId(old) || !registered.has(old))
        ? ''
        : 'target | texture(' +
            JSON.stringify(field) +
            ',' +
            JSON.stringify(old) +
            (op.options.has('slot') ? ',slot=' + JSON.stringify(slot) : '') +
            (missing ? ',inherit=' + JSON.stringify(missing) : '') +
            ')',
    )

    const values = {...body, [field]: blobId}
    if (inherit) delete values[field]
    const next = {...overrides, [slot]: values}
    if (
      (inherit === 'slot' || inherit === 'overrides') &&
      !Object.keys(values).length
    )
      delete next[slot]
    const props = {...owner.props}
    if (inherit === 'overrides' && !Object.keys(next).length)
      delete props.materialOverrides
    else props.materialOverrides = next
    objects[owner.key] = props
  }
  if (blobId) reads.push('texture:' + blobId)
  // A single shared command must restore every owner's exact prior binding.
  const [source] = previous
  const inverse = previous.size === 1 && source ? [{uid, source}] : undefined
  return {
    state: update(index, objects),
    reads,
    writes: ['material:' + material, 'textureBinding:' + material],
    exclusive: false,
    inverse,
  }
}
