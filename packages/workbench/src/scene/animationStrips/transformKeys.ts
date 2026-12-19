import type {BasicKeyframe, ISheetObject} from '@dreamerbird/core'
import {sampleProgress, type ProgressKey} from '../characterPaths/progress'

export const properties = ['position', 'rotation', 'scale'] as const
export const axes = ['x', 'y', 'z'] as const
export type TransformProperty = (typeof properties)[number]
type Axis = (typeof axes)[number]
export type TransformCurve = {
  property: TransformProperty
  axis: Axis
  keys: BasicKeyframe[]
}
export function transformChannel(property: TransformProperty) {
  return property === 'rotation' ? 'quaternion' : property
}

export function isTransformKeys(input: unknown): input is TransformCurve[] {
  if (!Array.isArray(input) || !input.length || input.length > 9) return false
  const paths = new Set<string>()
  return input.every((curve) => {
    if (
      !curve ||
      !properties.includes(curve.property) ||
      !axes.includes(curve.axis) ||
      !Array.isArray(curve.keys) ||
      !curve.keys.length
    )
      return false
    const path = curve.property + '.' + curve.axis
    if (paths.has(path)) return false
    paths.add(path)
    const ids = new Set<string>()
    return curve.keys.every((key: BasicKeyframe, i: number) => {
      if (!key || typeof key.id !== 'string' || !key.id || ids.has(key.id))
        return false
      ids.add(key.id)
      return (
        Number.isFinite(key.position) &&
        key.position >= 0 &&
        (!i || curve.keys[i - 1].position < key.position) &&
        Number.isFinite(key.value) &&
        typeof key.connectedRight === 'boolean' &&
        (key.type === undefined ||
          key.type === 'bezier' ||
          key.type === 'hold') &&
        Array.isArray(key.handles) &&
        key.handles.length === 4 &&
        key.handles.every(
          (v, j) => Number.isFinite(v) && (j % 2 || (v >= 0 && v <= 1)),
        )
      )
    })
  })
}

// Store original sequence positions so moving a strip never rounds the original keys.
export function originOf(curves: TransformCurve[]) {
  return Math.min(...curves.map((curve) => curve.keys[0]!.position))
}

const normalized = new WeakMap<BasicKeyframe[], ProgressKey[]>()
export function sampleNumericKeys(keys: BasicKeyframe[], seconds: number) {
  const end = keys[keys.length - 1]!
  if (seconds <= keys[0]!.position) return Number(keys[0]!.value)
  if (seconds >= end.position) return Number(end.value)
  let curve = normalized.get(keys)
  if (!curve) {
    curve = keys.map((key) => ({
      time: key.position / end.position,
      value: Number(key.value),
      handles: key.handles,
      interpolation:
        !key.connectedRight || key.type === 'hold' ? 'hold' : 'bezier',
    }))
    normalized.set(keys, curve)
  }
  return sampleProgress(curve, seconds / end.position)
}

export type PropertyKeySource =
  | ISheetObject<any>
  | ((property: TransformProperty, axis: Axis) => boolean)
export function hasPropertyKeys(
  object: PropertyKeySource | undefined,
  property: TransformProperty,
  axis: Axis,
) {
  if (typeof object === 'function') return object(property, axis)
  return !!object?.sheet.sequence.getKeyframes(object.props[property][axis])
    .length
}
