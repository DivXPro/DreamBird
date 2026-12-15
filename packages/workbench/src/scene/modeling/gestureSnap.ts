import {
  Mesh,
  Scene,
  Vector3,
  type Camera,
  type Matrix4,
  type Vector2,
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
  let frozen: Scene | undefined
  if (kind !== 'increment') {
    const skip = new Set<string>()
    for (let i = 0; i < anchors.length; i += 3)
      skip.add(anchors.slice(i, i + 3).join())
    const {positions, edgeEndpoints, indices} = packet
    const point = (i: number) => new Vector3().fromArray(positions, 3 * i)
    const free = (i: number) =>
      selected && packet.vertexIds
        ? !selected.has(packet.vertexIds[i])
        : !skip.has(point(i).toArray().join())
    if (kind === 'vertex') {
      const add = (i: number) => {
        const p = point(i)
        const key = p.toArray().join()
        if (free(i) && !targets.has(key))
          targets.set(key, {point: p, screen: project(p)})
      }
      edgeEndpoints.forEach(add)
      packet.wires?.isolated.forEach(add)
    } else {
      const edges: number[] = [],
        triangles: number[] = []
      for (let i = 0; i < edgeEndpoints.length; i += 2) {
        const a = edgeEndpoints[i],
          b = edgeEndpoints[i + 1]
        if (free(a) && free(b)) edges.push(a, b)
      }
      for (let i = 0; i < indices.length; i += 3) {
        const a = indices[i],
          b = indices[i + 1],
          c = indices[i + 2]
        if (kind === 'edge' || (free(a) && free(b) && free(c)))
          triangles.push(a, b, c)
      }
      const source = new Mesh()
      bindMesh(source, {
        ...packet,
        // The frozen target has filtered edges and needs no draw layers.
        wires: undefined,
        edgeEndpoints: new Uint32Array(edges),
        indices: new Uint32Array(triangles),
      })
      source.matrixAutoUpdate = false
      source.matrix.copy(matrix)
      source.layers.mask = mesh.layers.mask
      frozen = new Scene()
      frozen.add(source)
      frozen.updateMatrixWorld(true)
    }
  }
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
        [mesh],
      )
      if (p) options.push(p)
    }
    options.sort(
      (a, b) => a.clone().project(camera).z - b.clone().project(camera).z,
    )
    return options[0]?.applyMatrix4(inverse)
  }
  return {targets, surface}
}
