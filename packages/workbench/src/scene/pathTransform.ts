import {Vector3} from 'three'
import type {Matrix4} from 'three'
import {
  transformPoint,
  type ModalDelta,
  type TransformMode,
} from './modalTransform'
import {
  effectiveHandles,
  pathHandleType,
  withDraggedHandle,
  withMovedPoint,
  type HandlePair,
  type PathPointEntry,
  type Vec3Like,
} from './pathModel'
import type {ViewportSettings} from './viewportSettings'

export function pathPivot(
  matrix: Matrix4,
  position: Vec3Like,
  offset: Vec3Like | undefined,
  mode: TransformMode,
  settings: ViewportSettings,
) {
  if (settings.pivot === 'cursor' && mode !== 'translate')
    return new Vector3(...settings.cursor)
  const pivot = new Vector3().copy(position)
  if (mode === 'translate' && offset) pivot.add(offset)
  return pivot.applyMatrix4(matrix)
}

/** A handle rotates/scales about its control point. Transforming a whole
 * point includes both of its handles, preserving independent free tangents. */
export function transformPathPoint(
  entries: PathPointEntry[],
  index: number,
  side: keyof HandlePair | undefined,
  matrix: Matrix4,
  pivot: Vector3,
  mode: TransformMode,
  delta: ModalDelta,
) {
  const {key, position} = entries[index]!
  const inverse = matrix.clone().invert()
  const apply = (v: Vector3) =>
    transformPoint(v.applyMatrix4(matrix), pivot, delta).applyMatrix4(inverse)
  const origin = new Vector3().copy(position)
  const next = side ? origin : apply(origin.clone())
  if (!side && mode === 'translate') return withMovedPoint(entries, key, next)
  const handles = effectiveHandles(entries, index)
  const offset = (h: Vec3Like) => apply(origin.clone().add(h)).sub(next)
  if (side) return withDraggedHandle(entries, key, side, offset(handles[side]))
  const type = pathHandleType(entries[index]!)
  const updated = entries.slice()
  updated[index] = {
    ...entries[index]!,
    position: next,
    handles: {left: offset(handles.left), right: offset(handles.right)},
    handleType: type === 'free' || type === 'vector' ? 'free' : 'aligned',
  }
  return updated
}
