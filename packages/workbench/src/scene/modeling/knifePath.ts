import {Matrix4, Vector2, Vector3, Vector4, type Camera} from 'three'
import type {Packet} from './kernel'
import {maxEffects} from './document'

type Vertex = {
  screen: Vector2
  local: Vector3
  z: number
  w: number
}
type Face = {
  owner: number
  vertices: Vertex[]
  contains: (p: Vector2) => boolean
  weights: (p: Vector2) => number[]
}

export type KnifePoint = Pick<Vertex, 'screen' | 'local'>

const epsilon = 1e-9
const near = (a: Vector3, b: Vector3) =>
  a.distanceTo(b) < 1e-8 * Math.max(1, a.length(), b.length())

function hit(face: Face, p: Vector2) {
  if (!face.contains(p)) return
  const weights = face.weights(p)
  if (weights.some((x) => x < -epsilon)) return
  const local = new Vector3()
  let sum = 0
  let z = 0
  // Screen barycentrics interpolate NDC depth linearly. Interpolate local
  // positions with reciprocal w so folded faces also meet in perspective.
  face.vertices.forEach((v, i) => {
    const weight = weights[i] / v.w
    local.addScaledVector(v.local, weight)
    sum += weight
    z += weights[i] * v.z
  })
  if (z >= -1 && z <= 1) return {screen: p, local: local.divideScalar(sum), z}
}

function visible(faces: Iterable<Face>, p: Vector2) {
  let best: ReturnType<typeof hit>
  let front: Face | undefined
  for (const face of faces) {
    const candidate = hit(face, p)
    if (candidate && (!best || candidate.z < best.z)) {
      best = candidate
      front = face
    }
  }
  if (best && front) return {...best, front}
}

// Snapshot once on entry. Previews replace the live geometry and must never
// become the picking surface for the next point of the same stroke.
export function knifeSurface(
  {
    positions,
    indices,
    edgeEndpoints,
  }: Pick<Packet, 'positions' | 'indices' | 'edgeEndpoints'>,
  camera: Camera,
  world: Matrix4,
  {width, height}: {width: number; height: number},
  owner = 0,
) {
  const matrix = new Matrix4()
    .multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
    .multiply(world)
  const vertices: Vertex[] = []
  for (let i = 0; i < positions.length; i += 3) {
    const local = new Vector3().fromArray(positions, i)
    const {x, y, z, w} = new Vector4(local.x, local.y, local.z, 1).applyMatrix4(
      matrix,
    )
    vertices.push({
      screen: new Vector2(
        ((1 + x / w) * width) / 2,
        ((1 - y / w) * height) / 2,
      ),
      local,
      z: z / w,
      w,
    })
  }
  const faces: Face[] = []
  for (let i = 0; i < indices.length; i += 3) {
    const tri = [
      vertices[indices[i]],
      vertices[indices[i + 1]],
      vertices[indices[i + 2]],
    ]
    if (tri.some((v) => v.w <= 0)) continue
    const [a, b, c] = tri.map((v) => v.screen)
    const u = b.clone().sub(a)
    const v = c.clone().sub(a)
    const area = u.cross(v)
    if (Math.abs(area) < epsilon) continue
    const xmin = Math.min(a.x, b.x, c.x) - epsilon,
      xmax = Math.max(a.x, b.x, c.x) + epsilon,
      ymin = Math.min(a.y, b.y, c.y) - epsilon,
      ymax = Math.max(a.y, b.y, c.y) + epsilon
    faces.push({
      owner,
      vertices: tri,
      contains: (p) => p.x >= xmin && p.x <= xmax && p.y >= ymin && p.y <= ymax,
      weights(p) {
        const dx = p.x - a.x,
          dy = p.y - a.y
        const y = (dx * v.y - dy * v.x) / area
        const z = (dy * u.x - dx * u.y) / area
        return [1 - y - z, y, z]
      },
    })
  }

  function snapEdge(p: Vector2, snap: number, scene: Face[]) {
    // Snap to authored vertices/edges only. Check occlusion at the proposed
    // point, including on silhouette edges just outside the cursor ray.
    let best = snap * snap
    let target: KnifePoint | undefined
    for (let i = 0; i < edgeEndpoints.length; i += 2) {
      const a = vertices[edgeEndpoints[i]],
        b = vertices[edgeEndpoints[i + 1]]
      if (
        a.w <= 0 ||
        b.w <= 0 ||
        p.x < Math.min(a.screen.x, b.screen.x) - snap ||
        p.x > Math.max(a.screen.x, b.screen.x) + snap ||
        p.y < Math.min(a.screen.y, b.screen.y) - snap ||
        p.y > Math.max(a.screen.y, b.screen.y) + snap
      )
        continue
      const d = b.screen.clone().sub(a.screen)
      const t =
        a.screen.distanceToSquared(p) <= snap * snap
          ? 0
          : b.screen.distanceToSquared(p) <= snap * snap
            ? 1
            : Math.max(
                0,
                Math.min(1, p.clone().sub(a.screen).dot(d) / d.lengthSq()),
              )
      const screen = a.screen.clone().lerp(b.screen, t)
      const distance = screen.distanceToSquared(p)
      if (!(distance < best)) continue
      const z = a.z + (b.z - a.z) * t
      const front = visible(scene, screen)
      if (!front || z > front.z + epsilon) continue
      best = distance
      target = {screen, local: front.local}
    }
    return target
  }

  function pick(p: Vector2, snap = 6): KnifePoint | undefined {
    return snapEdge(p, snap, faces) ?? visible(faces, p)
  }

  function segment(a: KnifePoint, b: KnifePoint): Vector3[] | undefined {
    if (near(a.local, b.local)) return
    const paths = trace(faces, a.screen, b.screen, false)
    if (!paths || paths.length !== 1) return
    const points = paths[0].points
    if (near(points[0], a.local) && near(points.at(-1)!, b.local))
      return [...points.slice(1, -1), b.local]
  }
  return {pick, segment, faces, snapEdge}
}

export type KnifeSpan = {owner: number; points: Vector3[]}

type Interval = {lo: number; hi: number; face: Face}

// In through mode each clipped triangle contributes its own span. Join
// across folds only at the same point in both screen and local coordinates.
// This keeps back faces separate even when they project onto a front face.
function layers(intervals: Interval[], at: (t: number) => Vector2) {
  const paths: KnifeSpan[] = []
  const runs = new Map<number, {end: number; points: Vector3[]}[]>()
  for (const {lo, hi, face} of intervals) {
    const entry = hit(face, at(lo))
    const exit = hit(face, at(hi))
    if (!entry || !exit) return
    const {owner} = face
    let group = runs.get(owner)
    if (!group) runs.set(owner, (group = []))
    // A stroke along a triangulation diagonal hits both incident faces.
    if (
      group.some(
        ({end, points}) =>
          Math.abs(end - hi) < epsilon &&
          near(points.at(-2)!, entry.local) &&
          near(points.at(-1)!, exit.local),
      )
    )
      continue
    const run = group.find(
      ({end, points}) =>
        Math.abs(end - lo) < epsilon && near(points.at(-1)!, entry.local),
    )
    if (run) {
      run.end = hi
      run.points.push(exit.local)
    } else {
      if (group.length >= maxEffects) return
      const points = [entry.local, exit.local]
      group.push({end: hi, points})
      paths.push({owner, points})
    }
  }
  return paths
}

// Sweep all selected triangles together. Each visible run stays in its own
// local coordinates, even when adjacent objects share a screen-space edge.
function trace(
  faces: Face[],
  a: Vector2,
  b: Vector2,
  multi: boolean,
  through = false,
) {
  const intervals: Interval[] = []
  for (const face of faces) {
    const start = face.weights(a),
      end = face.weights(b)
    let lo = 0,
      hi = 1
    for (let j = 0; j < 3; j++) {
      const x = start[j],
        y = end[j]
      if (x < -epsilon && y < -epsilon) {
        hi = 0
        break
      }
      if (x < -epsilon) lo = Math.max(lo, x / (x - y))
      if (y < -epsilon) hi = Math.min(hi, x / (x - y))
    }
    if (hi - lo > epsilon) {
      intervals.push({lo, hi, face})
    }
  }
  const at = (t: number) => a.clone().lerp(b, t)
  if (through)
    return layers(
      intervals.sort((x, y) => x.lo - y.lo),
      at,
    )
  const events = intervals.flatMap(({lo, hi, face}) => [
    {t: lo, face, entering: true},
    {t: hi, face, entering: false},
  ])
  events.sort((x, y) => x.t - y.t)
  const active = new Set<Face>()
  const paths: KnifeSpan[] = []
  let last = 0
  let current: Face | undefined
  for (const {t, face, entering} of events) {
    // Intersecting objects can exchange depth order *inside* a projected
    // triangle interval. NDC depths are linear, so advance only to the
    // first crossing with a surface that is closer at the far end.
    while (t - last > epsilon) {
      const start = at(last),
        end = at(t)
      const front = visible(
        active,
        at(multi ? last + epsilon / 2 : (last + t) / 2),
      )?.front
      if (!front) {
        current = undefined
        break
      }
      const entry = hit(front, start)
      const exit = hit(front, end)
      if (!entry || !exit) return
      let fraction = 1
      for (const other of active) {
        if (other.owner === front.owner) continue
        const next = hit(other, end)
        if (!next || next.z >= exit.z) continue
        const first = hit(other, start)
        if (!first) return
        const dz = first.z - entry.z
        const crossing = dz / (dz + exit.z - next.z)
        if (dz > 0 && crossing * (t - last) > epsilon)
          fraction = Math.min(fraction, crossing)
      }
      const until = fraction === 1 ? t : last + fraction * (t - last)
      const target = fraction === 1 ? exit : hit(front, at(until))
      if (!target) return
      const path = paths.at(-1)
      if (
        path &&
        current?.owner === front.owner &&
        near(path.points.at(-1)!, entry.local)
      ) {
        if (current === front) path.points.pop()
        path.points.push(target.local)
      } else
        paths.push({owner: front.owner, points: [entry.local, target.local]})
      current = front
      last = until
    }
    if (entering) active.add(face)
    else active.delete(face)
    last = t
  }
  return paths
}

export function knifeScene(surfaces: ReturnType<typeof knifeSurface>[]) {
  const faces = surfaces.flatMap((s) => s.faces)
  return {
    pick(p: Vector2, through = false) {
      if (!through && surfaces.length === 1) return surfaces[0].pick(p)?.screen
      // Multi-object strokes may begin or end in the gap between solids.
      let best = p
      let snap = 6
      for (const surface of surfaces) {
        const point = surface.snapEdge(p, snap, faces)
        if (point) {
          best = point.screen
          snap = p.distanceTo(best)
        }
      }
      return best
    },
    segment(a: Vector2, b: Vector2, through = false) {
      if (a.distanceToSquared(b) < epsilon) return
      if (through) return trace(faces, a, b, true, true)
      if (surfaces.length === 1) {
        const surface = surfaces[0]
        const start = surface.pick(a, 0),
          end = surface.pick(b, 0)
        if (!start || !end) return
        const path = surface.segment(start, end)
        return path && [{owner: 0, points: [start.local, ...path]}]
      }
      return trace(faces, a, b, true)
    },
  }
}

export function knifePaths(segments: KnifeSpan[][]) {
  const paths: KnifeSpan[] = []
  let previous: KnifeSpan[] = []
  for (const segment of segments) {
    const next: KnifeSpan[] = []
    for (const {owner, points} of segment) {
      const index = previous.findIndex(
        (p) => p.owner === owner && near(p.points.at(-1)!, points[0]),
      )
      if (index >= 0) {
        const [run] = previous.splice(index, 1)
        run.points.push(...points.slice(1))
        next.push(run)
      } else {
        const run = {owner, points: [...points]}
        paths.push(run)
        next.push(run)
      }
    }
    previous = next
  }
  return paths
}
