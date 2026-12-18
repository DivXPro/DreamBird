import {retargetTree} from './domainTree'
import type {Item, SceneIndex} from './domainScene'
import {fields} from './domainScene'
import {ensure, identifier} from './domainPipe'

export type SceneFields = Record<string, unknown>

export function registryKeys(raw: unknown, field: string | undefined) {
  if (raw === undefined) return new Set<string>()
  ensure(typeof raw === 'string', '无效场景注册表')
  const entries: unknown = JSON.parse(raw)
  ensure(Array.isArray(entries), '无效场景注册表')
  const keys = new Set<string>()
  for (const entry of entries) {
    const key = field && fields(entry) ? entry[field] : entry
    ensure(identifier(key) && !keys.has(key), '场景注册表名称冲突')
    keys.add(key)
  }
  return keys
}

export function modelBindings(raw: unknown) {
  const keys = new Set<string>()
  function visit(value: unknown) {
    if (typeof value === 'string') {
      if (value.startsWith('model:')) keys.add(value.slice(6))
      if (value.startsWith('bone:'))
        keys.add(
          value.slice(
            5,
            value.lastIndexOf('#') < 0 ? undefined : value.lastIndexOf('#'),
          ),
        )
      const json = value.trimStart()
      if (
        (json.startsWith('{') || json.startsWith('[')) &&
        /(?:model:|bone:)/.test(json)
      ) {
        let parsed: unknown
        try {
          parsed = JSON.parse(json)
        } catch {
          return
        }
        visit(parsed)
      }
      return
    }
    if (value && typeof value === 'object') Object.values(value).forEach(visit)
  }
  visit(raw)
  return keys
}

export function nativePropertyTrack(data: unknown, property: string): unknown {
  if (data === undefined) return
  ensure(fields(data) && fields(data.trackIdByPropPath), '无效原生轨道映射')
  const id = data.trackIdByPropPath[JSON.stringify([property])]
  if (id === undefined) return
  ensure(
    identifier(id) &&
      fields(data.trackData) &&
      Object.hasOwn(data.trackData, id),
    '原生轨道引用失效',
  )
  return data.trackData[id]
}

export function nativeTrackValues(data: unknown, property: string): unknown[] {
  const track = nativePropertyTrack(data, property)
  if (track === undefined) return []
  ensure(
    fields(track) &&
      track.type === 'BasicKeyframedTrack' &&
      fields(track.keyframes) &&
      fields(track.keyframes.byId) &&
      fields(track.keyframes.allIds),
    '原生引用轨道格式无效',
  )
  const {byId, allIds} = track.keyframes
  ensure(
    Object.keys(byId).length === Object.keys(allIds).length,
    '原生引用关键帧索引无效',
  )
  return Object.entries(byId).map(([id, frame]) => {
    ensure(
      fields(frame) &&
        allIds[id] === true &&
        frame.id === id &&
        typeof frame.value === 'string',
      '原生引用关键帧格式无效',
    )
    return frame.value
  })
}

export function setDisplayName(
  objects: Record<string, SceneFields>,
  key: string,
  name: string,
) {
  const registry = 'Workbench / Outline'
  const row = objects[registry]
  const outline = row?.data
    ? JSON.parse(String(row.data))
    : {names: {}, collections: []}
  const previous = outline.names[key] ?? ''
  ensure(typeof previous === 'string', '无效显示名')
  if (name) outline.names[key] = name
  else delete outline.names[key]
  if (
    !Object.keys(outline.names).length &&
    !outline.collections.length &&
    Object.keys(outline).length === 2 &&
    Object.keys(row ?? {}).every((k) => k === 'data')
  )
    delete objects[registry]
  else objects[registry] = {...row, data: JSON.stringify(outline)}
  return previous
}

export function removeDisplayName(
  index: SceneIndex,
  objects: Record<string, SceneFields>,
  key: string,
  uid: string,
  writes: string[],
) {
  retargetTree(index, objects, key, undefined, writes)
  if (!index.displayNames.has(key)) return
  ensure(index.writableOutline, '大纲不可编辑')
  setDisplayName(objects, key, '')
  writes.push('outline:' + uid)
}

export function outlineTargets(
  raw: unknown,
  containers: unknown[],
  displayNames: Set<string>,
) {
  const targets = new Set<string>()
  const members = (collections: unknown, native: boolean) => {
    ensure(Array.isArray(collections), '大纲集合格式无效')
    for (const collection of collections) {
      if (
        native &&
        fields(collection) &&
        ((collection.sheetId !== undefined && collection.sheetId !== 'Scene') ||
          (collection.sheetInstanceId !== undefined &&
            collection.sheetInstanceId !== 'default'))
      )
        continue
      ensure(
        fields(collection) &&
          Array.isArray(collection.members) &&
          collection.members.every(identifier),
        '大纲成员格式无效',
      )
      for (const key of collection.members) targets.add(key)
    }
  }
  if (raw !== undefined && raw !== '') {
    ensure(typeof raw === 'string', '大纲注册表格式无效')
    const outline: unknown = JSON.parse(raw)
    ensure(fields(outline) && fields(outline.names), '大纲注册表格式无效')
    for (const key of Object.keys(outline.names)) displayNames.add(key)
    members(outline.collections, false)
  }
  for (const container of containers) {
    if (!fields(container)) continue
    if (container.outlineCollections !== undefined)
      members(container.outlineCollections, true)
    if (container.outlineNamesByObjectAddress === undefined) continue
    ensure(fields(container.outlineNamesByObjectAddress), '大纲名称格式无效')
    for (const address of Object.keys(container.outlineNamesByObjectAddress)) {
      const value: unknown = JSON.parse(address)
      ensure(fields(value) && identifier(value.objectKey), '大纲对象地址无效')
      if (value.sheetId === 'Scene' && value.sheetInstanceId === 'default')
        targets.add(value.objectKey)
    }
  }
  return targets
}

export function checkStructuralReferences(
  index: SceneIndex,
  item: Item,
  deleting: boolean,
) {
  ensure(!index.drivers.malformed.size, '存在无法分析的场景引用')
  ensure(
    !index.drivers.referencedModels.has(item.key) &&
      !index.bindings.has(item.key) &&
      !index.bindings.has(item.uid),
    '对象仍被锚点、瞄准或动画接触引用',
  )
  if (deleting) ensure(!index.children.get(item)?.length, '对象仍被子级引用')
  ensure(
    !index.outline?.has(item.key) &&
      index.outline &&
      (!index.displayNames.has(item.key) ||
        (deleting && index.writableOutline)),
    '对象仍被大纲或集合引用，或大纲格式无效',
  )
}

export function assertAcyclic<T>(
  nodes: Iterable<T>,
  inputs: (node: T) => Iterable<T>,
) {
  const roots = [...nodes]
  const past = new Set<T>()
  const visiting = new Set<T>()
  for (const root of roots) {
    if (past.has(root)) continue
    const stack = [{node: root, sources: inputs(root)[Symbol.iterator]()}]
    visiting.add(root)
    while (stack.length) {
      const frame = stack[stack.length - 1]!
      const next = frame.sources.next()
      if (next.done) {
        past.add(frame.node)
        visiting.delete(frame.node)
        stack.pop()
        continue
      }
      ensure(!visiting.has(next.value), '场景依赖存在循环')
      if (past.has(next.value)) continue
      visiting.add(next.value)
      stack.push({
        node: next.value,
        sources: inputs(next.value)[Symbol.iterator](),
      })
    }
  }
}
