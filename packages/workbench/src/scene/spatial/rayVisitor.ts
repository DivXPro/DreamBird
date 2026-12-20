import type {Vector3} from 'three'
import type {SpatialIndex, SpatialObject} from './types'
import {SpatialError} from './types'

export type RayLimit = {max: number}
export type RayVisitor = (
  origin: Vector3,
  direction: Vector3,
  limit: RayLimit,
  hit: (object: SpatialObject) => void,
) => void
export const rayVisitors = new WeakMap<SpatialIndex, RayVisitor>()
export function visitSpatialRay(
  index: SpatialIndex,
  origin: Vector3,
  direction: Vector3,
  limit: RayLimit,
  hit: (object: SpatialObject) => void,
) {
  const visitor = rayVisitors.get(index)
  if (!visitor) throw new SpatialError('DISPOSED', '空间索引不支持射线遍历')
  visitor(origin, direction, limit, hit)
}
