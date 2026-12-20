import type {Triangle} from 'three'
import {Vector3} from 'three'

interface TriangleContact {
  point: Vector3
  crossing: boolean
  coplanarArea: boolean
  transverseSegment: boolean
  diameter: number
}

const normalA = new Vector3()
const normalB = new Vector3()
const axis = new Vector3()
const edge = new Vector3()
const inward = new Vector3()
const first = new Vector3()
const second = new Vector3()
const polygonA1 = Array.from({length: 8}, () => new Vector3())
const polygonA2 = Array.from({length: 8}, () => new Vector3())
const polygonB1 = Array.from({length: 8}, () => new Vector3())
const polygonB2 = Array.from({length: 8}, () => new Vector3())

function planeDistance(point: Vector3, origin: Vector3, normal: Vector3) {
  return (
    (point.x - origin.x) * normal.x +
    (point.y - origin.y) * normal.y +
    (point.z - origin.z) * normal.z
  )
}

function clip(
  source: Vector3[],
  count: number,
  target: Vector3[],
  origin: Vector3,
  normal: Vector3,
  epsilon: number,
  shifted: boolean,
) {
  let length = 0
  for (let i = 0; i < count; i++) {
    const next = (i + 1) % count
    const a = source[i],
      b = source[next]
    const rawA = planeDistance(a, origin, normal)
    const rawB = planeDistance(b, origin, normal)
    const va = shifted ? rawA + epsilon : rawA
    const vb = shifted ? rawB + epsilon : rawB
    const insideA = shifted ? va >= 0 : Math.abs(va) <= epsilon
    if (insideA) target[length++].copy(a)
    if ((va < 0 && vb > 0) || (va > 0 && vb < 0))
      target[length++].copy(a).lerp(b, va / (va - vb))
  }
  return length
}

function clipTriangle(
  triangle: Triangle,
  bufferA: Vector3[],
  bufferB: Vector3[],
  origin: Vector3,
  normal: Vector3,
  epsilon: number,
  shifted: boolean,
) {
  bufferA[0].copy(triangle.a)
  bufferA[1].copy(triangle.b)
  bufferA[2].copy(triangle.c)
  let source = bufferA,
    target = bufferB,
    count = 3
  for (let i = 0; i < 3; i++) {
    count = clip(source, count, target, origin, normal, epsilon, shifted)
    if (!count) return {source, count}
    const swap = source
    source = target
    target = swap
  }
  return {source, count}
}

export function triangleContact(
  a: Triangle,
  b: Triangle,
  epsilon: number,
): TriangleContact | undefined {
  a.getNormal(normalA)
  b.getNormal(normalB)
  if (normalA.lengthSq() === 0 || normalB.lengthSq() === 0) return
  const distA0 = planeDistance(a.a, b.a, normalB)
  const distA1 = planeDistance(a.b, b.a, normalB)
  const distA2 = planeDistance(a.c, b.a, normalB)
  const distB0 = planeDistance(b.a, a.a, normalA)
  const distB1 = planeDistance(b.b, a.a, normalA)
  const distB2 = planeDistance(b.c, a.a, normalA)
  const minA = Math.min(distA0, distA1, distA2)
  const maxA = Math.max(distA0, distA1, distA2)
  const minB = Math.min(distB0, distB1, distB2)
  const maxB = Math.max(distB0, distB1, distB2)
  if (minA > epsilon || maxA < -epsilon) return
  if (minB > epsilon || maxB < -epsilon) return

  if (
    Math.abs(distA0) <= epsilon &&
    Math.abs(distA1) <= epsilon &&
    Math.abs(distA2) <= epsilon &&
    Math.abs(distB0) <= epsilon &&
    Math.abs(distB1) <= epsilon &&
    Math.abs(distB2) <= epsilon
  ) {
    polygonA1[0].copy(b.a)
    polygonA1[1].copy(b.b)
    polygonA1[2].copy(b.c)
    let source = polygonA1,
      target = polygonA2,
      count = 3
    const pointsA = [a.a, a.b, a.c]
    for (let i = 0; i < 3 && count > 0; i++) {
      const origin = pointsA[i]
      const next = pointsA[(i + 1) % 3]
      edge.subVectors(next, origin)
      inward.copy(normalA).cross(edge).normalize()
      count = clip(source, count, target, origin, inward, epsilon, true)
      const swap = source
      source = target
      target = swap
    }
    if (!count) return
    const point = new Vector3()
    for (let i = 0; i < count; i++) point.add(source[i])
    point.divideScalar(count)
    let area = 0
    let perimeterScale = 0
    for (let i = 0; i < count; i++) {
      first.copy(source[i]).sub(point)
      second.copy(source[(i + 1) % count]).sub(point)
      area += first.cross(second).length()
      const distance = source[i].distanceTo(point)
      if (distance > perimeterScale) perimeterScale = distance
    }
    return {
      point,
      crossing: false,
      coplanarArea: area > epsilon * perimeterScale * 8,
      transverseSegment: false,
      diameter: perimeterScale * 2,
    }
  }

  axis.copy(normalA).cross(normalB)
  if (!axis.lengthSq()) return
  axis.normalize()
  const cutA = clipTriangle(
    a,
    polygonA1,
    polygonA2,
    b.a,
    normalB,
    epsilon,
    false,
  )
  const cutB = clipTriangle(
    b,
    polygonB1,
    polygonB2,
    a.a,
    normalA,
    epsilon,
    false,
  )
  if (!cutA.count || !cutB.count) return

  const origin = cutA.source[0]
  let minParamA = Infinity,
    maxParamA = -Infinity,
    minParamB = Infinity,
    maxParamB = -Infinity
  for (let i = 0; i < cutA.count; i++) {
    const value = planeDistance(cutA.source[i], origin, axis)
    if (value < minParamA) minParamA = value
    if (value > maxParamA) maxParamA = value
  }
  for (let i = 0; i < cutB.count; i++) {
    const value = planeDistance(cutB.source[i], origin, axis)
    if (value < minParamB) minParamB = value
    if (value > maxParamB) maxParamB = value
  }
  const start = Math.max(minParamA, minParamB)
  const end = Math.min(maxParamA, maxParamB)
  if (start - end > epsilon) return
  const point = origin.clone().addScaledVector(axis, (start + end) / 2)
  const crossesA = minA < -epsilon && maxA > epsilon
  const crossesB = minB < -epsilon && maxB > epsilon
  return {
    point,
    crossing: end - start > epsilon && crossesA && crossesB,
    coplanarArea: false,
    transverseSegment: end - start > epsilon,
    diameter: Math.max(0, end - start),
  }
}
