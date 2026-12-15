import {Matrix4, Mesh, Ray, Sphere, StaticDrawUsage, Vector3} from 'three'
import type {Intersection, Object3D, Raycaster} from 'three'
import {hasMeshIndex, meshIndex} from './staticMeshIndex'

const MIN_TRIANGLES = 256
const inverse = new Matrix4()
const localRay = new Ray()
const sphere = new Sphere()
const closest = new Vector3()

function supportsTree(mesh: Mesh) {
  const {geometry, material} = mesh
  const {index, drawRange, attributes, morphAttributes} = geometry
  const position = attributes.position
  if (
    mesh.getVertexPosition !== Mesh.prototype.getVertexPosition ||
    Reflect.get(mesh, '_computeIntersections') !==
      Reflect.get(Mesh.prototype, '_computeIntersections') ||
    !position ||
    geometry.boundsTree ||
    !material ||
    Array.isArray(material) ||
    morphAttributes.position?.length
  )
    return false
  const count = index?.count ?? position.count
  const buffer = 'data' in position ? position.data : position
  return (
    count >= MIN_TRIANGLES * 3 &&
    count % 3 === 0 &&
    drawRange.start === 0 &&
    drawRange.count >= count &&
    position.itemSize === 3 &&
    position.array instanceof Float32Array &&
    buffer.usage === StaticDrawUsage &&
    (!index || index.usage === StaticDrawUsage)
  )
}

function raycast(
  this: Mesh,
  raycaster: Raycaster,
  intersections: Intersection[],
) {
  if (!supportsTree(this)) {
    Mesh.prototype.raycast.call(this, raycaster, intersections)
    return
  }

  const {geometry, matrixWorld} = this
  localRay.copy(raycaster.ray).applyMatrix4(inverse.copy(matrixWorld).invert())
  if (!hasMeshIndex(geometry)) {
    if (geometry.boundingBox && !localRay.intersectsBox(geometry.boundingBox))
      return
    if (!geometry.boundingSphere) geometry.computeBoundingSphere()
    sphere.copy(geometry.boundingSphere!).applyMatrix4(matrixWorld)
    const {ray, near, far} = raycaster
    const t = closest.subVectors(sphere.center, ray.origin).dot(ray.direction)
    ray.at(Math.max(near, Math.min(far, t)), closest)
    if (!sphere.containsPoint(closest)) return
  }
  const {tree} = meshIndex(geometry)
  if (!tree) {
    Mesh.prototype.raycast.call(this, raycaster, intersections)
    return
  }

  const hits = tree.raycast(localRay, this.material)
  // 相同距离的命中仍按原始面顺序交给 Raycaster 的稳定排序。
  if (hits.length > 1) hits.sort((a, b) => a.faceIndex! - b.faceIndex!)
  for (const hit of hits) {
    hit.point.applyMatrix4(matrixWorld)
    hit.distance = hit.point.distanceTo(raycaster.ray.origin)
    if (hit.distance < raycaster.near || hit.distance > raycaster.far) continue
    hit.object = this
    intersections.push(hit)
  }
}

export function enableStaticMeshPicking(root: Object3D) {
  root.traverse((node) => {
    const mesh = node as Mesh
    if (
      mesh.isMesh &&
      mesh.raycast === Mesh.prototype.raycast &&
      supportsTree(mesh)
    ) {
      mesh.raycast = raycast
    }
  })
}

export async function prepareStaticMeshPicking(root: Object3D) {
  const pending = new Set<Promise<void>>()
  root.traverse((node) => {
    const mesh = node as Mesh
    if (mesh.raycast !== raycast || !supportsTree(mesh)) return
    const index = meshIndex(mesh.geometry)
    if (index.pending) pending.add(index.pending)
  })
  await Promise.all(pending)
}
