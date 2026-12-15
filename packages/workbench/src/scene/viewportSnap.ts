import {Matrix4, Raycaster, Vector2, Vector3} from 'three'
import type {Camera, InstancedMesh, Mesh, Object3D, Scene} from 'three'
import {isEditorOnly} from './editorOnly'
import {topologyOf} from './modeling/mesh'
import {computeViewPlanePoint} from './dropPoint'
import type {ViewportSettings} from './viewportSettings'

// Render vertices can be split at a hard normal. Match endpoints by local
// position, and discard the triangulation diagonals of a native solid.
type Topology = NonNullable<ReturnType<typeof topologyOf>>
const nativeEdges = new WeakMap<Topology, Set<string>>()
function edgeId(topology: Topology, a: number, b: number) {
  const p = topology.positions
  const key = (i: number) => [p[3 * i], p[3 * i + 1], p[3 * i + 2]].join()
  const x = key(a),
    y = key(b)
  return x < y ? x + '/' + y : y + '/' + x
}
function hasEdge(topology: Topology, a: number, b: number) {
  let edges = nativeEdges.get(topology)
  if (!edges) {
    edges = new Set()
    const indices = topology.edgeEndpoints
    for (let i = 0; i < indices.length; i += 2)
      edges.add(edgeId(topology, indices[i], indices[i + 1]))
    nativeEdges.set(topology, edges)
  }
  return edges.has(edgeId(topology, a, b))
}

export function snapPoint(
  scene: Scene,
  camera: Camera,
  canvas: HTMLCanvasElement,
  clientX: number,
  clientY: number,
  kind: 'vertex' | 'edge' | 'face',
  exclude: readonly Object3D[] = [],
): Vector3 | undefined {
  const rect = canvas.getBoundingClientRect()
  const {width, height} = rect
  const x = clientX - rect.left,
    y = clientY - rect.top
  if (!width || !height || x < 0 || y < 0 || x > width || y > height) return
  const ray = new Raycaster()
  camera.updateWorldMatrix(true, false)
  ray.layers.mask = camera.layers.mask
  ray.setFromCamera(
    new Vector2((2 * x) / width - 1, 1 - (2 * y) / height),
    camera,
  )
  const meshes: Mesh[] = []
  function collect(node: Object3D) {
    if (!node.visible || isEditorOnly(node) || exclude.includes(node)) return
    if ((node as Mesh).isMesh && node.layers.test(camera.layers))
      meshes.push(node as Mesh)
    node.children.forEach(collect)
  }
  collect(scene)
  const hit = ray
    .intersectObjects(meshes, false)
    .find(({object, face, point}) => {
      if (!face) return false
      const {material} = object as Mesh
      const mat = Array.isArray(material)
        ? material[face.materialIndex]
        : material
      if (!mat?.visible || (mat.transparent && !mat.opacity)) return false
      const z = point.clone().project(camera).z
      return z >= -1 && z <= 1
    })
  if (!hit?.face) return
  if (kind === 'face') return hit.point
  const mesh = hit.object as Mesh
  let world = mesh.matrixWorld
  if (hit.instanceId !== undefined && (mesh as InstancedMesh).isInstancedMesh) {
    const instance = new Matrix4()
    ;(mesh as InstancedMesh).getMatrixAt(hit.instanceId, instance)
    world = instance.premultiply(world)
  }
  const {a, b, c} = hit.face
  const ids = [a, b, c]
  const points = ids.map((i) =>
    mesh.getVertexPosition(i, new Vector3()).applyMatrix4(world),
  )
  const topology = topologyOf(mesh.geometry)
  let result: Vector3 | undefined
  let best = kind === 'vertex' ? 14 : 10
  for (let i = 0; i < 3; i++) {
    let candidate = points[i]
    if (kind === 'edge') {
      const j = (i + 1) % 3
      if (topology && !hasEdge(topology, ids[i], ids[j])) continue
      candidate = new Vector3()
      ray.ray.distanceSqToSegment(points[i], points[j], undefined, candidate)
    }
    const p = candidate.clone().project(camera)
    if (p.z < -1 || p.z > 1) continue
    const distance = Math.hypot(
      ((p.x + 1) * width) / 2 - x,
      ((1 - p.y) * height) / 2 - y,
    )
    if (distance < best) {
      best = distance
      result = candidate
    }
  }
  return result
}

export function cursorPoint(
  scene: Scene,
  camera: Camera,
  canvas: HTMLCanvasElement,
  event: Pick<MouseEvent, 'clientX' | 'clientY' | 'ctrlKey'>,
  settings: ViewportSettings,
) {
  const {clientX: x, clientY: y} = event
  const snap = settings.snap !== event.ctrlKey
  const kind =
    snap && settings.snapTarget !== 'increment' ? settings.snapTarget : 'face'
  const surface =
    snapPoint(scene, camera, canvas, x, y, kind) ??
    (kind !== 'face'
      ? snapPoint(scene, camera, canvas, x, y, 'face')
      : undefined)
  const point =
    surface ??
    computeViewPlanePoint(
      new Raycaster(),
      camera,
      canvas.getBoundingClientRect(),
      x,
      y,
      new Vector3(...settings.cursor),
    )
  if (point && snap && settings.snapTarget === 'increment')
    point.divideScalar(settings.step).round().multiplyScalar(settings.step)
  return point
}
