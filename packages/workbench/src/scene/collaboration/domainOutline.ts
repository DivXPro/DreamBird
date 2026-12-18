import type {Call} from '../agent/pipe/parser'
import {ensure, identifier, validateEdit} from './domainPipe'
import {update, type SceneIndex} from './domainScene'
import type {SharedChange, SharedEdit} from './shared'

const registry = 'Workbench / Outline'
type Collection = {
  id: string
  name: string
  members: string[]
  locked?: boolean
}

function collectionMembers(index: SceneIndex) {
  const byKey = new Map<string, string>()
  for (const item of index.items.values()) byKey.set(item.key, item.uid)
  for (const [kind, keys] of [
    ['camera', index.cameras],
    ['path', index.paths],
    ['anchor', index.anchors],
  ] as const) {
    for (const key of keys) {
      const uid = kind + ':' + key
      ensure(identifier(uid) && !index.items.has(uid), '场景成员标识冲突')
      byKey.set(key, uid)
    }
  }
  return byKey
}

export function readCollections(index: SceneIndex) {
  ensure(index.outline, '大纲注册表格式无效')
  const row = index.objects[registry]
  const outline = row?.data
    ? JSON.parse(String(row.data))
    : {names: {}, collections: []}
  const collections: Collection[] = outline.collections
  const byKey = collectionMembers(index)
  const byUid = new Map([...byKey].map(([key, uid]) => [uid, key]))
  const owners = new Map<string, Collection>()
  const byId = new Map<string, Collection>()
  for (const collection of collections) {
    ensure(
      identifier(collection.id) &&
        identifier('collection:' + collection.id) &&
        !byId.has(collection.id) &&
        typeof collection.name === 'string' &&
        collection.name.trim() === collection.name &&
        collection.name.length > 0 &&
        collection.name.length <= 120 &&
        !/[\x00-\x1f\x7f]/.test(collection.name),
      '无效集合',
    )
    byId.set(collection.id, collection)
    for (const key of collection.members) {
      ensure(byKey.has(key) && !owners.has(key), '成员不存在或重复')
      owners.set(key, collection)
    }
  }
  return {row, outline, collections, byKey, byUid, owners, byId}
}

// The portable registry is projected into Studio by bindSceneOutline. Never
// edit the Studio store or trust a client-supplied object key.
export function editCollection(
  index: SceneIndex,
  uid: string,
  op: Call,
): SharedChange {
  ensure(index.writableOutline, '大纲不可编辑')
  const id = uid.slice('collection:'.length)
  const {row, outline, collections, byKey, byUid, owners, byId} =
    readCollections(index)
  const [action, arg, members] = op.args
  const reads = new Set<string>()
  const writes = new Set<string>([uid])
  const inverse: SharedEdit[] = []
  function remember(collectionId: string, args: unknown[], option = '') {
    inverse.push({
      uid: 'collection:' + collectionId,
      source:
        'target | collection(' +
        args.map((value) => JSON.stringify(value)).join(',') +
        option +
        ')',
    })
  }
  function touch(keys: string[]) {
    for (const key of keys) {
      const member = byKey.get(key)
      ensure(member && !index.objects[key]?.locked, '集合成员不可编辑')
      reads.add('object:' + member)
      writes.add('outline:' + member)
    }
  }
  const ids = (
    action === 'create'
      ? members
      : action === 'rename' || action === 'delete' || action === 'assign'
        ? []
        : arg
  ) as string[]
  const keys = ids.map((member) => {
    const key = byUid.get(member)
    ensure(key, '成员不存在')
    return key
  })
  touch(keys)
  const current = byId.get(id)
  if (action === 'assign') {
    // One inverse per forward edit. Restore the complete affected memberships
    // together, without acquiring or releasing members in unrelated groups.
    const assignments = arg as [string, string[]][]
    const affected = new Set(assignments.map(([id]) => id))
    ensure(
      affected.has(id) && affected.size === assignments.length,
      '集合标识重复或缺失',
    )
    const claimed = new Set<string>()
    const previous = assignments.map(([group, memberIds]) => {
      const target = byId.get(group)
      writes.add('collection:' + group)
      ensure(target && !target.locked, '集合不存在或已锁定')
      touch(target.members)
      const before = target.members.map((key) => byKey.get(key)!)
      target.members = memberIds.map((member) => {
        const key = byUid.get(member)
        ensure(key && !claimed.has(key), '成员不存在或重复')
        const owner = owners.get(key)
        ensure(!owner || affected.has(owner.id), '成员已属于其他集合')
        claimed.add(key)
        return key
      })
      touch(target.members)
      return [group, before]
    })
    remember(id, ['assign', previous])
  } else if (action === 'create') {
    ensure(
      !current && keys.every((key) => !owners.has(key)),
      '集合已存在或对象已归组',
    )
    const position = Number(op.options.get('index') ?? collections.length)
    ensure(position <= collections.length, '集合位置越界')
    writes.add('outline:collections')
    collections.splice(position, 0, {id, name: String(arg), members: keys})
    remember(id, ['delete'])
  } else {
    ensure(current && !current.locked, '集合不存在或已锁定')
    touch(current.members)
    const old = current.members.map((key) => byKey.get(key)!)
    if (action === 'delete') {
      writes.add('outline:collections')
      const position = collections.indexOf(current)
      collections.splice(position, 1)
      remember(id, ['create', current.name, old], ',index=' + position)
    } else if (action === 'rename') {
      remember(id, ['rename', current.name])
      current.name = String(arg)
    } else {
      remember(id, ['replace', old])
      if (action === 'replace') {
        ensure(
          keys.every((key) => !owners.has(key) || owners.get(key) === current),
          '成员已属于其他集合',
        )
        current.members = keys
      } else if (action === 'remove') {
        ensure(
          keys.every((key) => owners.get(key) === current),
          '成员不属于集合',
        )
        const removed = new Set(keys)
        current.members = current.members.filter((key) => !removed.has(key))
      } else {
        inverse.length = 0
        const previous: [string, string[]][] = [[id, old]]
        const moved = new Set(keys)
        const sources = new Set(keys.map((key) => owners.get(key)))
        for (const source of sources) {
          if (!source || source === current) continue
          ensure(!source.locked, '原集合已锁定')
          touch(source.members)
          writes.add('collection:' + source.id)
          previous.push([
            source.id,
            source.members.map((key) => byKey.get(key)!),
          ])
          source.members = source.members.filter((key) => !moved.has(key))
        }
        remember(id, ['assign', previous])
        current.members.push(
          ...keys.filter((key) => owners.get(key) !== current),
        )
      }
    }
  }
  const objects = {...index.objects}
  if (
    !collections.length &&
    !Object.keys(outline.names).length &&
    Object.keys(outline).length === 2 &&
    Object.keys(row ?? {}).every((key) => key === 'data')
  )
    delete objects[registry]
  else objects[registry] = {...row, data: JSON.stringify(outline)}
  const change: SharedChange = {
    state: update(index, objects),
    reads: [...reads],
    writes: [...writes],
    exclusive: false,
  }
  // An oversized prior membership may exceed the Pipe budget.
  try {
    inverse.forEach(validateEdit)
    if (
      action !== 'delete' ||
      !current ||
      Object.keys(current).every((k) => ['id', 'name', 'members'].includes(k))
    )
      change.inverse = inverse
  } catch {}
  return change
}
