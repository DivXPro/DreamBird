import {
  Euler,
  Matrix3,
  Matrix4,
  Plane,
  Raycaster,
  Vector2,
  Vector3,
  type PerspectiveCamera,
  type Camera,
  type Object3D,
} from 'three'
import type {Point, Solid, Offset} from './document'
import {isEditorOnly} from '../editorOnly'

export type GroundPoint = Pick<Point, 'x' | 'z'>
export type PlacementOrigin = Offset & {rotation?: Offset}

// Local +Y is the extrusion direction. Use a horizontal tangent whenever
// possible so wall drawings remain upright even under non-uniform scaling.
export function workplane(origin: Vector3, normal: Vector3) {
  const y = normal.clone().normalize()
  if (!y.lengthSq()) throw new Error('Invalid plane normal')
  const x =
    Math.abs(y.y) > 0.999999
      ? new Vector3(1, 0, 0).addScaledVector(y, -y.x).normalize()
      : new Vector3(0, 1, 0).cross(y).normalize()
  return new Matrix4()
    .makeBasis(x, y, new Vector3().crossVectors(x, y))
    .setPosition(origin)
}

export function pickPlane(
  camera: PerspectiveCamera,
  ndc: Vector2,
  surfaces: ReadonlySet<Object3D>,
) {
  const ray = new Raycaster()
  ray.setFromCamera(ndc, camera)
  const hit = ray.intersectObjects([...surfaces], true).find((h) => {
    if (!h.face) return false
    for (let p: Object3D | null = h.object; p; p = p.parent)
      if (!p.visible || isEditorOnly(p)) return false
    return true
  })
  if (!hit?.face) return
  const normal = hit.face.normal
    .clone()
    .applyNormalMatrix(new Matrix3().getNormalMatrix(hit.object.matrixWorld))
  if (normal.dot(ray.ray.direction) > 0) normal.negate()
  return workplane(hit.point, normal)
}

export function groundProjection(
  camera: PerspectiveCamera,
  width: number,
  height: number,
  frame = new Matrix4(),
) {
  const plane = new Plane(new Vector3(0, 1, 0), 0).applyMatrix4(frame)
  const inverse = frame.clone().invert()
  const ray = new Raycaster()
  return {
    edgeOn: Math.abs(plane.distanceToPoint(camera.position)) < 1e-6,
    locate(x: number, y: number) {
      ray.setFromCamera(
        new Vector2((2 * x) / width - 1, 1 - (2 * y) / height),
        camera,
      )
      const v = ray.ray.intersectPlane(plane, new Vector3())
      if (!v || v.distanceTo(camera.position) < camera.near) return
      const ndc = v.clone().project(camera)
      if (!Number.isFinite(ndc.z) || ndc.z < -1 || ndc.z > 1) return
      v.applyMatrix4(inverse)
      if (Math.max(Math.abs(v.x), Math.abs(v.z)) > 10000) return
      return {x: v.x, z: v.z}
    },
    project({x, z}: GroundPoint, elevation = 0) {
      const p = new Vector3(x, elevation, z).applyMatrix4(frame).project(camera)
      return {
        x: ((1 + p.x) * width) / 2,
        y: ((1 - p.y) * height) / 2,
        visible: p.z >= -1 && p.z <= 1,
      }
    },
  }
}

export function groundPlacement(
  points: Point[],
  solid: Solid,
  frame?: Matrix4,
) {
  const x = Math.min(...points.map((p) => p.x)) + solid.size.width / 2
  const z = Math.min(...points.map((p) => p.z)) + solid.size.depth / 2
  const shape =
    solid.shape.kind === 'profile'
      ? {
          ...solid.shape,
          points: points.map((p) => ({...p, x: p.x - x, z: p.z - z})),
        }
      : solid.shape
  let origin: PlacementOrigin = {x, y: 0, z}
  if (frame) {
    const pos = new Vector3(x, 0, z).applyMatrix4(frame)
    const r = new Euler().setFromRotationMatrix(frame, 'XYZ')
    origin = {x: pos.x, y: pos.y, z: pos.z, rotation: {x: r.x, y: r.y, z: r.z}}
  }
  return {solid: {shape, size: solid.size}, origin}
}

// Freeze the local projection at gesture start. A preview can change the
// geometry offset, and projecting through the updated mesh would feed that
// movement back into the next pointer delta.
export function localProjection(
  camera: Camera,
  matrix: Matrix4,
  rect: DOMRect,
) {
  const view = new Matrix4()
    .multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
    .multiply(matrix)
  const inverse = view.clone().invert()
  const eye = camera
    .getWorldPosition(new Vector3())
    .applyMatrix4(matrix.clone().invert())
  const project = (point: Vector3) => {
    const p = point.clone().applyMatrix4(view)
    return new Vector2(
      ((1 + p.x) * rect.width) / 2,
      ((1 - p.y) * rect.height) / 2,
    )
  }
  function intersect(p: Vector2, z: number) {
    const near = new Vector3(
      (2 * p.x) / rect.width - 1,
      1 - (2 * p.y) / rect.height,
      -1,
    ).applyMatrix4(inverse)
    const direction = near.clone().sub(eye)
    if (Math.abs(direction.z) < 1e-9) return
    const t = (z - eye.z) / direction.z
    return t > 0 ? eye.clone().addScaledVector(direction, t) : undefined
  }
  // Along a local line the screen displacement is tangent * d / (1 + k*d).
  // Invert that expression so depth changes and nonuniform object scales
  // do not introduce drift over a long drag.
  function axisDrag(point: Vector3, direction: Vector3) {
    const m = view.elements
    const w = (v: Vector3) => m[3] * v.x + m[7] * v.y + m[11] * v.z
    const depth = w(point) + m[15]
    const k = w(direction) / depth
    const tangent = project(point.clone().addScaledVector(direction, 0.001))
      .sub(project(point))
      .multiplyScalar(1000 + k)
    if (
      depth <= 0 ||
      !Number.isFinite(tangent.lengthSq()) ||
      tangent.length() < 10
    ) {
      return {
        tangent: new Vector2(0, -100),
        distance: (delta: Vector2) => -delta.y / 100,
      }
    }
    return {
      tangent,
      distance(delta: Vector2) {
        const projected = delta.dot(tangent) / tangent.lengthSq()
        const divisor = 1 - k * projected
        return divisor > 1e-6 ? projected / divisor : NaN
      },
    }
  }
  return {eye, project, intersect, axisDrag}
}
