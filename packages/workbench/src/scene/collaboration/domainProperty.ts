import type {Call} from '../agent/pipe/parser'
import {
  ensure,
  identifier,
  transformProperties,
  validateEdit,
} from './domainPipe'
import {fields, update, type SceneIndex} from './domainScene'
import {editSequence} from './domainSequence'
import {isTextureId, type SharedDomainContext} from './domainTexture'

type Data = Record<string, unknown>
export type PropertyKind =
  | 'number'
  | 'string'
  | 'boolean'
  | 'rgba'
  | 'image'
  | 'file'
const light = 'Key Light'
const reserved = new Set(['Placements', 'Cameras', 'Paths', 'Anchors'])
function allowed(index: SceneIndex, key: string) {
  return (
    identifier(key) &&
    identifier('property:' + key) &&
    !reserved.has(key) &&
    !/^Workbench\s*\//.test(key) &&
    !index.keys.has(key) &&
    !index.paths.has(key) &&
    !index.anchors.has(key) &&
    !index.cameras.has(key) &&
    !index.items.has('property:' + key) &&
    !index.objects[key]?.locked
  )
}

export function propertyTargets(
  index: SceneIndex,
  context?: SharedDomainContext,
  propertyKeys: readonly string[] = [],
) {
  const keys = new Set([
    ...propertyKeys,
    light,
    ...Object.keys(index.objects),
    ...Object.keys(index.tracks),
    ...(context?.properties?.keys() ?? []),
  ])
  return [...keys]
    .filter((key) => allowed(index, key))
    .map((key) => {
      const position = index.objects[key]?.position
      const defaults = key === light ? [10, 20, 10] : [0, 0, 0]
      return {
        key,
        uid: 'property:' + key,
        operations: ['property', 'forget_object'],
        position: ['x', 'y', 'z'].map((axis, i) =>
          fields(position) && Number.isFinite(position[axis])
            ? position[axis]
            : defaults[i],
        ) as [number, number, number],
      }
    })
}

export function kindOf(v: unknown): PropertyKind | undefined {
  if (typeof v === 'string') return 'string'
  if (typeof v === 'boolean') return 'boolean'
  if (Number.isFinite(v)) return 'number'
  if (!fields(v)) return
  if (
    (v.type === 'file' || v.type === 'image') &&
    Object.keys(v).every((k) => k === 'id' || k === 'type') &&
    (typeof v.id === 'string' || v.id === undefined)
  )
    return v.type
  if (
    Object.keys(v).length === 4 &&
    ['r', 'g', 'b', 'a'].every(
      (k) => typeof v[k] === 'number' && Number(v[k]) >= 0 && Number(v[k]) <= 1,
    )
  )
    return 'rgba'
}

export function codecFor(
  key: string,
  path: string,
  sample: unknown,
  context: SharedDomainContext | undefined,
  reads: string[],
) {
  const schema = context?.properties?.get(key)
  const kind =
    key === light
      ? path === 'color'
        ? 'rgba'
        : path === 'intensity' || transformProperties.includes(path)
          ? 'number'
          : undefined
      : schema
        ? schema.get(path)
        : kindOf(sample)
  ensure(kind, '未知属性')
  const encode = (value: unknown) => {
    ensure(kindOf(value) === kind, '属性类型不匹配')
    if (kind === 'number' && path.startsWith('scale.'))
      ensure(Number(value) > 0, '无效缩放')
    if (kind === 'number' && key === light && path === 'intensity')
      ensure(Number(value) >= 0, '无效灯光强度')
    if (typeof value === 'string')
      ensure(
        value.length <= 8192 && !/(?:model|bone|anchor):/.test(value),
        '无效属性文本或资源引用',
      )
    if (!fields(value)) return value
    if (kind === 'rgba') return [value.r, value.g, value.b, value.a]
    const id = value.id ?? ''
    if (id) {
      ensure(
        isTextureId(id) &&
          (context?.assets?.has(id) ||
            (kind === 'file' && context?.files?.has(id)) ||
            (kind === 'image' && context?.textures?.has(id))),
        '资源未登记',
      )
      reads.push(
        (kind === 'file' || context?.assets?.has(id) ? 'asset:' : 'texture:') +
          id,
      )
    }
    return id
  }
  const decode = (value: unknown) => {
    if (kind === 'rgba') {
      ensure(Array.isArray(value) && value.length === 4, '无效颜色')
      const [r, g, b, a] = value
      value = {r, g, b, a}
    } else if (kind === 'image' || kind === 'file')
      value = {type: kind, id: value}
    encode(value)
    return value
  }
  return {encode, decode}
}

function patch(props: Data, path: string[], value: unknown): Data {
  const [field, ...tail] = path
  const result = {...props}
  if (tail.length) {
    const previous = props[field] ?? {}
    ensure(fields(previous), '无效属性路径')
    const next = patch(previous, tail, value)
    if (Object.keys(next).length) result[field] = next
    else delete result[field]
  } else if (value === undefined) delete result[field]
  else result[field] = value
  return result
}

export function propertyCommand(op: Call) {
  return ['reset', 'set', 'make_static', 'add_track'].includes(
    String(op.args[0]),
  )
}

// Registered placements, cameras and paths must first pass their own operation,
// channel and driver checks. Only standalone objects use the generic codec.
export function editProperty(
  index: SceneIndex,
  key: string,
  uid: string,
  op: Call,
  reads: string[],
  context?: SharedDomainContext,
  check?: (value: unknown) => unknown,
) {
  const [action, name, literal] = op.args
  const prop = String(name)
  const path = prop.split('.')
  const props = index.objects[key] ?? {}
  const data = index.tracks[key]
  ensure(
    fields(props) &&
      (data === undefined ||
        (fields(data) &&
          fields(data.trackIdByPropPath) &&
          fields(data.trackData))),
    '无效属性或轨道',
  )
  const paths =
    fields(data) && fields(data.trackIdByPropPath) ? data.trackIdByPropPath : {}
  const id = paths[JSON.stringify(path)]
  let old: unknown = props
  for (const field of path) {
    ensure(
      old === undefined || (fields(old) && !kindOf(old)),
      '属性路径不是复合类型',
    )
    old = old?.[field]
  }
  let codec
  if (op.text === 'property') {
    ensure(
      uid === 'property:' + key &&
        allowed(index, key) &&
        !/^(locked|list|parent|aimTarget|pathKey|animation|pose|modeling|characterPath|materialOverrides)/.test(
          prop,
        ),
      '受保护的属性',
    )
    const track =
      fields(data) && fields(data.trackData) && identifier(id)
        ? data.trackData[id]
        : undefined
    const frame =
      fields(track) && fields(track.keyframes) && fields(track.keyframes.byId)
        ? Object.values(track.keyframes.byId)[0]
        : undefined
    codec = codecFor(
      key,
      prop,
      old ?? (fields(frame) ? frame.value : undefined),
      context,
      reads,
    )
    if (old !== undefined) codec.encode(old)
  }
  if (check) {
    codec = {encode: check, decode: check}
    if (old !== undefined) check(old)
  }
  // A last-key deletion or reset can remove the only source of a
  // standalone field's type. Don't advertise an inverse that cannot replay.
  const declared =
    op.text !== 'property' ||
    key === light ||
    !!context?.properties?.get(key)?.has(prop)
  if (!propertyCommand(op) || action === 'add_track')
    return editSequence(
      index,
      key,
      op,
      uid,
      declared || old !== undefined || action !== 'delete_key',
      codec,
    )
  ensure(action !== 'set' || id === undefined, '属性已有关键帧')
  ensure(action !== 'make_static' || id !== undefined, '属性没有轨道')
  const next =
    action === 'reset' ? undefined : codec ? codec.decode(literal) : literal
  const state = update(index, {
    ...index.objects,
    [key]: patch(props, path, next),
  })
  if (id !== undefined) {
    const sequence = editSequence(index, key, op, uid, false, codec).state
      .sheetsById.Scene.sequence
    state.sheetsById.Scene.sequence = {...sequence, type: 'PositionalSequence'}
    return {state}
  }
  const args =
    old === undefined
      ? ['reset', prop]
      : ['set', prop, codec ? codec.encode(old) : old]
  const inverse = {
    uid,
    source:
      'target | ' +
      op.text +
      '(' +
      args.map((v) => JSON.stringify(v)).join(',') +
      ')',
  }
  try {
    validateEdit(inverse)
    if (declared || (action !== 'reset' && old !== undefined))
      return {state, inverse: [inverse]}
  } catch {
    /* An out-of-range legacy value cannot be replayed. */
  }
  return {state}
}
