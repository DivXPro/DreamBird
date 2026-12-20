import type {Vector3} from 'three'

export type Bounds = {
  minX: number
  minY: number
  minZ: number
  maxX: number
  maxY: number
  maxZ: number
}

export type BoxEntry<T> = {
  box: Bounds
  value: T
}

export type BoxNode<T> = {
  box: Bounds
  left?: BoxNode<T>
  right?: BoxNode<T>
  items?: BoxEntry<T>[]
  start?: number
  end?: number
}

export function boundsOfTriangle(a: Vector3, b: Vector3, c: Vector3): Bounds {
  return {
    minX: Math.min(a.x, b.x, c.x),
    minY: Math.min(a.y, b.y, c.y),
    minZ: Math.min(a.z, b.z, c.z),
    maxX: Math.max(a.x, b.x, c.x),
    maxY: Math.max(a.y, b.y, c.y),
    maxZ: Math.max(a.z, b.z, c.z),
  }
}

export function boundsOfSegment(a: Vector3, b: Vector3): Bounds {
  return {
    minX: Math.min(a.x, b.x),
    minY: Math.min(a.y, b.y),
    minZ: Math.min(a.z, b.z),
    maxX: Math.max(a.x, b.x),
    maxY: Math.max(a.y, b.y),
    maxZ: Math.max(a.z, b.z),
  }
}

export function boxDistanceSq(a: Bounds, b: Bounds) {
  const dx = Math.max(0, a.minX - b.maxX, b.minX - a.maxX)
  const dy = Math.max(0, a.minY - b.maxY, b.minY - a.maxY)
  const dz = Math.max(0, a.minZ - b.maxZ, b.minZ - a.maxZ)
  return dx * dx + dy * dy + dz * dz
}

function unionRange(
  items: readonly BoxEntry<unknown>[],
  start: number,
  end: number,
): Bounds {
  let minX = Infinity,
    minY = Infinity,
    minZ = Infinity,
    maxX = -Infinity,
    maxY = -Infinity,
    maxZ = -Infinity
  for (let i = start; i < end; i++) {
    const box = items[i].box
    if (box.minX < minX) minX = box.minX
    if (box.minY < minY) minY = box.minY
    if (box.minZ < minZ) minZ = box.minZ
    if (box.maxX > maxX) maxX = box.maxX
    if (box.maxY > maxY) maxY = box.maxY
    if (box.maxZ > maxZ) maxZ = box.maxZ
  }
  return {minX, minY, minZ, maxX, maxY, maxZ}
}

const leafSize = 8
function centerValue(box: Bounds, axis: 0 | 1 | 2) {
  return axis === 0
    ? box.minX + box.maxX
    : axis === 1
      ? box.minY + box.maxY
      : box.minZ + box.maxZ
}
function select<T>(
  items: BoxEntry<T>[],
  start: number,
  end: number,
  target: number,
  axis: 0 | 1 | 2,
) {
  let lo = start,
    hi = end - 1
  while (lo < hi) {
    const middle = (lo + hi) >> 1
    const pivot = centerValue(items[middle].box, axis)
    let left = lo,
      right = hi
    while (left <= right) {
      while (centerValue(items[left].box, axis) < pivot) left++
      while (centerValue(items[right].box, axis) > pivot) right--
      if (left <= right) {
        const swap = items[left]
        items[left] = items[right]
        items[right] = swap
        left++
        right--
      }
    }
    if (target <= right) hi = right
    else if (target >= left) lo = left
    else return
  }
}
function build<T>(
  items: BoxEntry<T>[],
  start: number,
  end: number,
): BoxNode<T> {
  const box = unionRange(items, start, end)
  if (end - start <= leafSize) return {box, items, start, end}
  let minCX = Infinity,
    minCY = Infinity,
    minCZ = Infinity,
    maxCX = -Infinity,
    maxCY = -Infinity,
    maxCZ = -Infinity
  for (let i = start; i < end; i++) {
    const item = items[i].box
    const cx = (item.minX + item.maxX) * 0.5
    const cy = (item.minY + item.maxY) * 0.5
    const cz = (item.minZ + item.maxZ) * 0.5
    if (cx < minCX) minCX = cx
    if (cy < minCY) minCY = cy
    if (cz < minCZ) minCZ = cz
    if (cx > maxCX) maxCX = cx
    if (cy > maxCY) maxCY = cy
    if (cz > maxCZ) maxCZ = cz
  }
  const x = maxCX - minCX,
    y = maxCY - minCY,
    z = maxCZ - minCZ
  const axis = x >= y && x >= z ? 0 : y >= z ? 1 : 2
  const middle = (start + end) >> 1
  select(items, start, end, middle, axis)
  return {
    box,
    left: build(items, start, middle),
    right: build(items, middle, end),
  }
}

export function buildBoxTree<T>(
  entries: readonly BoxEntry<T>[],
): BoxNode<T> | undefined {
  return entries.length ? build(entries.slice(), 0, entries.length) : undefined
}

export function visitBoxTree<T>(
  node: BoxNode<T> | undefined,
  query: Bounds,
  radiusSq: number,
  visit: (value: T) => void,
  onNode?: () => void,
) {
  if (!node || boxDistanceSq(node.box, query) > radiusSq) return
  onNode?.()
  if (node.items) {
    const start = node.start ?? 0
    const end = node.end ?? node.items.length
    for (let i = start; i < end; i++) {
      const item = node.items[i]
      if (boxDistanceSq(item.box, query) <= radiusSq) visit(item.value)
    }
    return
  }
  visitBoxTree(node.left, query, radiusSq, visit, onNode)
  visitBoxTree(node.right, query, radiusSq, visit, onNode)
}

function clamp(value: number) {
  return value < 0 ? 0 : value > 1 ? 1 : value
}

function pointSegmentDistanceSq(p: Vector3, a: Vector3, b: Vector3): number {
  const d = b.clone().sub(a)
  const lengthSq = d.lengthSq()
  const t = lengthSq > 0 ? clamp(p.clone().sub(a).dot(d) / lengthSq) : 0
  const x = p.x - (a.x + d.x * t)
  const y = p.y - (a.y + d.y * t)
  const z = p.z - (a.z + d.z * t)
  return x * x + y * y + z * z
}

export function segmentDistanceSq(
  p1: Vector3,
  q1: Vector3,
  p2: Vector3,
  q2: Vector3,
) {
  const d1x = q1.x - p1.x,
    d1y = q1.y - p1.y,
    d1z = q1.z - p1.z
  const d2x = q2.x - p2.x,
    d2y = q2.y - p2.y,
    d2z = q2.z - p2.z
  const rx = p1.x - p2.x,
    ry = p1.y - p2.y,
    rz = p1.z - p2.z
  const a = d1x * d1x + d1y * d1y + d1z * d1z
  const e = d2x * d2x + d2y * d2y + d2z * d2z
  const f = d2x * rx + d2y * ry + d2z * rz
  if (a === 0 && e === 0) return rx * rx + ry * ry + rz * rz
  const parallel = (value: number) => {
    const dx = p1.x - (p2.x + d2x * value)
    const dy = p1.y - (p2.y + d2y * value)
    const dz = p1.z - (p2.z + d2z * value)
    return dx * dx + dy * dy + dz * dz
  }
  if (a === 0) return parallel(clamp(f / e))
  const c = d1x * rx + d1y * ry + d1z * rz
  if (e === 0) {
    const s = clamp(-c / a)
    const dx = p1.x + d1x * s - p2.x
    const dy = p1.y + d1y * s - p2.y
    const dz = p1.z + d1z * s - p2.z
    return dx * dx + dy * dy + dz * dz
  }
  const b = d1x * d2x + d1y * d2y + d1z * d2z
  const denom = a * e - b * b
  if (denom <= Math.abs(a * e) * 1e-14)
    return Math.min(
      pointSegmentDistanceSq(p1, p2, q2),
      pointSegmentDistanceSq(q1, p2, q2),
      pointSegmentDistanceSq(p2, p1, q1),
      pointSegmentDistanceSq(q2, p1, q1),
    )
  let s = clamp((b * f - c * e) / denom)
  let t = (b * s + f) / e
  if (t < 0) {
    t = 0
    s = clamp(-c / a)
  } else if (t > 1) {
    t = 1
    s = clamp((b - c) / a)
  }
  const dx = p1.x + d1x * s - (p2.x + d2x * t)
  const dy = p1.y + d1y * s - (p2.y + d2y * t)
  const dz = p1.z + d1z * s - (p2.z + d2z * t)
  return dx * dx + dy * dy + dz * dz
}
