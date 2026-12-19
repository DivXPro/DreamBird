import {removeDisplayName} from './domainReferences'
import type {Call} from '../agent/pipe/parser'
import {driverResources} from './domainDrivers'
import {pathPoints, pathSample} from './domainPath'
import {ensure} from './domainPipe'
import {readScene, update, type SceneIndex} from './domainScene'

type Kind = 'path' | 'camera' | 'anchor'
const registries = {path: 'Paths', camera: 'Cameras', anchor: 'Anchors'}

export function canDeleteResource(index: SceneIndex, type: Kind, key: string) {
  const registry = registries[type]
  return (
    !!index.outline &&
    (type !== 'anchor' || !index.objects[key]?.parent) &&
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
  const type = op.text.startsWith('path_')
    ? 'path'
    : op.text.startsWith('anchor_')
      ? 'anchor'
      : 'camera'
  const key = uid.slice(type.length + 1)
  const registry = registries[type]
  const field = type === 'path' ? 'pathKey' : 'cameraKey'
  const objects = {...index.objects}
  const entries: (string | Record<string, unknown>)[] = JSON.parse(
    String(objects[registry]?.list ?? '[]'),
  )
  const reads: string[] = []
  const writes = ['scene:registry', uid, 'object:' + uid]
  if (type !== 'path') writes.push('binding:' + uid)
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
      list: JSON.stringify(
        entries.filter(
          (entry) => (typeof entry === 'string' ? entry : entry[field]) !== key,
        ),
      ),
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
      !['Key Light', 'Placements', 'Paths', 'Anchors', 'Cameras'].includes(
        key,
      ) &&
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
  if (type === 'anchor') {
    const [x, y, z] = op.args[0] as number[]
    entries.push(key)
    objects[key] = {position: {x, y, z}}
  } else if (type === 'path') {
    const [characterPathId, points] = op.args
    ensure(
      !entries.some(
        (entry) =>
          typeof entry !== 'string' &&
          entry.characterPathId === characterPathId,
      ),
      '路径标识重复',
    )
    const position = op.options.get('position') as number[] | undefined
    const props = position
      ? {points, position: {x: position[0], y: position[1], z: position[2]}}
      : {points}
    // An empty path can be authored incrementally before binding a camera.
    if (pathPoints(points).length) pathSample(props)
    entries.push({pathKey: key, characterPathId})
    objects[key] = props
  } else {
    entries.push({cameraKey: key})
    if (op.args.length) {
      // Match addCameraToRegistry: the director's Euler angles are radians.
      const [position, rotation] = (op.args as number[][]).map(([x, y, z]) => ({
        x,
        y,
        z,
      }))
      objects[key] = {position, rotation}
    } else objects[key] = {}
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
