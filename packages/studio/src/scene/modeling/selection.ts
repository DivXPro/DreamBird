import {anchorsAt, type Mode} from './topology'
import {
  BufferGeometry,
  Float32BufferAttribute,
  Mesh,
  LineSegments,
  LineBasicMaterial,
  Points,
  PointsMaterial,
  MeshBasicMaterial,
  type Intersection,
} from 'three'
import {registerEditorOnly} from '../editorOnly'
import type {Camera, Scene, WebGLRenderer} from 'three'
import type {BoxSelectMode, BoxSelectRect} from '../boxSelect'
import {
  biasEditDepth,
  featureKey,
  featureLayer,
  type Feature,
} from './featurePicking'
import {topologyOf} from './mesh'

// A pick is valid only on this mesh and this topology epoch. Draw all triangles
// of the picked face, including disjoint patches around an opening.
export function faceSelection(mesh: Mesh, invalidate: () => void) {
  let state: {
    mode: Mode
    anchors?: number[]
    count?: number
    parts?: number[][]
    epoch: number
    role?: number
    pinned: boolean
    point?: [number, number, number]
    normal?: [number, number, number]
    localX?: number
  } | null = null
  const items = new Map<string, Feature>()
  let layer: ReturnType<typeof featureLayer>
  let clear: (() => void) | undefined
  let clearEdges: (() => void) | undefined
  const subscribers = new Set<() => void>()
  function set(next: typeof state) {
    state = next
    subscribers.forEach((notify) => notify())
  }
  function stop() {
    items.clear()
    layer?.dispose()
    layer = undefined
    clearEdges?.()
    clearEdges = undefined
    clear?.()
    clear = undefined
    if (state) set(null)
  }
  function hit(event?: Intersection, pin = false, additive = false) {
    if (!state || (!pin && state.pinned)) return
    const geometry = mesh.geometry,
      topology = topologyOf(geometry)
    if (!topology || topology.epoch !== state.epoch) {
      stop()
      return
    }
    const role =
      event?.object === mesh && event.faceIndex != null
        ? topology.triangleToFace[event.faceIndex]
        : undefined
    const mode = state.mode
    const local =
      event && role !== undefined
        ? mesh.worldToLocal(event.point.clone())
        : undefined
    const point = pin ? local?.toArray() : undefined
    const anchors =
      local && role !== undefined && (pin || mode !== 'face')
        ? anchorsAt(mesh, role, local, mode)
        : undefined

    if (
      state.role === role &&
      state.pinned === pin &&
      !pin &&
      state.anchors?.join() === anchors?.join()
    )
      return
    if (pin) {
      apply(
        anchors && point && role !== undefined
          ? [{role, anchors, point, normal: event?.face?.normal.toArray()}]
          : [],
        additive ? 'toggle' : 'replace',
      )
    } else refresh(false, role, anchors)
  }
  function apply(features: Feature[], action: BoxSelectMode | 'toggle') {
    if (!state) return
    if (action === 'replace') items.clear()
    for (const feature of features) {
      const key = featureKey(state.mode, feature)
      if (action === 'subtract' || (action === 'toggle' && items.has(key)))
        items.delete(key)
      else items.set(key, feature)
    }
    refresh(true)
  }
  function pick(
    gl: WebGLRenderer,
    scene: Scene,
    camera: Camera,
    rect: BoxSelectRect,
    action: BoxSelectMode | 'toggle',
    radius?: number,
  ) {
    if (!state || (radius !== undefined && state.mode === 'face')) return false
    if (topologyOf(mesh.geometry)?.epoch !== state.epoch) {
      stop()
      return false
    }
    layer ??= featureLayer(mesh, state.mode)
    if (!layer) return false
    const features = layer.pick(gl, scene, camera, rect, radius)
    // Let the surface raycast handle clicks farther from a point or edge.
    if (radius !== undefined && !features.length) return false
    apply(features, action)
    return true
  }
  function refresh(pin: boolean, role?: number, anchors?: number[]) {
    if (!state) return
    const mode = state.mode
    const geometry = mesh.geometry
    const topology = topologyOf(geometry)!
    clear?.()
    clear = undefined
    const selected = Array.from(items.values())
    const active = selected.at(-1)
    const vertices = new Map<string, number[]>()
    for (const item of selected) {
      for (let i = 0; i < item.anchors.length; i += 3) {
        const v = item.anchors.slice(i, i + 3)
        vertices.set(v.join(), v)
      }
    }
    set({
      epoch: state.epoch,
      mode,
      pinned: !!active,
      count: selected.length,
      parts: selected.map((item) => item.anchors),
      anchors: active
        ? Array.from(vertices.values()).flat()
        : pin
          ? undefined
          : anchors,
      role: pin ? active?.role : role,
      point: active?.point,
      normal: active?.normal,
      localX: active?.point[0],
    })
    const index = geometry.index
    if (!index || (pin && !active) || (!pin && role === undefined)) return
    const roles = new Set(pin ? selected.map((s) => s.role) : [role])
    const coords = pin ? selected.flatMap((s) => s.anchors) : anchors
    if (mode !== 'face' && !coords) return
    const positions: number[] = []
    const attribute = geometry.getAttribute('position')
    if (mode === 'face')
      topology.triangleToFace.forEach((id, i) => {
        if (!roles.has(id)) return
        for (let j = 0; j < 3; j++) {
          const v = index.getX(i * 3 + j)
          positions.push(
            attribute.getX(v),
            attribute.getY(v),
            attribute.getZ(v),
          )
        }
      })
    const overlay = new BufferGeometry().setAttribute(
      'position',
      new Float32BufferAttribute(mode === 'face' ? positions : coords!, 3),
    )
    const color = pin ? 0xffb85f : 0x56e4ca
    const highlight =
      mode === 'vertex'
        ? new Points(
            overlay,
            new PointsMaterial({
              color,
              size: 12,
              sizeAttenuation: false,
              transparent: true,
              depthWrite: false,
              toneMapped: false,
            }),
          )
        : mode === 'edge'
          ? new LineSegments(
              overlay,
              new LineBasicMaterial({
                color,
                transparent: true,
                depthWrite: false,
                toneMapped: false,
              }),
            )
          : new Mesh(
              overlay,
              new MeshBasicMaterial({
                color,
                transparent: true,
                opacity: 0.44,
                polygonOffset: true,
                polygonOffsetFactor: -2,
                polygonOffsetUnits: -1,
                depthWrite: false,
                toneMapped: false,
              }),
            )
    if (mode !== 'face') highlight.material.onBeforeCompile = biasEditDepth
    highlight.renderOrder = 1
    highlight.raycast = () => {}
    const remove = registerEditorOnly(highlight)
    mesh.add(highlight)
    invalidate()
    clear = () => {
      mesh.remove(highlight)
      remove()
      highlight.geometry.dispose()
      highlight.material.dispose()
      invalidate()
    }
  }
  function showEdges(mode: Mode) {
    const current = topologyOf(mesh.geometry)
    if (!current) return
    // Make flat loop cuts and insets visible in edit mode. Use only
    // authored edges, never triangle diagonals or hidden back edges.
    const attr = mesh.geometry.getAttribute('position')
    const positions = new Float32Array(current.edgeEndpoints.length * 3)
    current.edgeEndpoints.forEach((v, i) => {
      positions[3 * i] = attr.getX(v)
      positions[3 * i + 1] = attr.getY(v)
      positions[3 * i + 2] = attr.getZ(v)
    })
    const lines = new LineSegments(
      new BufferGeometry().setAttribute(
        'position',
        new Float32BufferAttribute(positions, 3),
      ),
      new LineBasicMaterial({
        color: 0x203746,
        transparent: true,
        opacity: 0.82,
        depthWrite: false,
        toneMapped: false,
      }),
    )
    lines.material.onBeforeCompile = biasEditDepth
    lines.raycast = () => {}
    const remove = registerEditorOnly(lines)
    mesh.add(lines)
    // The authored edge buffer already contains every selectable endpoint.
    // Reuse it for the dots and release the shared geometry only once.
    const dots =
      mode === 'vertex'
        ? new Points(
            lines.geometry,
            new PointsMaterial({
              color: 0x122531,
              size: 6,
              sizeAttenuation: false,
              depthWrite: false,
              transparent: true,
              toneMapped: false,
            }),
          )
        : undefined
    if (dots) {
      dots.material.onBeforeCompile = lines.material.onBeforeCompile
      dots.raycast = () => {}
      mesh.add(dots)
    }
    const removeDots = dots && registerEditorOnly(dots)
    clearEdges = () => {
      if (dots) {
        mesh.remove(dots)
        removeDots?.()
        dots.material.dispose()
      }
      mesh.remove(lines)
      remove()
      lines.geometry.dispose()
      lines.material.dispose()
      invalidate()
    }
    invalidate()
    return current.epoch
  }
  return {
    mesh,
    // Only restore on the same committed revision, after rolling back a preview.
    snapshot() {
      const saved = Array.from(items.values())
      const mode = state?.mode
      return () => {
        if (!mode) return
        stop()
        this.toggle(mode)
        apply(saved, 'replace')
      }
    },
    hit,
    pick,
    stop,
    toggle(mode: Mode = 'face') {
      const active = state?.mode
      stop()
      if (active === mode) return
      const epoch = showEdges(mode)
      if (epoch !== undefined) set({mode, epoch, pinned: false})
    },
    showPreviewEdges() {
      stop()
      showEdges('edge')
    },
    subscribe(listener: () => void) {
      subscribers.add(listener)
      return () => {
        subscribers.delete(listener)
      }
    },
    read: () => state,
  }
}
export type FaceSelection = ReturnType<typeof faceSelection>
