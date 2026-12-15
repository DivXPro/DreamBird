import {Box3, Matrix4, Vector3, Vector4} from 'three'
import type {
  BufferAttribute,
  InterleavedBufferAttribute,
  SkinnedMesh,
} from 'three'

export const REGION_SIZE = 96 * 3

type Region = {
  bones: Map<number, Box3>
  posed: Box3
  minWeight: number
  maxWeight: number
  maxCoordinate: number
}

function readVector(
  target: Vector4,
  attribute: BufferAttribute | InterleavedBufferAttribute,
  index: number,
) {
  target.set(
    attribute.getX(index),
    attribute.getY(index),
    attribute.getZ(index),
    attribute.getW(index),
  )
}

export function buildSkinnedRegions(mesh: SkinnedMesh): Region[] | null {
  const {index, attributes} = mesh.geometry
  const {position, skinIndex, skinWeight} = attributes
  if (
    !position ||
    !skinIndex ||
    !skinWeight ||
    position.itemSize !== 3 ||
    skinIndex.itemSize !== 4 ||
    skinWeight.itemSize !== 4 ||
    skinIndex.count < position.count ||
    skinWeight.count < position.count ||
    index?.normalized
  )
    return null

  const count = index?.count ?? position.count
  if (count % 3 !== 0) return null
  const regions: Region[] = []
  const point = new Vector3()
  const indices = new Vector4()
  const weights = new Vector4()
  for (let start = 0; start < count; start += REGION_SIZE) {
    const region: Region = {
      bones: new Map(),
      posed: new Box3(),
      minWeight: Infinity,
      maxWeight: 0,
      maxCoordinate: 1,
    }
    for (
      let offset = start;
      offset < Math.min(start + REGION_SIZE, count);
      offset++
    ) {
      const vertex = index ? index.getX(offset) : offset
      if (!Number.isInteger(vertex) || vertex < 0 || vertex >= position.count)
        return null
      point.fromBufferAttribute(position, vertex)
      const maxCoordinate = Math.max(
        Math.abs(point.x),
        Math.abs(point.y),
        Math.abs(point.z),
      )
      if (!Number.isFinite(maxCoordinate)) return null
      region.maxCoordinate = Math.max(region.maxCoordinate, maxCoordinate)

      readVector(indices, skinIndex, vertex)
      readVector(weights, skinWeight, vertex)
      let total = 0
      for (let component = 0; component < 4; component++) {
        const weight = weights.getComponent(component)
        if (weight === 0) continue
        const bone = indices.getComponent(component)
        if (
          !Number.isFinite(weight) ||
          weight < 0 ||
          !mesh.skeleton.bones[bone]
        )
          return null
        total += weight
        let bounds = region.bones.get(bone)
        if (!bounds) {
          bounds = new Box3()
          region.bones.set(bone, bounds)
        }
        bounds.expandByPoint(point)
      }
      region.minWeight = Math.min(total, region.minWeight)
      region.maxWeight = Math.max(total, region.maxWeight)
    }
    regions.push(region)
  }
  return regions
}

function isAffine(matrix: Matrix4) {
  const e = matrix.elements
  return (
    e[3] === 0 &&
    e[7] === 0 &&
    e[11] === 0 &&
    Math.abs(e[15] - 1) <= 8 * Number.EPSILON
  )
}

function matrixMagnitude(matrix: Matrix4) {
  let magnitude = 1
  for (const value of matrix.elements)
    magnitude = Math.max(magnitude, Math.abs(value))
  return magnitude
}

function scaleBounds(
  box: Box3,
  origin: Vector3,
  minimum: number,
  maximum: number,
) {
  for (let axis = 0; axis < 3; axis++) {
    const translation = origin.getComponent(axis)
    const min = box.min.getComponent(axis) - translation
    const max = box.max.getComponent(axis) - translation
    box.min.setComponent(
      axis,
      translation + Math.min(min * minimum, min * maximum),
    )
    box.max.setComponent(
      axis,
      translation + Math.max(max * minimum, max * maximum),
    )
  }
}

export function createSkinnedBounds() {
  const matrices: Matrix4[] = []
  const boneOffset = new Matrix4()
  const boneBox = new Box3()
  const all = new Box3()
  const origin = new Vector3()

  return {
    all,
    update(mesh: SkinnedMesh, regions: Region[]) {
      const {bindMatrix, bindMatrixInverse, skeleton} = mesh
      if (!isAffine(bindMatrix) || !isAffine(bindMatrixInverse)) return false
      origin
        .setFromMatrixPosition(bindMatrixInverse)
        .divideScalar(bindMatrixInverse.elements[15])
      let maxBoneMagnitude = 1
      for (let i = 0; i < skeleton.bones.length; i++) {
        const world = skeleton.bones[i]?.matrixWorld
        const inverse = skeleton.boneInverses[i]
        if (!world || !inverse || !isAffine(world) || !isAffine(inverse))
          return false
        boneOffset.multiplyMatrices(world, inverse)
        maxBoneMagnitude = Math.max(
          maxBoneMagnitude,
          matrixMagnitude(boneOffset),
        )
        const matrix = (matrices[i] ??= new Matrix4())
        matrix.multiplyMatrices(boneOffset, bindMatrix)
        matrix.elements[15] = 1
        matrix.premultiply(bindMatrixInverse)
      }

      // 按原生蒙皮运算的各级数值量级留出余量，覆盖矩阵合并与浮点舍入误差。
      const roundoff =
        256 *
        Number.EPSILON *
        matrixMagnitude(bindMatrix) *
        maxBoneMagnitude *
        matrixMagnitude(bindMatrixInverse)
      all.makeEmpty()
      for (const region of regions) {
        const {posed, bones, minWeight, maxWeight, maxCoordinate} = region
        posed.makeEmpty()
        for (const [bone, bounds] of bones) {
          posed.union(boneBox.copy(bounds).applyMatrix4(matrices[bone]))
        }
        if (posed.isEmpty()) posed.set(origin, origin)
        // 非负权重归一后落在骨骼包围盒的并集外包盒内，再按原权重和缩放。
        if (minWeight !== 1 || maxWeight !== 1)
          scaleBounds(posed, origin, minWeight, maxWeight)
        const padding = roundoff * maxCoordinate * Math.max(1, maxWeight)
        if (!Number.isFinite(padding)) return false
        all.union(posed.expandByScalar(padding))
      }
      return true
    },
  }
}
