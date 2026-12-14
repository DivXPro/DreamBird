import {anchorsAt, type Mode} from './topology'
import {
  DoubleSide,
  FrontSide,
  BufferGeometry,
  type BufferAttribute,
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
import {hideWireLayers, topologyOf} from './mesh'
import type {EdgeSelection} from './edgeSelection'

// A pick is valid only on this mesh and this topology epoch. Draw all triangles
// of the picked face, including disjoint patches around an opening.
export function faceSelection(mesh: Mesh, invalidate: () => void) {
  let state: {
    mode: Mode
    xray: boolean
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
  let xray = false
  const items = new Map<string, Feature>()
  const hiddenVertices = new Set<string>()
  const hiddenEdges = new Set<string>()
  const hiddenFaces = new Set<number>()
  let originalIndex: BufferAttribute | null = null
  let visibleTriangles: number[] | undefined
  let visibleVertices: Set<string> | undefined
  let visibleEdges: Set<string> | undefined
  const visible = (mode: Mode, feature: Feature) => {
    const vertices: string[] = []
    for (let i = 0; i < feature.anchors.length; i += 3)
      vertices.push(feature.anchors.slice(i, i + 3).join())
    if (vertices.some((v) => hiddenVertices.has(v))) return false
    if (
      mode === 'vertex' &&
      visibleVertices &&
      !visibleVertices.has(vertices[0])
    )
      return false
    if (
      mode === 'edge' &&
      visibleEdges &&
      !visibleEdges.has(featureKey('edge', feature))
    )
      return false
    if (
      mode === 'face' &&
      feature.role !== undefined &&
      hiddenFaces.has(feature.role)
    )
      return false
    if (mode === 'edge' && hiddenEdges.has(featureKey('edge', feature)))
      return false
    if (mode === 'face' && hiddenEdges.size && vertices.length === 3)
      for (let i = 0; i < vertices.length; i++)
        for (let j = i + 1; j < vertices.length; j++)
          if (hiddenEdges.has([vertices[i], vertices[j]].sort().join('|')))
            return false
    return true
  }
  const makeLayer = (mode: Mode) =>
    featureLayer(
      mesh,
      mode,
      originalIndex ? (f) => visible(mode, f) : undefined,
    )
  let layer: ReturnType<typeof featureLayer>
  let clear: (() => void) | undefined
  let clearEdges: (() => void) | undefined
  const subscribers = new Set<() => void>()
  function set(next: typeof state) {
    state = next
    subscribers.forEach((notify) => notify())
  }
  function stop() {
    if (
      originalIndex &&
      state &&
      topologyOf(mesh.geometry)?.epoch === state.epoch
    )
      mesh.geometry.setIndex(originalIndex)
    originalIndex = null
    visibleTriangles = undefined
    visibleVertices = undefined
    visibleEdges = undefined
    hiddenVertices.clear()
    hiddenEdges.clear()
    hiddenFaces.clear()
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
    const topology = currentTopology()
    if (!topology) return
    const role =
      event?.object === mesh && event.faceIndex != null
        ? topology.triangleToFace[
            visibleTriangles?.[event.faceIndex] ?? event.faceIndex
          ]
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
      anchors &&
      originalIndex &&
      !visible(mode, {anchors, role, point: point ?? [0, 0, 0]})
    )
      return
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
  function currentTopology() {
    if (!state) return
    const topology = topologyOf(mesh.geometry)
    if (topology?.epoch === state.epoch) return topology
    stop()
  }
  function select(action: 'all' | 'none' | 'invert' | EdgeSelection) {
    if (!state || !currentTopology()) return false
    if (action === 'none') {
      apply([], 'replace')
      return true
    }
    layer ??= makeLayer(state.mode)
    if (!layer) return false
    if (action === 'loop' || action === 'ring') {
      if (state.mode !== 'edge' || !items.size) return false
      apply(layer.extend(Array.from(items.values()).at(-1)!, action), 'replace')
    } else apply(layer.all(), action === 'invert' ? 'toggle' : 'replace')
    return true
  }
  function pick(
    gl: WebGLRenderer,
    scene: Scene,
    camera: Camera,
    rect: BoxSelectRect,
    action: BoxSelectMode | 'toggle',
    radius?: number,
    extend?: EdgeSelection,
  ) {
    if (!state || !currentTopology() || (extend && state.mode !== 'edge'))
      return false
    layer ??= makeLayer(state.mode)
    if (!layer) return false
    const features = layer.pick(gl, scene, camera, rect, radius, xray)
    // Let the surface raycast handle clicks farther from a point or edge.
    if (radius !== undefined && !features.length) return false
    apply(
      extend && features.length ? layer.extend(features[0], extend) : features,
      action,
    )
    return true
  }
  function linked(seeds: Feature[]) {
    if (!state || !currentTopology() || !seeds.length) return false
    layer ??= makeLayer(state.mode)
    if (!layer) return false
    const all = layer.all()
    const vertices = (feature: Feature) => {
      const keys: string[] = []
      for (let i = 0; i < feature.anchors.length; i += 3)
        keys.push(feature.anchors.slice(i, i + 3).join())
      return keys
    }
    const reached = new Set(seeds.flatMap(vertices))
    const topology = currentTopology()!
    const attr = mesh.geometry.getAttribute('position')
    const links: string[][] = []
    for (let i = 0; i < topology.edgeEndpoints.length; i += 2) {
      const anchors = Array.from(
        topology.edgeEndpoints.slice(i, i + 2),
      ).flatMap((v) => [attr.getX(v), attr.getY(v), attr.getZ(v)])
      if (visible('edge', {anchors, point: [0, 0, 0]}))
        links.push([anchors.slice(0, 3).join(), anchors.slice(3).join()])
    }
    // Face interiors can include triangulation vertices absent from the cage.
    for (const feature of all)
      if (state.mode === 'face') links.push(vertices(feature))
    // Traverse each incident list once, even on long chains whose edges
    // are stored in reverse order.
    const adjacent = new Map<string, string[]>()
    for (const link of links) {
      for (let i = 1; i < link.length; i++) {
        const a = link[i - 1],
          b = link[i]
        if (!adjacent.has(a)) adjacent.set(a, [])
        if (!adjacent.has(b)) adjacent.set(b, [])
        adjacent.get(a)!.push(b)
        adjacent.get(b)!.push(a)
      }
    }
    for (const v of reached)
      for (const n of adjacent.get(v) ?? []) reached.add(n)
    apply(
      all.filter((feature) => vertices(feature).some((v) => reached.has(v))),
      'add',
    )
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
      xray,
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
    const index = topology.indices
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
          const v = index[i * 3 + j]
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
    highlight.material.depthTest = !xray
    if (mode === 'face') highlight.material.side = xray ? DoubleSide : FrontSide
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
    // authored edges, never triangle diagonals.
    const attr = mesh.geometry.getAttribute('position')
    const coords: number[] = []
    const restoreWires = hideWireLayers(mesh)
    const isolated =
      mode === 'vertex' && originalIndex
        ? new Map<string, number[]>()
        : undefined
    for (let i = 0; i < current.edgeEndpoints.length; i += 2) {
      const anchors = Array.from(current.edgeEndpoints.slice(i, i + 2)).flatMap(
        (v) => [attr.getX(v), attr.getY(v), attr.getZ(v)],
      )
      if (isolated) {
        for (const v of [anchors.slice(0, 3), anchors.slice(3)])
          if (visible('vertex', {anchors: v, point: [0, 0, 0]}))
            isolated.set(v.join(), v)
      }
      if (!originalIndex || visible('edge', {anchors, point: [0, 0, 0]}))
        coords.push(...anchors)
    }
    const loose: number[] = []
    for (const i of current.wires?.isolated ?? []) {
      const anchors = [attr.getX(i), attr.getY(i), attr.getZ(i)]
      if (!originalIndex || visible('vertex', {anchors, point: [0, 0, 0]}))
        loose.push(...anchors)
    }
    const positions = new Float32Array(coords)
    const lines = new LineSegments(
      new BufferGeometry().setAttribute(
        'position',
        new Float32BufferAttribute(positions, 3),
      ),
      new LineBasicMaterial({
        color: xray ? 0x3f87bc : 0x203746,
        depthTest: !xray,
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
    // An isolated vertex may have no remaining visible incident edges.
    const dotsGeometry =
      isolated || loose.length
        ? new BufferGeometry().setAttribute(
            'position',
            new Float32BufferAttribute(
              (isolated
                ? Array.from(isolated.values()).flat()
                : mode === 'vertex'
                  ? coords
                  : []
              ).concat(loose),
              3,
            ),
          )
        : lines.geometry
    const dots =
      mode === 'vertex' || loose.length
        ? new Points(
            dotsGeometry,
            new PointsMaterial({
              color: 0x122531,
              depthTest: !xray,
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
      restoreWires?.()
      if (dots) {
        mesh.remove(dots)
        removeDots?.()
        if (dotsGeometry !== lines.geometry) dotsGeometry.dispose()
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
  function visibility(action: 'hide' | 'isolate' | 'unhide') {
    if (!state || !currentTopology()) return false
    const topology = currentTopology()!
    layer ??= makeLayer(state.mode)
    if (!layer) return false
    if (action === 'unhide') {
      hiddenVertices.clear()
      hiddenEdges.clear()
      hiddenFaces.clear()
    } else {
      if (!items.size && action === 'hide') return false
      const targets =
        action === 'hide'
          ? Array.from(items.values())
          : layer.all().filter((f) => !items.has(featureKey(state!.mode, f)))
      for (const feature of targets) {
        if (state.mode === 'face' && feature.role !== undefined)
          hiddenFaces.add(feature.role)
        else if (state.mode === 'edge')
          hiddenEdges.add(featureKey('edge', feature))
        else if (state.mode === 'vertex')
          hiddenVertices.add(feature.anchors.join())
      }
    }
    renderVisibility(topology)
    if (action === 'hide') items.clear()
    refresh(true)
    invalidate()
    return true
  }
  function renderVisibility(
    topology: NonNullable<ReturnType<typeof topologyOf>>,
  ) {
    if (!state) return
    originalIndex ??= mesh.geometry.index as BufferAttribute
    const attr = mesh.geometry.getAttribute('position')
    const indices: number[] = []
    visibleTriangles = []
    topology.triangleToFace.forEach((role, i) => {
      const triangle = Array.from(topology.indices.slice(i * 3, i * 3 + 3))
      const anchors = triangle.flatMap((v) => [
        attr.getX(v),
        attr.getY(v),
        attr.getZ(v),
      ])
      if (visible('face', {role, anchors, point: [0, 0, 0]})) {
        indices.push(...triangle)
        visibleTriangles!.push(i)
      }
    })
    mesh.geometry.setIndex(indices)
    visibleVertices = new Set()
    visibleEdges = new Set()
    for (let i = 0; i < indices.length; i += 3) {
      const keys = indices
        .slice(i, i + 3)
        .map((v) => [attr.getX(v), attr.getY(v), attr.getZ(v)].join())
      keys.forEach((key) => visibleVertices!.add(key))
      for (let j = 0; j < 3; j++)
        visibleEdges.add([keys[j], keys[(j + 1) % 3]].sort().join('|'))
    }
    // Hiding a polygon must not hide unrelated wire components.
    if (hiddenFaces.size && topology.wires) {
      const {vertices, edges} = topology.wires
      const key = (v: number) =>
        [attr.getX(v), attr.getY(v), attr.getZ(v)].join()
      for (let i = attr.count - vertices; i < attr.count; i++)
        visibleVertices.add(key(i))
      const ends = topology.edgeEndpoints
      for (let i = ends.length - edges * 2; i < ends.length; i += 2)
        visibleEdges.add([key(ends[i]), key(ends[i + 1])].sort().join('|'))
    }
    // A lone isolated vertex/edge can remain selectable without a face.
    if (!hiddenFaces.size) {
      visibleVertices = undefined
      visibleEdges = undefined
    }
    if (!hiddenVertices.size && !hiddenEdges.size && !hiddenFaces.size) {
      mesh.geometry.setIndex(originalIndex)
      originalIndex = null
      visibleTriangles = undefined
    }
    layer?.dispose()
    layer = undefined
    clearEdges?.()
    showEdges(state.mode)
  }
  function hiddenSnapshot() {
    const vertices = [...hiddenVertices],
      edges = [...hiddenEdges],
      faces = [...hiddenFaces]
    return () => {
      const topology = currentTopology()
      if (!topology || !(vertices.length || edges.length || faces.length))
        return
      vertices.forEach((v) => hiddenVertices.add(v))
      edges.forEach((e) => hiddenEdges.add(e))
      faces.forEach((f) => hiddenFaces.add(f))
      renderVisibility(topology)
    }
  }
  return {
    mesh,
    // Only restore on the same committed revision, after rolling back a preview.
    snapshot() {
      const restoreHidden = hiddenSnapshot()
      const saved = Array.from(items.values())
      const mode = state?.mode
      return () => {
        if (!mode) return
        stop()
        this.toggle(mode)
        restoreHidden()
        apply(saved, 'replace')
      }
    },
    hit,
    pick,
    select,
    visibility,
    selectedRoles() {
      return Array.from(
        new Set(
          Array.from(items.values()).flatMap((item) =>
            item.role === undefined ? [] : [item.role],
          ),
        ),
      )
    },
    selectRoles(roles: number[]) {
      if (!state || !currentTopology() || state.mode !== 'face') return false
      layer ??= makeLayer(state.mode)
      if (!layer) return false
      const wanted = new Set(roles)
      apply(
        layer
          .all()
          .filter((item) => item.role !== undefined && wanted.has(item.role)),
        'replace',
      )
      return true
    },
    linked() {
      return linked(Array.from(items.values()))
    },
    pickLinked(
      gl: WebGLRenderer,
      scene: Scene,
      camera: Camera,
      rect: BoxSelectRect,
      radius?: number,
    ) {
      if (!state || !currentTopology()) return false
      layer ??= makeLayer(state.mode)
      return layer
        ? linked(layer.pick(gl, scene, camera, rect, radius, xray))
        : false
    },
    capture() {
      if (!state || !currentTopology()) return undefined
      if (!items.size) return {mode: state.mode, ids: [] as number[], xray}
      layer ??= makeLayer(state.mode)
      return {
        mode: state.mode,
        ids: layer?.ids(Array.from(items.values())) ?? [],
        xray,
      }
    },
    resume(mode: Mode, ids: number[], enabled: boolean) {
      stop()
      xray = enabled
      const epoch = showEdges(mode)
      if (epoch === undefined) return
      set({mode, epoch, xray, pinned: false})
      if (!ids.length) return
      layer = makeLayer(mode)
      if (layer) apply(layer.resolve(ids), 'replace')
    },
    toggleXray(enabled = !xray) {
      if (!state || !currentTopology()) return false
      if (enabled === xray) return true
      xray = enabled
      clearEdges?.()
      showEdges(state.mode)
      refresh(true)
      return true
    },
    stop,
    toggle(mode: Mode = 'face') {
      const active = state?.mode
      const restoreHidden = hiddenSnapshot()
      stop()
      if (active === mode) return
      const epoch = showEdges(mode)
      if (epoch !== undefined) {
        set({mode, epoch, xray, pinned: false})
        restoreHidden()
      }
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
