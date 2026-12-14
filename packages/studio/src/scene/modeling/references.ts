import {profileXZ, type Dimensions, type Shape, type Effect} from './document'

type Vertices = Map<string, number[]>
type Repeat = Extract<Effect, {kind: 'mirror' | 'linearArray' | 'radialArray'}>

function baseVertices(shape: Shape, size: Dimensions) {
  const result = new Map<string, number[]>()
  const add = (key: string, x: number, y: number, z: number) =>
    result.set(key, [x, y, z].map(Math.fround))
  if (shape.kind === 'profile') {
    for (const p of shape.points) {
      add(p.id + ':0', p.x, 0, p.z)
      add(p.id + ':1', p.x, size.height, p.z)
    }
  } else {
    const corners = (
      id: string,
      x: number,
      y: number,
      w: number,
      h: number,
    ) => {
      for (let i = 0; i < 8; i++)
        add(
          id + ':' + i,
          x + (i & 1 ? w : -w) / 2,
          y + (i & 2 ? h : 0),
          (i & 4 ? size.depth : -size.depth) / 2,
        )
    }
    corners('box', 0, 0, size.width, size.height)
    for (const c of shape.openings ?? [])
      if (c.enabled) corners(c.id, c.centerX, c.bottom, c.width, c.height)
  }
  return result
}

function loft(
  shape: Shape,
  size: Dimensions,
  step: Extract<Effect, {kind: 'loft'}>,
) {
  const base = profileXZ(shape, size)
  const ids =
    shape.kind === 'profile'
      ? shape.points.map((p) => p.id + ':0')
      : ['box:0', 'box:1', 'box:5', 'box:4']
  const vertices: Vertices = new Map()
  // Levels have no persistent ids. A changed ring count invalidates the
  // correspondence. Explicit sections also depend on the footprint slot.
  const n = step.levels.length
  if (2 * ids.length * (n + 1) - 4 > 16384) return vertices
  for (let i = 0; i <= n; i++) {
    const level = step.levels[i - 1]
    const points = level?.points ?? base
    if (points.length !== base.length) return new Map<string, number[]>()
    ids.forEach((id, j) => {
      const x = points[j * 2],
        z = points[j * 2 + 1]
      const p = level
        ? [level.x + x * level.sx, level.y, level.z + z * level.sz]
        : [x, 0, z]
      const suffix = level?.points ? ':' + j : ''
      vertices.set(
        `${id}/${step.id}:loft:${i}:${n}${suffix}`,
        p.map(Math.fround),
      )
    })
  }
  return vertices
}

// Mirror patterns.rs, including the pivot and the f32 packet boundary at
// every step. Exact coordinates are needed for welded vertex lookups.
function repeat(input: Vertices, step: Repeat) {
  const vertices: Vertices = new Map()
  const axis = 'XYZ'.indexOf(step.axis)
  const count = step.kind === 'mirror' ? 2 : step.count
  const start = step.kind === 'mirror' && !step.keep ? 1 : 0
  if (input.size * (count - start) > 16384 * 3) return vertices
  const u = (axis + 1) % 3,
    v = (axis + 2) % 3
  for (let i = start; i < count; i++) {
    const angle =
      step.kind === 'radialArray' ? step.step * i * (Math.PI / 180) : 0
    const c = Math.cos(angle),
      s = Math.sin(angle)
    for (const [key, p] of input) {
      const q = [...p]
      if (i && step.kind === 'mirror') q[axis] += 2 * (step.offset - p[axis])
      if (i && step.kind === 'linearArray') q[axis] += i * step.spacing
      if (i && step.kind === 'radialArray') {
        // Pivot lies along Z for X rotations and along X otherwise.
        const pu = axis === 2 ? step.radius : 0
        const pv = step.radius - pu
        const x = p[u] - pu,
          y = p[v] - pv
        q[u] = pu + (x * c - y * s)
        q[v] = pv + (y * c + x * s)
        q[axis] = p[axis] * c + p[axis] * (1 - c)
      }
      vertices.set(`${key}/${step.id}:${step.kind}:${i}`, q.map(Math.fround))
    }
  }
  return vertices
}

function edit(
  input: Vertices,
  step: Extract<Effect, {kind: 'move' | 'rotate' | 'scale' | 'split'}>,
) {
  const vertices: Vertices = new Map()
  if (!step.refs || !step.refs.every((key) => input.has(key))) return vertices
  const selected = new Set(step.refs)
  const center = [0, 1, 2].map(
    (i) =>
      step.refs!.reduce((n, key) => n + input.get(key)![i], 0) / selected.size,
  )
  for (const [key, p] of input) {
    const q = [...p]
    if (selected.has(key)) {
      if (step.kind === 'move')
        p.forEach((x, i) => {
          q[i] = x + step.delta[i]
        })
      if (step.kind === 'scale')
        p.forEach((x, i) => {
          if (step.axis === 'XYZ' || step.axis === 'XYZ'[i])
            q[i] = center[i] + (x - center[i]) * step.factor
        })
      if (step.kind === 'rotate') {
        const axis = 'XYZ'.indexOf(step.axis)
        const u = (axis + 1) % 3,
          v = (axis + 2) % 3
        const a = step.angle * (Math.PI / 180)
        const x = p[u] - center[u],
          y = p[v] - center[v]
        q[u] = center[u] + (x * Math.cos(a) - y * Math.sin(a))
        q[v] = center[v] + (x * Math.sin(a) + y * Math.cos(a))
      }
    }
    vertices.set(`${key}/${step.id}:${step.kind}`, q.map(Math.fround))
  }
  if (step.kind === 'split' && selected.size === 2) {
    const [a, b] = [...selected].sort()
    const end = input.get(b)!
    vertices.set(
      `${a}/${step.id}:mid`,
      input.get(a)!.map((x, i) => Math.fround((x + end[i]) / 2)),
    )
  }
  return vertices
}

// Resolve only the prefix that produced the selected geometry. Unsupported
// topology edits break provenance and can only be picked by exact anchors.
export function constructionVertices(
  shape: Shape,
  size: Dimensions,
  before?: string,
) {
  const active = shape.effects?.filter((e) => e.enabled) ?? []
  const end =
    before === undefined
      ? active.length
      : active.findIndex((e) => e.id === before)
  if (end < 0 || (shape.bevel && !shape.bevelDisabled))
    return new Map<string, number[]>()
  let vertices = baseVertices(shape, size)
  for (let i = 0; i < end; i++) {
    const step = active[i]
    if (!vertices.size) return vertices
    if (step.kind === 'loft' && i === 0) vertices = loft(shape, size, step)
    else if (
      step.kind === 'mirror' ||
      step.kind === 'linearArray' ||
      step.kind === 'radialArray'
    )
      vertices = repeat(vertices, step)
    else if (
      step.kind === 'rotate' ||
      step.kind === 'scale' ||
      step.kind === 'move' ||
      step.kind === 'split'
    )
      vertices = edit(vertices, step)
    else return new Map<string, number[]>()
  }
  // Neither picking nor replay may choose one of two coincident origins.
  const positions = new Map<string, string>()
  for (const [key, p] of vertices) {
    const point = p.join()
    const other = positions.get(point)
    if (other) {
      vertices.delete(other)
      vertices.delete(key)
    } else positions.set(point, key)
  }
  return vertices
}

export function referenceSelection(
  shape: Shape,
  size: Dimensions,
  anchors: number[],
) {
  const index = new Map<string, string>()
  constructionVertices(shape, size).forEach((p, k) => index.set(p.join(), k))
  const refs: string[] = []
  for (let i = 0; i < anchors.length; i += 3) {
    const id = index.get(anchors.slice(i, i + 3).join())
    if (!id) return {anchors}
    refs.push(id)
  }
  return {anchors, refs}
}
