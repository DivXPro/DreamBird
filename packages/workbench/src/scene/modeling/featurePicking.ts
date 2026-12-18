import {
  BufferAttribute,
  BufferGeometry,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  MeshBasicMaterial,
  Points,
  PointsMaterial,
  Triangle,
  Vector3,
} from 'three'
import type {Camera, Scene, WebGLRenderer} from 'three'
import type {BoxSelectRect} from '../boxSelect'
import {pickFeatureIds} from '../boxSelectPicking'
import {topologyOf} from './mesh'
import type {Mode} from './topology'
import {edgeSelection, type EdgeSelection} from './edgeSelection'
import {xrayFeatureIds} from './xrayPicking'

export type Feature = {
  role?: number
  /** Persistent editable topology identity, distinct even at equal positions. */
  elementId?: number
  anchors: number[]
  point: [number, number, number]
  normal?: [number, number, number]
}

export function featureKey(mode: Mode, {role, anchors, elementId}: Feature) {
  if (mode === 'face') return String(role)
  if (elementId !== undefined) return `id:${elementId}`
  if (mode === 'vertex') return anchors.join()
  return [anchors.slice(0, 3).join(), anchors.slice(3).join()].sort().join('|')
}

// Per binding, not per packet array. A caller may reuse its typed arrays on
// the next bind. Build only for point picks and retain original triangle order.
type Topology = NonNullable<ReturnType<typeof topologyOf>>
const faceLinks = new WeakMap<
  Topology,
  {first: Map<number, number>; next: Int32Array}
>()
export function visitFace(
  topology: Topology,
  role: number,
  visit: (i: number) => void,
) {
  let links = faceLinks.get(topology)
  if (!links) {
    const first = new Map<number, number>()
    const roles = topology.triangleToFace
    const next = new Int32Array(roles.length)
    for (let i = roles.length - 1; i >= 0; i--) {
      next[i] = first.get(roles[i]) ?? -1
      first.set(roles[i], i)
    }
    links = {first, next}
    faceLinks.set(topology, links)
  }
  for (let i = links.first.get(role) ?? -1; i >= 0; i = links.next[i]) visit(i)
}

// IDs refer to buffer offsets, not semantic face ids (which can be 32-bit).
// Keep the authored index and all render attributes intact. Duplicate seam
// vertices and triangles of one logical face are welded after readback.
export function featureLayer(
  mesh: Mesh,
  mode: Mode,
  visible?: (feature: Feature) => boolean,
) {
  const {geometry} = mesh
  const topology = topologyOf(geometry)!
  const identities = topology as typeof topology & {
    vertexIds?: Uint32Array
    edgeIds?: Uint32Array
  }
  const position = geometry.getAttribute('position')
  let indices = mode === 'face' ? topology.indices : topology.edgeEndpoints
  const isolated = topology.wires?.isolated
  if (mode === 'vertex' && isolated?.length) {
    indices = new Uint32Array(topology.edgeEndpoints.length + isolated.length)
    indices.set(topology.edgeEndpoints)
    indices.set(isolated, topology.edgeEndpoints.length)
  }
  const stride = mode === 'vertex' ? 1 : mode === 'edge' ? 2 : 3
  const elementId = (id: number) =>
    mode === 'vertex'
      ? identities.vertexIds?.[indices[id - 1]]
      : mode === 'edge'
        ? identities.edgeIds?.[id - 1]
        : topology.triangleToFace[id - 1]
  if (indices.length / stride > 0xffffff) return
  const xyz = new Float32Array(indices.length * 3)
  const colors = new Uint8Array(xyz.length)
  for (let i = 0; i < indices.length; i++) {
    const v = indices[i]
    const id = 1 + Math.floor(i / stride)
    xyz[3 * i] = position.getX(v)
    xyz[3 * i + 1] = position.getY(v)
    xyz[3 * i + 2] = position.getZ(v)
    colors[3 * i] = id
    colors[3 * i + 1] = id >>> 8
    colors[3 * i + 2] = id >>> 16
  }
  const buffer = new BufferGeometry()
  const pickPositions = visible ? xyz.slice() : xyz
  if (visible)
    for (let id = 1; id <= indices.length / stride; id++) {
      const start = (id - 1) * stride * 3
      const anchors = Array.from(xyz.subarray(start, start + stride * 3))
      if (
        !visible({
          role: topology.triangleToFace[id - 1],
          elementId: elementId(id),
          anchors,
          point: [0, 0, 0],
        })
      )
        pickPositions.fill(1e20, start, start + stride * 3)
    }
  buffer.setAttribute('position', new BufferAttribute(pickPositions, 3))
  buffer.setAttribute('color', new BufferAttribute(colors, 3, true))
  const options = {vertexColors: true, toneMapped: false, fog: false}
  const layer =
    mode === 'vertex'
      ? new Points(
          buffer,
          new PointsMaterial({...options, size: 1, sizeAttenuation: false}),
        )
      : mode === 'edge'
        ? new LineSegments(buffer, new LineBasicMaterial(options))
        : new Mesh(buffer, new MeshBasicMaterial(options))
  layer.layers.mask = mesh.layers.mask
  layer.renderOrder = 1
  if (mode !== 'face') {
    // Match the visible edit cage's depth bias without picking through solids.
    layer.material.onBeforeCompile = biasEditDepth
  }

  function resolve(ids: number[]) {
    const features = new Map<string, Feature>()
    for (const id of ids) {
      if (id <= 0 || id * stride > indices.length) continue
      const start = (id - 1) * stride * 3
      const point = new Vector3().fromArray(xyz, start)
      if (mode === 'face') {
        const role = topology.triangleToFace[id - 1]
        if (features.has(String(role))) continue
        const triangle = new Triangle(
          point,
          new Vector3().fromArray(xyz, start + 3),
          new Vector3().fromArray(xyz, start + 6),
        )
        features.set(String(role), {
          role,
          anchors: [],
          point: triangle.getMidpoint(new Vector3()).toArray(),
          normal: triangle.getNormal(new Vector3()).toArray(),
        })
      } else {
        const anchors = Array.from(xyz.subarray(start, start + stride * 3))
        if (mode === 'edge')
          point.lerp(new Vector3().fromArray(anchors, 3), 0.5)
        const feature = {
          anchors,
          point: point.toArray(),
          elementId: elementId(id),
        }
        features.set(featureKey(mode, feature), feature)
      }
    }
    // One pass for all selected faces, including off-screen portions.
    if (mode === 'face' && features.size) {
      const seen = new Map<Feature, Set<string>>()
      const collect = (face: Feature, i: number) => {
        let unique = seen.get(face)
        if (!unique) seen.set(face, (unique = new Set()))
        for (let j = i * 9; j < i * 9 + 9; j += 3) {
          const key = xyz.subarray(j, j + 3).join()
          if (unique.has(key)) continue
          unique.add(key)
          face.anchors.push(xyz[j], xyz[j + 1], xyz[j + 2])
        }
      }
      if (features.size === 1) {
        const face = features.values().next().value!
        visitFace(topology, face.role!, (i) => collect(face, i))
      } else
        topology.triangleToFace.forEach((role, i) => {
          const face = features.get(String(role))
          if (face) collect(face, i)
        })
    }
    return Array.from(features.values()).filter(
      (feature) => !visible || visible(feature),
    )
  }
  return {
    resolve,
    ids(features: Feature[]) {
      // A face may span many triangles. Keep one representative in
      // selection order so the active element survives an undo round trip.
      const keys = features.map((feature) => featureKey(mode, feature))
      const wanted = new Set(keys)
      const first = new Map<string, number>()
      for (let id = 1; wanted.size && id <= indices.length / stride; id++) {
        const start = (id - 1) * stride * 3
        const key =
          mode === 'face'
            ? String(topology.triangleToFace[id - 1])
            : featureKey(mode, {
                anchors: Array.from(xyz.subarray(start, start + stride * 3)),
                point: [0, 0, 0],
                elementId: elementId(id),
              })
        if (wanted.delete(key)) first.set(key, id)
      }
      return keys.flatMap((key) => first.get(key) ?? [])
    },
    all() {
      return resolve(
        Array.from({length: indices.length / stride}, (_, i) => i + 1),
      )
    },
    extend(seed: Feature, kind: EdgeSelection) {
      return resolve(edgeSelection(topology, seed.anchors, kind))
    },
    pick(
      gl: WebGLRenderer,
      scene: Scene,
      camera: Camera,
      box: BoxSelectRect,
      radius?: number,
      xray = false,
    ) {
      if (xray && radius === undefined)
        return {
          distanceSq: Infinity,
          features: resolve(
            xrayFeatureIds(
              mesh,
              camera,
              gl.domElement,
              box,
              pickPositions,
              stride,
            ),
          ),
        }
      const {ids, distanceSq} = pickFeatureIds(
        gl,
        scene,
        camera,
        mesh,
        layer,
        box,
        radius,
      )
      return {features: resolve(ids), distanceSq}
    },
    dispose() {
      buffer.dispose()
      layer.material.dispose()
    },
  }
}

export function biasEditDepth(shader: {vertexShader: string}) {
  shader.vertexShader = shader.vertexShader.replace(
    '#include <project_vertex>',
    '#include <project_vertex>\ngl_Position.z -= 0.000002 * gl_Position.w;',
  )
}
