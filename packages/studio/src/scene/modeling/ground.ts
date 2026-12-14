import {Plane, Raycaster, Vector2, Vector3, type PerspectiveCamera} from 'three'
import type {Point, Solid} from './document'

export type GroundPoint = Pick<Point, 'x' | 'z'>
export type PlacementOrigin = {x: number; y: number; z: number}
const floor = new Plane(new Vector3(0, 1, 0), 0)

// View coordinates are relative to the canvas in CSS pixels, independent of DPR.
export function groundProjection(
  camera: PerspectiveCamera,
  width: number,
  height: number,
) {
  const ray = new Raycaster()
  return {
    locate(x: number, y: number) {
      ray.setFromCamera(
        new Vector2((2 * x) / width - 1, 1 - (2 * y) / height),
        camera,
      )
      const v = ray.ray.intersectPlane(floor, new Vector3())
      if (
        !v ||
        Math.max(Math.abs(v.x), Math.abs(v.z)) > 10000 ||
        v.distanceTo(camera.position) < camera.near
      )
        return
      const ndc = v.clone().project(camera)
      if (ndc.z < -1 || ndc.z > 1) return
      return {x: v.x, z: v.z}
    },
    project({x, z}: GroundPoint, elevation = 0) {
      const p = new Vector3(x, elevation, z).project(camera)
      return {
        x: ((1 + p.x) * width) / 2,
        y: ((1 - p.y) * height) / 2,
        visible: p.z >= -1 && p.z <= 1,
      }
    },
  }
}

// Make the placement transform own the translation. Keep all vertex IDs and
// dimensions in the same object-local frame as the top view editor.
export function groundPlacement(points: Point[], solid: Solid) {
  const x = Math.min(...points.map((p) => p.x)) + solid.size.width / 2
  const z = Math.min(...points.map((p) => p.z)) + solid.size.depth / 2
  const shape =
    solid.shape.kind === 'profile'
      ? {
          ...solid.shape,
          points: points.map((p) => ({...p, x: p.x - x, z: p.z - z})),
        }
      : solid.shape
  return {solid: {shape, size: solid.size}, origin: {x, y: 0, z}}
}
