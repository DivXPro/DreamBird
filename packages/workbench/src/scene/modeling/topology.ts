import {maxTriangles} from './limits'
import {Matrix4, Vector3, type Mesh, type Scene} from 'three'
import {topologyOf} from './mesh'
import type {Shape, Effect} from './document'
import {InvalidGeometry} from './kernel'

// Scope tool bodies to the mounted scene. Persist a frozen triangle stream,
// never a pointer to an object that might be animated or deleted later.
type Body = {
  mesh: Mesh
  key: string
  id: string
  ready: () => boolean
  shape: () => Shape
}
const scenes = new WeakMap<Scene, Map<Mesh, Body>>()
export function registerBody(scene: Scene, body: Body) {
  let bodies = scenes.get(scene)
  if (!bodies) scenes.set(scene, (bodies = new Map()))
  const set = bodies
  set.set(body.mesh, body)
  return () => {
    set.delete(body.mesh)
  }
}
export function operands(scene: Scene, mesh: Mesh, includePending = false) {
  return Array.from(scenes.get(scene)?.values() ?? []).filter(
    (b) => b.mesh !== mesh && (includePending || b.ready()),
  )
}
export type Constraint = Extract<Effect, {kind: 'constraint'}>
type Linked = Extract<Effect, {kind: 'constraint' | 'boolean'}> & {
  source: string
}
export function isDependency(e: Effect): e is Linked {
  return (
    e.enabled && (e.kind === 'constraint' || e.kind === 'boolean') && !!e.source
  )
}
export function hasLinks(shape: Shape) {
  return !!shape.effects?.some(isDependency)
}

// A link never mutates the saved fallback. A cheap transform/epoch stamp
// avoids copying triangle streams until an input actually changes.
export function resolveLinks(
  scene: Scene,
  target: Mesh,
  shape: Shape,
  materialize: boolean,
) {
  if (!hasLinks(shape)) return {shape, stamp: '', missing: false}
  const bodies = Array.from(scenes.get(scene)?.values() ?? [])
  const byId = new Map(bodies.map((b) => [b.id, b]))
  const visited = new Set<Mesh>()
  const active = new Set<Mesh>()
  function visit(mesh: Mesh, doc: Shape) {
    if (active.has(mesh)) throw new InvalidGeometry()
    if (visited.has(mesh)) return
    active.add(mesh)
    for (const e of doc.effects ?? []) {
      if (!isDependency(e)) continue
      const source = byId.get(e.source)
      if (source) visit(source.mesh, source.shape())
    }
    active.delete(mesh)
    visited.add(mesh)
  }
  visit(target, shape)
  let missing = false
  const stamp: string[] = []
  const effects = shape.effects!.map((e) => {
    if (!isDependency(e)) return e
    const body = byId.get(e.source)
    if (!body) {
      missing = true
      stamp.push('missing')
      return e
    }
    if (!body.ready()) throw new InvalidGeometry()
    const matrix = relativeMatrix(target, body.mesh, shape)
    stamp.push(
      [
        body.mesh.uuid,
        topologyOf(body.mesh.geometry)?.epoch,
        ...matrix.elements,
      ].join(),
    )
    if (!materialize) return e
    if (e.kind === 'constraint')
      return {...e, bounds: relativeBounds(target, body.mesh, matrix)}
    const triangles = snapshot(target, body.mesh, matrix)
    if (!triangles) throw new InvalidGeometry()
    return {...e, triangles}
  })
  return {
    shape: materialize ? {...shape, effects} : shape,
    stamp: stamp.join('|'),
    missing,
  }
}
export type ResolveLinks = (
  shape: Shape,
  materialize: boolean,
) => ReturnType<typeof resolveLinks>

function relativeMatrix(target: Mesh, tool: Mesh, shape?: Shape) {
  target.updateWorldMatrix(true, false)
  tool.updateWorldMatrix(true, false)
  const world = target.matrixWorld.clone()
  if (shape && target.parent) {
    const {x, y, z} = shape.offset ?? {x: 0, y: 0, z: 0}
    world
      .copy(target.parent.matrixWorld)
      .multiply(new Matrix4().makeTranslation(x, y, z))
  }
  return world.invert().multiply(tool.matrixWorld)
}

// Transform actual vertices before taking extrema, including for rotated
// tools whose transformed local bounding box would leave a false gap.
export function relativeBounds(
  target: Mesh,
  tool: Mesh,
  matrix = relativeMatrix(target, tool),
): Constraint['bounds'] {
  const position = tool.geometry.getAttribute('position')
  if (target === tool || !position?.count || !matrix.determinant())
    throw new InvalidGeometry()
  const min = new Vector3(Infinity, Infinity, Infinity),
    max = new Vector3(-Infinity, -Infinity, -Infinity),
    p = new Vector3()
  for (let i = 0; i < position.count; i++) {
    p.fromBufferAttribute(position, i).applyMatrix4(matrix)
    min.min(p)
    max.max(p)
  }
  const bounds: Constraint['bounds'] = [
    min.x,
    min.y,
    min.z,
    max.x,
    max.y,
    max.z,
  ]
  if (!bounds.every(Number.isFinite)) throw new InvalidGeometry()
  return bounds
}
export function snapshot(
  target: Mesh,
  tool: Mesh,
  matrix = relativeMatrix(target, tool),
) {
  if (target === tool || !tool.geometry.index || !topologyOf(tool.geometry))
    return
  const det = matrix.determinant()
  if (!Number.isFinite(det) || !det) return
  const topology = topologyOf(tool.geometry)!
  if (
    topology.wires ||
    (topology.editable && !topology.editable.diagnostics.solid)
  )
    return
  const index = topology.indices
  const position = tool.geometry.getAttribute('position')
  if (index.length > maxTriangles * 3) return
  const triangles: number[] = []
  const p = new Vector3()
  for (let i = 0; i < index.length; i += 3) {
    for (const j of det < 0 ? [0, 2, 1] : [0, 1, 2]) {
      p.fromBufferAttribute(position, index[i + j]).applyMatrix4(matrix)
      triangles.push(Math.fround(p.x), Math.fround(p.y), Math.fround(p.z))
    }
  }
  return triangles
}
export type Mode = 'vertex' | 'edge' | 'face'
// Resolve welded anchors from the selected planar region, not from its
// triangulation diagonals. A split normal or UV seam is still one vertex.
export function anchorsAt(mesh: Mesh, role: number, hit: Vector3, mode: Mode) {
  const g = mesh.geometry,
    topology = topologyOf(g)
  if (!topology || !g.index) return
  const attr = g.getAttribute('position')
  const vertex = (i: number) => new Vector3().fromBufferAttribute(attr, i)
  const points = new Map<string, Vector3>()
  topology.triangleToFace.forEach((id, i) => {
    if (id !== role) return
    for (let j = 0; j < 3; j++) {
      const p = vertex(topology.indices[i * 3 + j])
      points.set(p.toArray().join(), p)
    }
  })
  if (mode === 'face')
    return Array.from(points.values()).flatMap((p) => p.toArray())
  let closest = Infinity,
    anchors: number[] | undefined
  const edges = topology.edgeEndpoints
  const check = (distance: number, a: Vector3, b?: Vector3) => {
    if (distance >= closest) return
    closest = distance
    anchors = b ? [...a.toArray(), ...b.toArray()] : a.toArray()
  }
  // Wire edges never bound the hit surface, even when projected onto it.
  const end = edges.length - 2 * (topology.wires?.edges ?? 0)
  for (let i = 0; i < end; i += 2) {
    const a = vertex(edges[i]),
      b = vertex(edges[i + 1])
    if (!points.has(a.toArray().join()) || !points.has(b.toArray().join()))
      continue
    if (mode === 'vertex') {
      check(a.distanceToSquared(hit), a)
      check(b.distanceToSquared(hit), b)
    } else {
      const dir = b.clone().sub(a)
      const t = hit.clone().sub(a).dot(dir) / dir.lengthSq()
      check(
        a
          .clone()
          .addScaledVector(dir, Math.max(0, Math.min(1, t)))
          .distanceToSquared(hit),
        a,
        b,
      )
    }
  }
  return anchors
}
