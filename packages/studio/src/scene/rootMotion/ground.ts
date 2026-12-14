import {Matrix3, Matrix4, Raycaster, Vector3} from 'three'
import type {Object3D, Mesh, InstancedMesh, Intersection} from 'three'

const up = new Vector3(0, 1, 0)
const down = new Vector3(0, -1, 0)

/** Only registered placement geometry may support a foot. Scene helpers,
 * hidden surfaces, skinned actors and the actor's own descendants are excluded. */
export function groundAt(
  ankle: Vector3,
  groundHeight: number,
  actor: Object3D,
  surfaces?: ReadonlySet<Object3D>,
) {
  const fallback = {height: groundHeight, normal: up.clone()}
  if (!surfaces) return fallback
  const ray = new Raycaster(
    ankle.clone().addScaledVector(up, 0.5),
    down,
    0,
    1.25,
  )
  const hits: Intersection[] = []
  for (const surface of surfaces) {
    if (surface === actor) continue
    surface.traverseVisible((node) => {
      if (
        !(node as Mesh).isMesh ||
        (node as Mesh & {isSkinnedMesh?: boolean}).isSkinnedMesh
      )
        return
      for (let p: Object3D | null = node; p; p = p.parent) {
        if (p === actor || !p.visible) return
      }
      node.raycast(ray, hits)
    })
  }
  hits.sort((a, b) => a.distance - b.distance)
  for (const {object, face, point, instanceId} of hits) {
    if (!face) continue
    const material = (object as Mesh).material
    if (
      !(Array.isArray(material) ? material[face.materialIndex] : material)
        ?.visible
    )
      continue
    const matrix = object.matrixWorld
    let transform = matrix
    if (instanceId !== undefined && (object as InstancedMesh).isInstancedMesh) {
      transform = new Matrix4()
      ;(object as InstancedMesh).getMatrixAt(instanceId, transform)
      transform.premultiply(matrix)
    }
    const normal = face.normal
      .clone()
      .applyNormalMatrix(new Matrix3().getNormalMatrix(transform))
    if (normal.y < 0.5) continue
    return {height: point.y, normal}
  }
  return fallback
}
