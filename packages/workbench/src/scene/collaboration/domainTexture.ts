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

export type SharedDomainContext = {textures?: ReadonlySet<string>}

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
  const objects = {...index.objects}
  const reads: string[] = []
  const previous = new Set<string>()
  for (const owner of index.items.values()) {
    if (owner.material !== material) continue
    ensure(owner.operations.includes('texture'), '共享材质槽不可编辑')
    reads.push('object:' + owner.uid)
    reads.push(...materialTextureReads(owner))
    const overrides = owner.props.materialOverrides ?? {}
    ensure(fields(overrides), '无效材质')
    const body = overrides.body_tbs0x9 ?? {}
    ensure(fields(body), '无效材质槽')
    const old = body[field] ?? ''
    ensure(typeof old === 'string', '无效贴图引用')
    previous.add(old)
    objects[owner.key] = {
      ...owner.props,
      materialOverrides: {
        ...overrides,
        body_tbs0x9: {...body, [field]: blobId},
      },
    }
  }
  if (blobId) reads.push('texture:' + blobId)
  const [old] = previous
  const inverse =
    previous.size === 1 && (!old || (isTextureId(old) && registered.has(old)))
      ? [
          {
            uid,
            source: `target | texture(${JSON.stringify(field)},${JSON.stringify(
              old,
            )})`,
          },
        ]
      : undefined
  return {
    state: update(index, objects),
    reads,
    writes: ['material:' + material, 'textureBinding:' + material],
    exclusive: false,
    inverse,
  }
}
