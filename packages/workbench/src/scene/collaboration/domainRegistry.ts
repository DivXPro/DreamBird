import {removeDisplayName} from './domainReferences'
import type {Call} from '../agent/pipe/parser'
import {driverResources} from './domainDrivers'
import {pathSample} from './domainPath'
import {ensure} from './domainPipe'
import {readScene, update, type SceneIndex} from './domainScene'

type Kind = 'path' | 'camera'

export function canDeleteResource(index: SceneIndex, type: Kind, key: string) {
  const registry = type === 'path' ? 'Paths' : 'Cameras'
  return (
    !!index.outline &&
    !index.outline.has(key) &&
    (!index.displayNames.has(key) || index.writableOutline) &&
    !index.objects[registry]?.locked &&
    !Object.hasOwn(index.tracks, registry) &&
    !Object.hasOwn(index.tracks, key) &&
    !index.drivers.malformed.size &&
    !index.drivers.consumers.has(key) &&
    (type !== 'path' || !index.drivers.legacyPaths.has(key))
  )
}

export function changeRegistry(index: SceneIndex, uid: string, op: Call) {
  const type = op.text.startsWith('path_') ? 'path' : 'camera'
  const key = uid.slice(type.length + 1)
  const registry = type === 'path' ? 'Paths' : 'Cameras'
  const field = type === 'path' ? 'pathKey' : 'cameraKey'
  const objects = {...index.objects}
  const entries: Record<string, unknown>[] = JSON.parse(
    String(objects[registry]?.list ?? '[]'),
  )
  const reads: string[] = []
  const writes = ['scene:registry', uid, 'object:' + uid]
  if (type === 'camera') writes.push('binding:' + uid)
  if (op.text.endsWith('_delete')) {
    ensure(
      canDeleteResource(index, type, key),
      '场景资源仍有引用或动画，或注册表不可编辑',
    )
    driverResources(index, [key], reads, writes)
    removeDisplayName(index, objects, key, uid, writes)
    delete objects[key]
    objects[registry] = {
      ...objects[registry],
      list: JSON.stringify(entries.filter((entry) => entry[field] !== key)),
    }
    return {
      state: update(index, objects),
      reads,
      writes,
      removed: [uid],
      exclusive: true,
    }
  }
  ensure(
    key.length <= 64 &&
      !key.includes('/') &&
      !['Placements', 'Paths', 'Anchors', 'Cameras'].includes(key) &&
      !index.items.has(uid) &&
      !index.keys.has(key) &&
      !index.displayNames.has(key) &&
      !index.paths.has(key) &&
      !index.anchors.has(key) &&
      !index.cameras.has(key) &&
      !Object.hasOwn(objects, key) &&
      canDeleteResource(index, type, key),
    '场景资源名称冲突或注册表不可编辑',
  )
  if (type === 'path') {
    const [characterPathId, points] = op.args
    ensure(
      !entries.some((entry) => entry.characterPathId === characterPathId),
      '路径标识重复',
    )
    pathSample({points})
    entries.push({pathKey: key, characterPathId})
    objects[key] = {points}
  } else {
    entries.push({cameraKey: key})
    objects[key] = {}
  }
  objects[registry] = {...objects[registry], list: JSON.stringify(entries)}
  const state = update(index, objects)
  const next = readScene(state)
  ensure(
    canDeleteResource(next, type, key) && !next.drivers.invalid.has(key),
    '不能重新绑定已有的悬空引用',
  )
  return {state, reads, writes, created: [uid], exclusive: true}
}
