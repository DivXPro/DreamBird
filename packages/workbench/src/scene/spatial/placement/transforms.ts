import {Matrix4, Quaternion, Vector3} from 'three'
import {SpatialError} from '../types'
import type {TransformTarget} from './subject'
import {epsilon} from './contact'

export type Axis = 'x' | 'y' | 'z'

export interface LocalTRS {
  position: Vector3
  quaternion: Quaternion
  scale: Vector3
}

export function displacement(world: Matrix4, delta: Vector3): Matrix4 {
  return new Matrix4()
    .makeTranslation(delta.x, delta.y, delta.z)
    .multiply(world)
}

export function checkedWorld(
  object: TransformTarget,
  world: Matrix4 | undefined,
): Matrix4 {
  const matrix = world ?? object.world
  if (
    !matrix.elements.every(Number.isFinite) ||
    matrix.elements[3] !== 0 ||
    matrix.elements[7] !== 0 ||
    matrix.elements[11] !== 0 ||
    matrix.elements[15] !== 1 ||
    !Number.isFinite(matrix.determinant()) ||
    matrix.determinant() === 0
  ) {
    throw new SpatialError('INVALID_INPUT', '矩阵必须为有限可逆的仿射变换')
  }
  return matrix
}

export function checkedPoint(point: Vector3): Vector3 {
  if (![point.x, point.y, point.z].every(Number.isFinite)) {
    throw new SpatialError('INVALID_INPUT', '坐标必须为有限值')
  }
  return point
}

export function unit(vector: Vector3): Vector3 {
  const point = checkedPoint(vector)
  if (point.lengthSq() === 0) {
    throw new SpatialError('INVALID_INPUT', '方向向量必须非零')
  }
  return point.clone().normalize()
}

export function nonnegative(
  value: number | undefined,
  fallback: number,
): number {
  if (value === undefined) return fallback
  if (!Number.isFinite(value) || value < 0) {
    throw new SpatialError('INVALID_INPUT', '距离必须为有限非负值')
  }
  return value
}

export function axisVector(axis: Axis): Vector3 {
  return new Vector3().setComponent(['x', 'y', 'z'].indexOf(axis), 1)
}

export function parentWorld(object: TransformTarget): Matrix4 {
  return object.world.clone().multiply(object.local.clone().invert())
}

export function localTRS(
  object: TransformTarget,
  world: Matrix4,
  parent = parentWorld(object),
): LocalTRS | undefined {
  const local = parent.clone().invert().multiply(world)
  const position = new Vector3()
  const quaternion = new Quaternion()
  const scale = new Vector3()
  local.decompose(position, quaternion, scale)
  const composed = new Matrix4().compose(position, quaternion, scale)
  if (
    composed.elements.some(
      (value, i) =>
        !Number.isFinite(value) ||
        Math.abs(value - local.elements[i]) >
          epsilon * Math.max(1, Math.abs(local.elements[i])),
    )
  ) {
    return undefined
  }
  return {position, quaternion, scale}
}

export function rotationTo(
  from: Vector3,
  to: Vector3,
  axis: Vector3 | undefined,
): Quaternion {
  if (!axis) return new Quaternion().setFromUnitVectors(from, to)
  const start = from.clone().projectOnPlane(axis)
  const end = to.clone().projectOnPlane(axis)
  if (start.lengthSq() <= epsilon ** 2 || end.lengthSq() <= epsilon ** 2)
    return new Quaternion()
  start.normalize()
  end.normalize()
  return new Quaternion().setFromAxisAngle(
    axis,
    Math.atan2(axis.dot(start.clone().cross(end)), start.dot(end)),
  )
}

export function turnAtOrigin(world: Matrix4, rotation: Quaternion): Matrix4 {
  return new Matrix4()
    .makeRotationFromQuaternion(rotation)
    .multiply(world)
    .setPosition(new Vector3().setFromMatrixPosition(world))
}
