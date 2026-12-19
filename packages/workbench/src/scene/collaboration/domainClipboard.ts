import {ensure} from './domainPipe'
import {fields, update, type Item, type SceneIndex} from './domainScene'
import {evaluatePart} from './domainModeling'
import {
  isTextureId,
  materialTextureReads,
  textureFields,
  type SharedDomainContext,
} from './domainTexture'
import type {SharedChange} from './shared'

function resources({uid, mesh, material}: Item) {
  return [
    'transform:' + uid,
    'mesh:' + mesh,
    'modifiers:' + mesh,
    'material:' + material,
    'textureBinding:' + material,
  ]
}

export function checkMaterials(
  overrides: unknown,
  context?: SharedDomainContext,
  slots: readonly string[] = ['body_tbs0x9'],
) {
  if (overrides === undefined) return
  ensure(fields(overrides), '无效材质')
  for (const [slot, body] of Object.entries(overrides)) {
    ensure(slots.includes(slot) && fields(body), '无效材质槽')
    for (const [key, value] of Object.entries(body)) {
      if (textureFields.includes(key))
        ensure(
          value === '' || (isTextureId(value) && context?.textures?.has(value)),
          '贴图资源未登记',
        )
      else if (key === 'color' || key === 'emissive')
        ensure(
          typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value),
          '无效材质颜色',
        )
      else
        ensure(
          typeof value === 'number' &&
            (key === 'ior'
              ? value >= 1 && value <= 2.333
              : ['metalness', 'roughness', 'opacity', 'transmission'].includes(
                  key,
                ) &&
                value >= 0 &&
                value <= 1),
          '无效材质属性',
        )
    }
  }
}

// Copy values, not placement identity, links, or any client-supplied document.
// Reading all source resources makes a stale clipboard conflict at acquisition.
export function pasteObject(
  index: SceneIndex,
  target: Item,
  sourceUid: string,
  context?: SharedDomainContext,
): SharedChange {
  const source = index.items.get(sourceUid)
  ensure(
    source?.solid &&
      target.solid &&
      source !== target &&
      source.operations.includes('paste_object') &&
      target.operations.includes('paste_object'),
    '需要独立静态模型',
  )
  for (const item of [source, target]) {
    ensure(
      ![...index.items.values()].some(
        (other) =>
          other !== item &&
          (other.mesh === item.mesh || other.material === item.material),
      ),
      '共享资源不可粘贴',
    )
    checkMaterials(item.props.materialOverrides, context)
  }
  evaluatePart(source.solid)
  const [x, y, z] = source.position
  const values: Item['props'] = {
    position: {x, y, z},
    modelingDocument: source.props.modelingDocument,
    modelingParams: {
      width: source.solid.size.width,
      height: source.solid.size.height,
      depth: source.solid.size.depth,
    },
  }
  for (const key of ['rotation', 'scale', 'materialOverrides'])
    if (Object.hasOwn(source.props, key))
      values[key] = structuredClone(source.props[key])
  return {
    state: update(index, {...index.objects, [target.key]: values}),
    reads: [
      ...resources(source),
      ...[source, target].flatMap((item) => [
        'object:' + item.uid,
        'binding:' + item.uid,
        ...materialTextureReads(item),
      ]),
    ],
    writes: resources(target),
    exclusive: false,
  }
}
