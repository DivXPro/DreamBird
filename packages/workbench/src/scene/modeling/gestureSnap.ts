import {
  Mesh,
  Scene,
  Raycaster,
  Vector2,
  Vector3,
  type Camera,
  type Matrix4,
  type Object3D,
} from 'three'
import type {Packet} from './kernel'
import {bindMesh} from './mesh'
import {snapPoint} from '../viewportSnap'
import type {ViewportSettings} from '../viewportSettings'

// The preview replaces buffer contents. Keep the source geometry frozen,
// excluding the selected corners and any features that will move with them.
export function gestureTargets(
  kind: ViewportSettings['snapTarget'],
  mesh: Mesh,
  matrix: Matrix4,
  packet: Packet,
  anchors: number[],
  project: (v: Vector3) => Vector2,
  camera: Camera,
  canvas: HTMLCanvasElement,
  selected?: ReadonlySet<number>,
) {
  const targets = new Map<string, {point: Vector3; screen: Vector2}>()
  const inverse = matrix.clone().invert()
  let root: Object3D = mesh
  while (root.parent) root = root.parent
  const scene = (root as Scene).isScene ? (root as Scene) : undefined
  const frozen = kind === 'edge' || kind === 'face' ? new Scene() : undefined
  const excluded: Mesh[] = []
  const wires: [Vector3, Vector3][] = []
  // Snap once in the primary gesture's frame. Every participant contributes
  // its stationary features, never the live mesh replaced during preview.
  function addSource(
    sourceMesh: Mesh,
    world: Matrix4,
    sourcePacket: Packet,
    anchors: number[],
    selected?: ReadonlySet<number>,
  ) {
    if (kind === 'increment') return
    excluded.push(sourceMesh)
    if (!sourceMesh.layers.test(camera.layers)) return
    for (let node: Object3D | null = sourceMesh; node; node = node.parent)
      if (!node.visible) return
    const toPrimary =
      sourceMesh === mesh ? undefined : inverse.clone().multiply(world)
    const skip = new Set<string>()
    for (let i = 0; i < anchors.length; i += 3)
      skip.add(anchors.slice(i, i + 3).join())
    const {positions, edgeEndpoints, indices, vertexIds} = sourcePacket
    const point = (i: number) => new Vector3().fromArray(positions, 3 * i)
    const free = (i: number) =>
      selected && vertexIds
        ? !selected.has(vertexIds[i])
        : !skip.has(point(i).toArray().join())
    if (kind === 'vertex') {
      const add = (i: number) => {
        if (!free(i)) return
        const p = point(i)
        if (toPrimary) p.applyMatrix4(toPrimary)
        const key = p.toArray().join()
        if (!targets.has(key)) targets.set(key, {point: p, screen: project(p)})
      }
      edgeEndpoints.forEach(add)
      sourcePacket.wires?.isolated.forEach(add)
    } else if (frozen) {
      const edges: number[] = [],
        triangles: number[] = []
      // Loose edges have no triangles for the surface raycast.
      const firstWire =
        edgeEndpoints.length - 2 * (sourcePacket.wires?.edges ?? 0)
      for (let i = 0; i < edgeEndpoints.length; i += 2) {
        const a = edgeEndpoints[i],
          b = edgeEndpoints[i + 1]
        if (!free(a) || !free(b)) continue
        if (kind === 'edge' && i >= firstWire)
          wires.push([
            point(a).applyMatrix4(world),
            point(b).applyMatrix4(world),
          ])
        else edges.push(a, b)
      }
      // The rendered triangles of a deforming polygon are one face. Even
      // triangles away from the moving corner can be retriangulated.
      const moving = new Set<number>()
      if (kind === 'face')
        indices.forEach((v, i) => {
          if (!free(v))
            moving.add(sourcePacket.triangleToFace[Math.floor(i / 3)])
        })
      for (let i = 0; i < indices.length; i += 3)
        if (!moving.has(sourcePacket.triangleToFace[i / 3]))
          triangles.push(indices[i], indices[i + 1], indices[i + 2])
      if (!triangles.length) return
      const source = new Mesh()
      bindMesh(source, {
        ...sourcePacket,
        // The frozen target has filtered edges and needs no draw layers.
        wires: undefined,
        edgeEndpoints: new Uint32Array(edges),
        indices: new Uint32Array(triangles),
      })
      source.matrixAutoUpdate = false
      source.matrix.copy(world)
      source.layers.mask = sourceMesh.layers.mask
      frozen.add(source)
      source.updateMatrixWorld(true)
    }
  }
  addSource(mesh, matrix, packet, anchors, selected)
  function surface(cursor: Vector2) {
    if (kind === 'increment') return
    const rect = canvas.getBoundingClientRect()
    const options: Vector3[] = []
    for (const source of [scene, frozen]) {
      if (!source) continue
      const p = snapPoint(
        source,
        camera,
        canvas,
        rect.left + cursor.x,
        rect.top + cursor.y,
        kind,
        excluded,
      )
      if (p) options.push(p)
    }
    if (wires.length && rect.width && rect.height) {
      const ray = new Raycaster()
      ray.setFromCamera(
        new Vector2(
          (2 * cursor.x) / rect.width - 1,
          1 - (2 * cursor.y) / rect.height,
        ),
        camera,
      )
      const candidate = new Vector3()
      let best = 10
      let closest: Vector3 | undefined
      for (const [a, b] of wires) {
        ray.ray.distanceSqToSegment(a, b, undefined, candidate)
        const depth = candidate.clone().project(camera).z
        if (depth < -1 || depth > 1) continue
        const distance = project(
          candidate.clone().applyMatrix4(inverse),
        ).distanceTo(cursor)
        if (distance < best) {
          best = distance
          closest = candidate.clone()
        }
      }
      if (closest) options.push(closest)
    }
    options.sort(
      (a, b) => a.clone().project(camera).z - b.clone().project(camera).z,
    )
    return options[0]?.applyMatrix4(inverse)
  }
  return {targets, surface, addSource}
}
