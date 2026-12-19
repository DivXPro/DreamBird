import {ensure} from './domainPipe'
import {update, type SceneIndex} from './domainScene'
import type {SharedChange} from './shared'

// Forget only authored overrides. Registry-backed resources have their own
// deletion operations; clearing the registry itself would orphan its objects.
export function forgetOverrides(
  index: SceneIndex,
  uid: string,
  key: string,
): SharedChange {
  const item = index.items.get(uid)
  const custom =
    uid === 'property:' + key &&
    !item &&
    !index.keys.has(key) &&
    !index.cameras.has(key) &&
    !index.paths.has(key) &&
    !index.anchors.has(key)
  ensure(
    !index.objects[key]?.locked &&
      !/^Workbench\s*\//.test(key) &&
      !['Placements', 'Paths', 'Cameras', 'Anchors'].includes(key),
    '受保护的对象',
  )
  ensure(
    custom || (item?.key === key && item.operations.includes('forget_object')),
    '不能清除依赖对象',
  )
  const objects = {...index.objects}
  delete objects[key]
  const state = update(index, objects)
  if (index.scene.sequence) {
    const tracksByObject = {...index.tracks}
    delete tracksByObject[key]
    state.sheetsById.Scene.sequence = {...index.scene.sequence, tracksByObject}
  }
  return {
    state,
    exclusive: true,
    reads: [],
    writes: [
      'object:' + uid,
      'sequence:' + key,
      uid,
      ...(item
        ? ['transform:' + uid, 'pose:' + uid, 'material:' + item.material]
        : []),
    ],
  }
}

// An explicit Scene reset is a structural history boundary. No caller
// supplied state is accepted. Retain project assets and unrelated sheets.
export function forgetScene(index: SceneIndex): SharedChange {
  ensure(
    !Object.values(index.objects).some((o) => o.locked),
    '场景中存在锁定对象',
  )
  const removed = new Set<string>()
  for (const {uid, mesh, skeleton, material} of index.items.values()) {
    for (const id of [
      'object:' + uid,
      'transform:' + uid,
      'mesh:' + mesh,
      'modifiers:' + mesh,
      'material:' + material,
      'skeleton:' + skeleton,
      'pose:' + uid,
      'binding:' + uid,
    ])
      removed.add(id)
  }
  for (const [prefix, keys] of [
    ['path', index.paths],
    ['camera', index.cameras],
    ['anchor', index.anchors],
  ] as const)
    for (const key of keys) removed.add(prefix + ':' + key)
  for (const key of Object.keys(index.tracks)) removed.add('sequence:' + key)
  const state = update(index, {Placements: {list: '[]'}})
  state.sheetsById.Scene = {
    staticOverrides: state.sheetsById.Scene.staticOverrides,
    sequence: {
      type: 'PositionalSequence',
      length: 10,
      subUnitsPerUnit: 30,
      tracksByObject: {},
    },
  }
  return {
    state,
    reads: [],
    writes: ['scene:registry', 'scene:sequence', 'scene:tree'],
    exclusive: true,
    removed: [...removed],
  }
}
