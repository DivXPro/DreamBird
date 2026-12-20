import {
  Box3,
  Matrix4,
  OrthographicCamera,
  PerspectiveCamera,
  Quaternion,
  Ray,
  Vector2,
  Vector3,
  Vector4,
  WebGLCoordinateSystem,
} from 'three'
import type {BufferGeometry} from 'three'
import {worldTriangle} from '../geometry'
import {worldOf} from '../snapshot'
import {SpatialError} from '../types'
import type {SpatialObject} from '../types'

export type SpatialCamera = PerspectiveCamera | OrthographicCamera

export type ScreenRect = {
  left: number
  top: number
  right: number
  bottom: number
  width: number
  height: number
}

export type CameraClipping = {
  left: boolean
  right: boolean
  top: boolean
  bottom: boolean
  near: boolean
  far: boolean
}

export type ScreenBounds = {
  bounds: ScreenRect | null
  unclippedBounds: ScreenRect | null
  cropped: CameraClipping
  inFrustum: boolean
}

export function screenRect(
  left: number,
  top: number,
  right: number,
  bottom: number,
): ScreenRect {
  return {left, top, right, bottom, width: right - left, height: bottom - top}
}

export function requireInput(
  condition: boolean,
  message: string,
): asserts condition {
  if (!condition) throw new SpatialError('INVALID_INPUT', message)
}

export function cameraView(camera: SpatialCamera) {
  requireInput(
    camera.coordinateSystem === WebGLCoordinateSystem &&
      Number.isFinite(camera.near) &&
      Number.isFinite(camera.far) &&
      camera.far > camera.near &&
      camera.projectionMatrix.elements.every(Number.isFinite) &&
      camera.projectionMatrix.determinant() !== 0,
    '摄影机投影无效',
  )
  const position = new Vector3()
  const orientation = new Quaternion()
  const scale = new Vector3()
  worldOf(camera).decompose(position, orientation, scale)
  requireInput(
    [...position.toArray(), ...orientation.toArray()].every(Number.isFinite),
    '摄影机变换无效',
  )
  const world = new Matrix4().compose(position, orientation, scale.set(1, 1, 1))
  const projection = camera.projectionMatrix
  const viewProjection = new Matrix4().multiplyMatrices(
    projection,
    world.clone().invert(),
  )
  return {
    position,
    orientation,
    forward: new Vector3(0, 0, -1).applyQuaternion(orientation),
    world,
    viewProjection,
    inverse: viewProjection.clone().invert(),
    perspective: 'isPerspectiveCamera' in camera,
    nearZ: camera.reversedDepth ? 1 : -1,
    farZ: camera.reversedDepth ? 0 : 1,
  }
}

export type CameraView = ReturnType<typeof cameraView>

export function copyCamera(camera: SpatialCamera): SpatialCamera {
  return 'isPerspectiveCamera' in camera
    ? new PerspectiveCamera().copy(camera, false)
    : new OrthographicCamera().copy(camera, false)
}

export function cameraVersion(camera: SpatialCamera, view: CameraView) {
  return {
    id: camera.uuid,
    world: view.world.toArray(),
    projection: camera.projectionMatrix.toArray(),
    reversedDepth: camera.reversedDepth,
  }
}

export function positionOnScreen(view: CameraView, point: Vector3) {
  const clip = new Vector4(point.x, point.y, point.z, 1).applyMatrix4(
    view.viewProjection,
  )
  const ndc =
    clip.w === 0
      ? null
      : new Vector3(clip.x, clip.y, clip.z).divideScalar(clip.w)
  const screen = ndc ? new Vector2((ndc.x + 1) / 2, (1 - ndc.y) / 2) : null
  const lowZ = Math.min(view.nearZ, view.farZ)
  const highZ = Math.max(view.nearZ, view.farZ)
  const behind =
    (point.x - view.position.x) * view.forward.x +
      (point.y - view.position.y) * view.forward.y +
      (point.z - view.position.z) * view.forward.z <
    0
  const tolerance = 16 * Number.EPSILON
  const inFrustum =
    !(view.perspective && clip.w <= 0) &&
    ndc !== null &&
    Math.abs(ndc.x) <= 1 + tolerance &&
    Math.abs(ndc.y) <= 1 + tolerance &&
    ndc.z >= lowZ - tolerance &&
    ndc.z <= highZ + tolerance
  return {ndc, screen, behind, inFrustum}
}

export function raySegment(
  view: CameraView,
  ndc: Vector2,
  near: Vector3,
  far: Vector3,
) {
  near.set(ndc.x, ndc.y, view.nearZ).applyMatrix4(view.inverse)
  far.set(ndc.x, ndc.y, view.farZ).applyMatrix4(view.inverse)
}

export function rayFromScreen(view: CameraView, ndc: Vector2): Ray {
  const near = new Vector3()
  const far = new Vector3()
  raySegment(view, ndc, near, far)
  const origin = view.perspective ? view.position : near
  return new Ray(origin, far.sub(origin).normalize())
}

type ClipPlane = (p: Vector4) => number

type PlaneName = keyof CameraClipping | 'minZ' | 'maxZ'

const planes: Record<Exclude<PlaneName, 'near' | 'far'>, ClipPlane> = {
  left: (p) => p.x + p.w,
  right: (p) => p.w - p.x,
  top: (p) => p.w - p.y,
  bottom: (p) => p.y + p.w,
  minZ: (p) => p.z + p.w,
  maxZ: (p) => p.w - p.z,
}

function clipPolygon(polygon: Vector4[], distance: ClipPlane): Vector4[] {
  if (polygon.length === 0) return polygon
  const distances = polygon.map(distance)
  if (distances.every((value) => value >= 0)) return polygon
  const clipped: Vector4[] = []
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = distances[j]
    const b = distances[i]
    if (a < 0 !== b < 0) {
      clipped.push(polygon[j].clone().lerp(polygon[i], a / (a - b)))
    }
    if (b >= 0) clipped.push(polygon[i])
  }
  return clipped
}

function addProjected(bounds: Box3, polygon: Vector4[], point: Vector3) {
  for (const clip of polygon) {
    if (clip.w <= 0) continue
    bounds.expandByPoint(
      point.set((clip.x / clip.w + 1) / 2, (1 - clip.y / clip.w) / 2, 0),
    )
  }
}

function asRect(bounds: Box3, clamp: boolean) {
  if (bounds.isEmpty()) return null
  const value = (n: number) => (clamp ? Math.max(0, Math.min(1, n)) : n)
  return screenRect(
    value(bounds.min.x),
    value(bounds.min.y),
    value(bounds.max.x),
    value(bounds.max.y),
  )
}

export function drawTriangleCount(geometry: BufferGeometry) {
  const {start, count} = geometry.drawRange
  const end = Math.min(
    start + count,
    geometry.index?.count ?? geometry.getAttribute('position').count,
  )
  return Math.max(0, Math.floor((end - start) / 3))
}

export function projectedBounds(
  view: CameraView,
  objects: readonly SpatialObject[],
  tick?: (cost: number) => void,
): ScreenBounds {
  const cropped = {
    left: false,
    right: false,
    top: false,
    bottom: false,
    near: false,
    far: false,
  }
  const visibleBounds = new Box3()
  const unclippedBounds = new Box3()
  const point = new Vector3()
  const sides = ['left', 'right', 'top', 'bottom'] as const
  const vertices = [new Vector4(), new Vector4(), new Vector4()]
  const near = view.nearZ === -1 ? planes.minZ : planes.maxZ
  const far: ClipPlane = view.nearZ === -1 ? planes.maxZ : (p) => p.z
  for (const object of objects) {
    const geometry = object.geometry
    const start = geometry.drawRange.start
    const triangles = drawTriangleCount(geometry)
    tick?.(triangles)
    const end = start + triangles * 3
    for (let offset = start; offset < end; offset += 3) {
      if ((offset - start) % 3072 === 0) tick?.(0)
      const triangle = worldTriangle(object, offset / 3)
      const points = [triangle.a, triangle.b, triangle.c]
      points.forEach((vertex, i) => {
        vertices[i]
          .set(vertex.x, vertex.y, vertex.z, 1)
          .applyMatrix4(view.viewProjection)
      })
      cropped.near ||= vertices.some((vertex) => near(vertex) < 0)
      cropped.far ||= vertices.some((vertex) => far(vertex) < 0)
      const depthClipped = clipPolygon(clipPolygon(vertices, near), far)
      addProjected(unclippedBounds, depthClipped, point)
      let clipped = depthClipped
      for (const side of sides) {
        cropped[side] ||= depthClipped.some(
          (vertex) => planes[side](vertex) < 0,
        )
        clipped = clipPolygon(clipped, planes[side])
      }
      addProjected(visibleBounds, clipped, point)
    }
  }
  const bounds = asRect(visibleBounds, true)
  return {
    bounds,
    unclippedBounds: asRect(unclippedBounds, false),
    cropped,
    inFrustum: bounds !== null,
  }
}

export function unionBounds(objects: readonly SpatialObject[]) {
  const bounds = new Box3()
  for (const object of objects) bounds.union(object.bounds)
  requireInput(!bounds.isEmpty(), '至少指定一个具有有效包围盒的主体')
  return bounds
}

export function boundsCorners(bounds: Box3) {
  const {min, max} = bounds
  return [min.x, max.x].flatMap((x) =>
    [min.y, max.y].flatMap((y) =>
      [min.z, max.z].map((z) => new Vector3(x, y, z)),
    ),
  )
}
