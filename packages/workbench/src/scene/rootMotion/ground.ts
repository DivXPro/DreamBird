import {Matrix3, Matrix4, Quaternion, Raycaster, Vector3} from 'three'
import type {Object3D, Mesh, InstancedMesh, Intersection} from 'three'

const up = new Vector3(0, 1, 0)
const down = new Vector3(0, -1, 0)
const originHeight = 0.5
const reach = 1.25

export type SurfaceSampler = (timeMs: number) => Matrix4
export type SurfaceSamplers = Pick<WeakMap<Object3D, SurfaceSampler>, 'get'>
type Touchdown = {samplers: SurfaceSamplers; timeMs: number}
type Ground = {
  height: number
  normal: Vector3
  point?: Vector3
  rotation?: Quaternion
}

function sceneRoot(node: Object3D) {
  while (node.parent) node = node.parent
  return node
}

function faceNormal({object, face, instanceId}: Intersection) {
  if (!face) return
  const material = (object as Mesh).material
  if (
    !(Array.isArray(material) ? material[face.materialIndex] : material)
      ?.visible
  )
    return
  let transform = object.matrixWorld
  if (instanceId !== undefined && (object as InstancedMesh).isInstancedMesh) {
    transform = new Matrix4()
    ;(object as InstancedMesh).getMatrixAt(instanceId, transform)
    transform.premultiply(object.matrixWorld)
  }
  return face.normal
    .clone()
    .applyNormalMatrix(new Matrix3().getNormalMatrix(transform))
}

// Carry a tangent as well as the normal. This preserves platform yaw, without
// applying tilt twice or passing a scaled basis to Quaternion.
function supportRotation(delta: Matrix4, normal: Vector3) {
  const initial = normal
    .clone()
    .applyNormalMatrix(new Matrix3().setFromMatrix4(delta).transpose())
  if (initial.y < 0.5) return
  const forward = new Vector3(0, 0, 1)
    .applyQuaternion(new Quaternion().setFromUnitVectors(up, initial))
    .transformDirection(delta)
  const right = new Vector3().crossVectors(normal, forward).normalize()
  forward.crossVectors(right, normal)
  return new Quaternion()
    .setFromRotationMatrix(new Matrix4().makeBasis(right, normal, forward))
    .normalize()
}

/** Intersect the geometry at touchdown, then return the same point in the
 * current frame. Map the ray, never the live meshes or the sequence playhead.
 * Compare hits by their original distance even when a support changed scale. */
export function groundAt(
  ankle: Vector3,
  groundHeight: number,
  actor: Object3D,
  surfaces?: ReadonlySet<Object3D>,
  touchdown?: Touchdown,
): Ground {
  let best: Ground = {height: groundHeight, normal: up.clone()}
  if (!surfaces) return best
  const root = sceneRoot(actor)
  const origin = ankle.clone().addScaledVector(up, originHeight)
  const staticRay = new Raycaster(origin, down, 0, reach)
  const hits: Intersection[] = []
  let closest = Infinity
  for (const surface of surfaces) {
    if (surface === actor || (actor.parent && sceneRoot(surface) !== root))
      continue
    const sample = touchdown?.samplers.get(surface)
    let ray = staticRay
    let delta: Matrix4 | undefined
    let stretch = 1
    if (touchdown && sample) {
      const past = sample(touchdown.timeMs)
      if (!past.determinant() || !surface.matrixWorld.determinant()) continue
      if (!past.equals(surface.matrixWorld)) {
        delta = new Matrix4().multiplyMatrices(
          surface.matrixWorld,
          past.clone().invert(),
        )
        const direction = down
          .clone()
          .applyMatrix3(new Matrix3().setFromMatrix4(delta))
        stretch = direction.length()
        if (!Number.isFinite(stretch) || stretch <= 0) continue
        ray = new Raycaster(
          origin.clone().applyMatrix4(delta),
          direction.normalize(),
          0,
          reach * stretch,
        )
      }
    }
    hits.length = 0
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
    for (const hit of hits) {
      const distance = hit.distance / stretch
      if (distance >= closest) continue
      const normal = faceNormal(hit)
      if (!normal || normal.y < 0.5) continue
      const rotation = delta && supportRotation(delta, normal)
      if (delta && !rotation) continue
      closest = distance
      best = {height: hit.point.y, normal, point: hit.point, rotation}
    }
  }
  return best
}
