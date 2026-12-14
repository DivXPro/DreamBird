import {Matrix4, Vector2, Vector3, Vector4, type Camera} from 'three'
import type {Packet} from './kernel'

type Vertex = {
  screen: Vector2
  local: Vector3
  z: number
  w: number
}
type Face = {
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

  function pick(p: Vector2, snap = 6): KnifePoint | undefined {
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
      const front = visible(faces, screen)
      if (!front || z > front.z + epsilon) continue
      best = distance
      target = {screen, local: front.local}
    }
    return target ?? visible(faces, p)
  }

  function segment(a: KnifePoint, b: KnifePoint): Vector3[] | undefined {
    if (near(a.local, b.local)) return
    // Clip the stroke against each projected triangle and sweep the ordered
    // intervals. A gap or a depth jump must not cut through a hidden surface.
    const events: {t: number; face: Face; entering: boolean}[] = []
    for (const face of faces) {
      const start = face.weights(a.screen),
        end = face.weights(b.screen)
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
        events.push(
          {t: lo, face, entering: true},
          {t: hi, face, entering: false},
        )
      }
    }
    events.sort((x, y) => x.t - y.t)
    const at = (t: number) => a.screen.clone().lerp(b.screen, t)
    const active = new Set<Face>()
    const points: Vector3[] = []
    let last = 0
    let prev = a.local
    let current: Face | undefined
    for (const {t, face, entering} of events) {
      if (t - last > epsilon) {
        const front = visible(active, at((last + t) / 2))?.front
        if (!front) return
        if (front !== current) {
          const entry = hit(front, at(last))
          if (!entry || !near(entry.local, prev)) return
          if (current) points.push(prev)
          current = front
        }
        const exit = hit(front, at(t))
        if (!exit) return
        prev = exit.local
      }
      if (entering) active.add(face)
      else active.delete(face)
      last = t
    }
    if (last >= 1 - epsilon && near(prev, b.local)) return [...points, b.local]
  }
  return {pick, segment}
}
