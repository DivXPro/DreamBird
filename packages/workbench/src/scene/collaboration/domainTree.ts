import {ensure, validateEdit} from './domainPipe'
import {update, type SceneIndex} from './domainScene'
import type {SharedChange} from './shared'
import type {SceneFields} from './domainReferences'

const key = 'Workbench / Tree'
export function layout(objects: Record<string, SceneFields>) {
  const raw = objects[key]?.layout
  ensure(raw === undefined || typeof raw === 'string', '无效树布局')
  const parsed = JSON.parse(raw || '{}')
  ensure(
    parsed && typeof parsed === 'object' && !Array.isArray(parsed),
    '无效树布局',
  )
  const list = (value: unknown): string[] => {
    if (value === undefined) return []
    ensure(
      Array.isArray(value) &&
        value.every((v) => typeof v === 'string') &&
        new Set(value).size === value.length,
      '无效树布局列表',
    )
    return value
  }
  return {
    ...parsed,
    order: list(parsed.order),
    hidden: list(parsed.hidden),
  } as {order: string[]; hidden: string[]}
}
function save(
  index: SceneIndex,
  objects: Record<string, SceneFields>,
  value: ReturnType<typeof layout>,
) {
  ensure(
    !objects[key]?.locked && !Object.hasOwn(index.tracks, key),
    '树布局不可编辑',
  )
  objects[key] = {...objects[key], layout: JSON.stringify(value)}
}

// A structural rename or removal cannot leave a hidden key behind for a future object.
export function retargetTree(
  index: SceneIndex,
  objects: Record<string, SceneFields>,
  old: string,
  next: string | undefined,
  writes: string[],
) {
  if (!objects[key]?.layout) return
  const view = layout(objects)
  if (!view.order.includes(old) && !view.hidden.includes(old)) return
  for (const field of ['order', 'hidden'] as const) {
    ensure(!next || !view[field].includes(next), '新名称已被树布局引用')
    view[field] = view[field].flatMap((k) =>
      k !== old ? [k] : next ? [next] : [],
    )
  }
  save(index, objects, view)
  writes.push('scene:tree')
}

export function editTree(index: SceneIndex, args: unknown[]): SharedChange {
  const [field, keys] = args
  ensure(field === 'order' || field === 'hidden', '未知树属性')
  const view = layout(index.objects)
  const previous = view[field]
  const known = new Set([
    'Key Light',
    ...index.cameras,
    ...index.anchors,
    ...index.paths,
    ...Array.from(index.items.values(), (item) => item.key),
  ])
  ensure(
    Array.isArray(keys) &&
      keys.every((k) => known.has(k)) &&
      new Set(keys).size === keys.length &&
      previous.every((k) => known.has(k)),
    '树节点不存在或重复',
  )
  const before = new Set(previous)
  const after = new Set(keys)
  const changing = new Set([...after, ...before])
  const reads = ['scene:tree']
  for (const k of changing) {
    if (field === 'hidden' && after.has(k) === before.has(k)) continue
    ensure(!index.objects[k]?.locked, '树节点已锁定')
  }
  const objects = {...index.objects}
  save(index, objects, {...view, [field]: keys})
  const change: SharedChange = {
    state: update(index, objects),
    reads,
    writes: ['scene:tree'],
    exclusive: false,
  }
  const back = {
    uid: 'scene:tree',
    source:
      'target | tree_layout(' +
      JSON.stringify(field) +
      ',' +
      JSON.stringify(previous) +
      ')',
  }
  try {
    validateEdit(back)
    change.inverse = [back]
  } catch {
    // A layout saved by a legacy project can exceed the command budget.
  }
  return change
}
