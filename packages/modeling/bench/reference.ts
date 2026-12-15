// Fixture-scoped comparison backend, never imported by Workbench. Both paths
// consume the editor's document types and validation, and return owned buffers.
import {ShapeUtils, Vector2} from 'three'
import {
  fits,
  validPoints,
  validSize,
  type Solid,
} from '../../workbench/src/scene/modeling/document'
import type {Packet} from '../../workbench/src/scene/modeling/kernel'

type P = [number, number]
const f = Math.fround
const turn = ([x, y]: P, b: P, c: P) =>
  (b[0] - x) * (c[1] - y) - (b[1] - y) * (c[0] - x)

export function reference({shape, size}: Solid): Packet {
  if (
    shape.kind === 'mesh' ||
    !validSize(size) ||
    shape.effects?.length ||
    shape.bevel
  )
    throw Error('unsupported')
  const floor = shape.kind === 'profile'
  const {width, height, depth} = size
  const low = floor ? 0 : -depth / 2
  const high = floor ? height : depth / 2
  const pos: number[] = [],
    normals: number[] = [],
    uv: number[] = [],
    index: number[] = [],
    faces: number[] = [],
    edges: number[] = []
  function vector(out: number[], x: number, y: number, z: number) {
    if (floor) out.push(x, z, -y)
    else out.push(x, y, z)
  }
  function caps(points: P[], triangles: number[][]) {
    for (const top of [false, true]) {
      const start = pos.length / 3
      for (const [x, y] of points) {
        vector(pos, x, y, top ? high : low)
        vector(normals, 0, 0, top ? 1 : -1)
        uv.push(x, y)
      }
      for (const [a, b, c] of triangles) {
        index.push(start + a, start + (top ? b : c), start + (top ? c : b))
        faces.push((floor ? 4 : 0) + Number(!top))
      }
    }
  }
  function side([x, y]: P, [u, v]: P, id: number, corner = true) {
    const i = pos.length / 3,
      len = Math.hypot(u - x, v - y)
    vector(pos, x, y, low)
    vector(pos, u, v, low)
    vector(pos, u, v, high)
    vector(pos, x, y, high)
    for (let k = 0; k < 4; k++) vector(normals, (v - y) / len, (x - u) / len, 0)
    uv.push(0, 0, len, 0, len, high - low, 0, high - low)
    index.push(i, i + 1, i + 2, i, i + 2, i + 3)
    faces.push(id, id)
    edges.push(i, i + 1, i + 2, i + 3)
    if (corner) edges.push(i, i + 3)
  }
  if (shape.kind === 'profile') {
    if (!validPoints(shape.points)) throw Error('invalid points')
    const p = shape.points.map(({x, z}): P => [f(x), -f(z)])
    const n = p.length
    for (let i = 0; i < n; i++) {
      const a = p[i],
        b = p[(i + 1) % n]
      if (Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.0009999)
        throw Error('short edge')
      for (let j = i + 2; j < n; j++) {
        if (i === 0 && j === n - 1) continue
        const c = p[j],
          d = p[(j + 1) % n]
        if (
          turn(a, b, c) * turn(a, b, d) <= 0 &&
          turn(c, d, a) * turn(c, d, b) <= 0 &&
          [0, 1].every(
            (k) =>
              Math.max(a[k], b[k]) >= Math.min(c[k], d[k]) &&
              Math.max(c[k], d[k]) >= Math.min(a[k], b[k]),
          )
        )
          throw Object.assign(Error('crossing'), {crossing: [i, j]})
      }
    }
    const contour = p.map(([x, y]) => new Vector2(x, y))
    const tris = ShapeUtils.triangulateShape(contour, [])
    if (tris.length !== n - 2) throw Error('invalid triangulation')
    caps(p, tris)
    const clockwise = ShapeUtils.isClockWise(contour)
    for (let i = 0; i < n; i++) {
      const start = clockwise ? (i + 1) % n : i
      const step = clockwise ? -1 : 1
      const a = p[start],
        b = p[(start + step + n) % n]
      side(a, b, 512 + i, turn(p[(start - step + n) % n], a, b) !== 0)
    }
  } else {
    const cuts = shape.openings ?? []
    if (!fits(size, cuts) || !cuts.length) throw Error('invalid wall')
    const left = f(-width / 2),
      right = -left,
      h = f(height)
    // Index all boundary vertices before meshing. Each solid strip cell
    // uses two fans meeting on a diagonal, unlike the WASM zipper.
    const levels = new Map<number, number[]>([
      [left, []],
      [right, []],
    ])
    const holes = cuts
      .filter((c) => c.enabled)
      .map((c, i) => {
        const a = f(c.centerX - c.width / 2),
          b = f(c.centerX + c.width / 2)
        const y = f(c.bottom),
          t = f(c.bottom + c.height),
          id = 6 + 4 * i
        for (const x of [a, b]) {
          if (!levels.has(x)) levels.set(x, [])
          levels.get(x)!.push(y, t)
        }
        side([a, y], [a, t], id)
        side([b, t], [b, y], id + 1)
        return {a, b, y, t, id}
      })
      .sort((a, b) => a.y - b.y)
    side([left, h], [left, 0], 3)
    side([right, 0], [right, h], 2)
    const xs = [...levels.keys()].sort((a, b) => a - b)
    for (const ys of levels.values()) ys.sort((a, b) => a - b)
    for (let k = 1; k < xs.length; k++) {
      const a = xs[k - 1],
        b = xs[k]
      let y = 0
      const cell = (t: number) => {
        const boundary = (x: number) =>
          [y, ...levels.get(x)!.filter((z) => z > y && z < t), t].map(
            (v): P => [x, v],
          )
        const l = boundary(a),
          r = boundary(b),
          n = l.length
        const tris: number[][] = []
        for (let j = 1; j < n; j++) tris.push([j - 1, n, j])
        for (let j = 1; j < r.length; j++) tris.push([n - 1, n + j - 1, n + j])
        caps(l.concat(r), tris)
      }
      side([b, h], [a, h], 4, b === right)
      const active = holes.filter((o) => o.a <= a && o.b >= b)
      if (active[0]?.y !== 0)
        side(
          [a, 0],
          [b, 0],
          5,
          a === left || holes.some((o) => o.b === a && o.y === 0),
        )
      for (const hole of active) {
        if (hole.y > 0) {
          cell(hole.y)
          side([b, hole.y], [a, hole.y], hole.id + 3, b === hole.b)
        }
        side([a, hole.t], [b, hole.t], hole.id + 2, a === hole.a)
        y = hole.t
      }
      cell(h)
    }
  }
  const data = new ArrayBuffer(
    4 *
      (pos.length +
        normals.length +
        uv.length +
        index.length +
        faces.length +
        edges.length),
  )
  let offset = 0
  function pack<T extends Float32Array | Uint32Array>(
    ctor: new (data: ArrayBuffer, offset: number, count: number) => T,
    values: number[],
  ) {
    const out = new ctor(data, offset, values.length)
    out.set(values)
    offset += out.byteLength
    return out
  }
  const packet = {
    positions: pack(Float32Array, pos),
    normals: pack(Float32Array, normals),
    uv: pack(Float32Array, uv),
    indices: pack(Uint32Array, index),
    triangleToFace: pack(Uint32Array, faces),
    edgeEndpoints: pack(Uint32Array, edges),
  }
  const maxFace = floor
    ? 512 + (shape.kind === 'profile' ? shape.points.length : 0)
    : 6 + 4 * (shape.kind === 'box' ? shape.openings!.length : 0)
  if (
    !packet.positions.every(Number.isFinite) ||
    !packet.normals.every(Number.isFinite) ||
    !packet.uv.every(Number.isFinite) ||
    packet.indices.some((i) => i >= pos.length / 3) ||
    packet.edgeEndpoints.some((i) => i >= pos.length / 3) ||
    packet.triangleToFace.some((i) => i >= maxFace)
  )
    throw Error('invalid buffers')
  return packet
}
