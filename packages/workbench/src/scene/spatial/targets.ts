import {SpatialError} from './types'
import type {SpatialIndex, SpatialNode, SpatialObject} from './types'

export type SpatialTarget = Readonly<{
  id: string
  node?: SpatialNode
  objects: readonly SpatialObject[]
  direct?: SpatialObject
  composite: boolean
}>

function compareId(a: SpatialObject, b: SpatialObject) {
  return a.id < b.id ? -1 : Number(a.id > b.id)
}

export function createSpatialTargetResolver(index: SpatialIndex) {
  let cachedNodes: readonly SpatialNode[] | undefined
  let cachedObjects: readonly SpatialObject[] | undefined
  const targets = new Map<string, SpatialTarget>()
  let nodesById: Map<string, SpatialNode> | undefined
  let childNodes: Map<string, SpatialNode[]> | undefined
  let objectsById: Map<string, SpatialObject> | undefined
  let childObjects: Map<string, SpatialObject[]> | undefined

  function sync() {
    const nodes = index.nodes
    const objects = index.objects
    if (nodes === cachedNodes && objects === cachedObjects) return
    cachedNodes = nodes
    cachedObjects = objects
    targets.clear()
    nodesById = undefined
    childNodes = undefined
    objectsById = undefined
    childObjects = undefined
  }

  function hydrate() {
    if (nodesById) return
    nodesById = new Map()
    childNodes = new Map()
    objectsById = new Map()
    childObjects = new Map()
    for (const node of cachedNodes!) {
      nodesById.set(node.id, node)
      if (!node.parentId) continue
      const siblings = childNodes.get(node.parentId)
      if (siblings) siblings.push(node)
      else childNodes.set(node.parentId, [node])
    }
    for (const object of cachedObjects!) {
      objectsById.set(object.id, object)
      if (!object.parentId) continue
      const siblings = childObjects.get(object.parentId)
      if (siblings) siblings.push(object)
      else childObjects.set(object.parentId, [object])
    }
  }

  function resolve(id: string): SpatialTarget {
    sync()
    if (typeof id === 'string' && targets.has(id)) return targets.get(id)!
    let direct: SpatialObject | undefined
    try {
      direct = index.get(id)
    } catch (error) {
      if (!(error instanceof SpatialError) || error.code !== 'OBJECT_NOT_FOUND')
        throw error
    }
    if (direct)
      return Object.freeze({
        id,
        objects: Object.freeze([direct]),
        direct,
        composite: false,
      })
    hydrate()
    const node = nodesById!.get(id)
    if (!node) throw new SpatialError('OBJECT_NOT_FOUND', id, id)
    const objects: SpatialObject[] = []
    const seenObjects = new Set<string>()
    const seenNodes = new Set<string>()
    const stack = [node]
    while (stack.length) {
      const current = stack.pop()!
      if (seenNodes.has(current.id)) continue
      seenNodes.add(current.id)
      const own = objectsById!.get(current.id)
      if (own && !seenObjects.has(own.id)) {
        objects.push(own)
        seenObjects.add(own.id)
      }
      for (const object of childObjects!.get(current.id) ?? []) {
        if (seenObjects.has(object.id)) continue
        objects.push(object)
        seenObjects.add(object.id)
      }
      for (const child of childNodes!.get(current.id) ?? []) stack.push(child)
    }
    if (objects.length === 0)
      throw new SpatialError('INVALID_GEOMETRY', '对象不包含可查询几何', id)
    objects.sort(compareId)
    const target = Object.freeze({
      id,
      node,
      objects: Object.freeze(objects),
      composite: true,
    })
    targets.set(id, target)
    return target
  }

  return {resolve}
}

export function matchesTargetId(object: SpatialObject, id: string) {
  return object.id === id || object.ancestors.includes(id)
}

export function matchesTargetSet(
  object: SpatialObject,
  ids: ReadonlySet<string>,
) {
  if (ids.has(object.id)) return true
  for (const ancestor of object.ancestors) if (ids.has(ancestor)) return true
  return false
}
