import {Box3} from 'three'
import type {Matrix4} from 'three'
import {moved} from '../geometry'
import {SpatialError} from '../types'
import type {SpatialIndex, SpatialNode, SpatialObject} from '../types'

export type TransformTarget = Pick<SpatialNode, 'id' | 'world' | 'local'>

export interface PlacementSubject {
  target: TransformTarget
  parts: SpatialObject[]
}

export function placementSubjects(
  index: SpatialIndex,
  ids: Iterable<string>,
  includeHidden: boolean,
  tick: (cost: number) => void,
  wholeSubtree = false,
): Map<string, PlacementSubject> {
  const groups = new Map<string, PlacementSubject>()
  const nodes = new Map(index.nodes.map((node) => [node.id, node]))
  for (const id of ids) {
    tick(0)
    const node = nodes.get(id)
    let object: SpatialObject | undefined
    try {
      object = index.get(id)
    } catch (error) {
      if (
        !(error instanceof SpatialError) ||
        error.code !== 'OBJECT_NOT_FOUND' ||
        !node
      )
        throw error
    }
    groups.set(id, {target: object ?? node!, parts: object ? [object] : []})
  }

  for (const object of index.objects) {
    tick(0)
    if (
      (!wholeSubtree && groups.has(object.id)) ||
      (!includeHidden && !object.visible) ||
      nodes.get(object.id)?.matrixWorldAutoUpdate === false
    )
      continue
    for (let i = object.ancestors.length - 1; i >= 0; i--) {
      const id = object.ancestors[i]
      const group = groups.get(id)
      if (group) {
        group.parts.push(object)
        if (!wholeSubtree) break
      }
      if (nodes.get(id)?.matrixWorldAutoUpdate === false) break
    }
  }
  for (const {target, parts} of groups.values()) {
    if (!parts.length && (wholeSubtree || groups.size === 1))
      throw new SpatialError(
        'INVALID_INPUT',
        '模型根没有可移动的网格',
        target.id,
      )
  }
  return groups
}

export function relocate(
  subject: PlacementSubject,
  world: Matrix4,
  tick: (cost: number) => void,
): SpatialObject[] {
  const delta = world.clone().multiply(subject.target.world.clone().invert())
  return subject.parts.map((part) => {
    tick(0)
    return moved(
      part,
      part.id === subject.target.id
        ? world
        : delta.clone().multiply(part.world),
    )
  })
}

export function combinedBounds(parts: readonly SpatialObject[]): Box3 {
  const bounds = new Box3()
  for (const part of parts) bounds.union(part.bounds)
  return bounds
}

export function nodeOwnsGeometry(index: SpatialIndex, id: string): boolean {
  return index.objects.some(
    (object) => object.id === id || object.ancestors.includes(id),
  )
}
