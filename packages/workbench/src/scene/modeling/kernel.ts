import {encodeTopology, decodeTopology} from './topologyBinary'
import {readAssetBytes} from './importBytes'
import {maxTriangles, maxImportBytes} from './limits'
import {BindingError} from './expressions'
import type {EditableRequest, EditableResult} from './editable'
import {
  isEditableMeshBuffers,
  unpackEditableMesh,
  type EditableRequestBuffers,
  type EditableResultBuffers,
} from './editableBuffers'
import {projectTopology, indexedTopology} from './editablePacket'
import {operationCode} from './recipes'
import {appendWires, isWires} from './wires'
import {
  box,
  meshEditOps,
  faceEdit,
  profileXZ,
  resolveBindings,
  scaleAxes,
  stackConflict,
  validEffect,
  booleanOps,
  type Effect,
  validSize,
  validPoints,
  validMesh,
  fits,
  type Dimensions,
  type Shape,
  type Offset,
} from './document'
// Worker messages and WASM opcodes are versioned together.
export const modelingProtocol = 25
export const modelingWorkerProtocol = 26
export const patchStart = 65536
export const bevelStart = 8192
export const profileSideStart = 512
export const faceRoles = [
  'front',
  'back',
  'right',
  'left',
  'top',
  'bottom',
  'jambLeft',
  'jambRight',
  'lintel',
  'sill',
] as const
export const outputFormats = [
  'json',
  'svg',
  'png',
  'obj',
  'stl',
  '3mf',
  'step',
  'glb',
] as const
export type GeometryRequest = {
  format: (typeof outputFormats)[number]
  height?: number
  peer?: number[]
}
export type Packet = {
  editable?: EditableResultBuffers
  vertexIds?: Uint32Array
  edgeIds?: Uint32Array
  wires?: {vertices: number; edges: number; isolated: Uint32Array}
  caps?: number[]
  remap?: [number, number][]
  origins?: Record<number, string>
  tags?: Record<number, string[]>
  colors?: Float32Array
  artifact?: Uint8Array
  offset?: Offset
  positions: Float32Array
  normals: Float32Array
  uv: Float32Array
  indices: Uint32Array
  triangleToFace: Uint32Array
  edgeEndpoints: Uint32Array
}
type Exports = {
  memory: WebAssembly.Memory
  abi_version(): number
  packet_bytes(): number
  crossing_edges(): number
  evaluate_mesh_binary(): number
  evaluate_editable_binary(): number
  evaluate_box(w: number, h: number, d: number): number
  reserve_openings(n: number): number
  evaluate_wall(w: number, h: number, d: number): number
  reserve_points(n: number): number
  evaluate_profile(height: number, bevel: number): number
  evaluate_bevel(w: number, h: number, d: number, bevel: number): number
  reserve_stream(n: number): number
  base_origins(
    w: number,
    h: number,
    d: number,
    profile: boolean,
    bevel: boolean,
  ): number
  modify(
    op: number,
    asset: number,
    format: number,
    id: number,
    bound: boolean,
  ): number
  frame_packet(): number
  frame_cost(): number
  trim_prefix(count: number): void
  checkpoint(): number
  restore(index: number, token: number): number
  reserve_recipe(length: number): number
  geometry_output(kind: number, height: number, peerPoints: number): number
  response_ptr(): number
  response_bytes(): number
  release(): void
}
export class InvalidGeometry extends Error {
  constructor(
    readonly crossing?: [number, number],
    readonly effectId?: string,
    readonly detail?: string,
  ) {
    super(detail ?? 'Invalid geometry')
  }
}
function solve(
  api: Exports,
  {width: w, height: h, depth: d}: Dimensions,
  shape: Shape,
) {
  if (shape.kind === 'mesh') {
    if (shape.bevel || !validMesh(shape.data)) throw new InvalidGeometry()
    const encoded = encodeTopology(shape.data)
    bytes(api, encoded.length).set(encoded)
    return api.evaluate_mesh_binary()
  }
  if (shape.kind === 'profile') {
    if (!validPoints(shape.points)) throw new InvalidGeometry()
    const n = shape.points.length
    const ptr = api.reserve_points(n) >>> 0
    if (!ptr || ptr % 8 || ptr + 16 * n > api.memory.buffer.byteLength)
      throw new Error('Invalid profile input slot')
    const view = new Float64Array(api.memory.buffer, ptr, n * 2)
    shape.points.forEach(({x, z}, i) => {
      view[i * 2] = x
      view[i * 2 + 1] = z
    })
    return api.evaluate_profile(h, shape.bevel ?? 0)
  }
  const cuts = shape.openings ?? []
  if (!fits({width: w, height: h, depth: d}, cuts)) throw new InvalidGeometry()
  const enabled = cuts.filter((c) => c.enabled)
  if (!enabled.length)
    return shape.bevel
      ? api.evaluate_bevel(w, h, d, shape.bevel)
      : api.evaluate_box(w, h, d)
  const ptr = api.reserve_openings(enabled.length) >>> 0
  if (
    !ptr ||
    ptr % 8 ||
    ptr + 32 * enabled.length > api.memory.buffer.byteLength
  )
    throw new Error('Invalid opening input slot')
  const view = new Float64Array(api.memory.buffer, ptr, enabled.length * 4)
  enabled.forEach((c, i) =>
    view.set([c.width, c.height, c.centerX, c.bottom], i * 4),
  )
  return shape.bevel
    ? api.evaluate_bevel(w, h, d, shape.bevel)
    : api.evaluate_wall(w, h, d)
}
// Anchor triples lead the tool stream, so Rust can resolve construction
// paths in place. A zero part count selects the unique tagged patch.
function faceTool(
  api: Exports,
  effect: Extract<
    Effect,
    {
      kind:
        | 'duplicateFaces'
        | 'faceDetail'
        | 'shell'
        | 'bridge'
        | 'facePaint'
        | 'meshEdit'
    }
  >,
  a: number,
  b = 0,
) {
  if ('selector' in effect && effect.selector) {
    sendNames(api, [effect.selector])
    return [0, a, b]
  }
  const n = effect.anchors.length / 3
  const sizes =
    effect.kind === 'bridge'
      ? [effect.firstSize, n - effect.firstSize]
      : 'parts' in effect && effect.parts
        ? effect.parts
        : [n]
  return [
    ...effect.anchors,
    ...sizes.flatMap((size) => [size, 0, 0]),
    sizes.length,
    a,
    b,
  ]
}
function bytes(api: Exports, n: number) {
  const ptr = api.reserve_recipe(n) >>> 0
  if (!ptr || ptr + n > api.memory.buffer.byteLength)
    throw new InvalidGeometry()
  return new Uint8Array(api.memory.buffer, ptr, n)
}
function sendNames(api: Exports, names: string[]) {
  const encoded = new TextEncoder().encode(JSON.stringify(names))
  bytes(api, encoded.length).set(encoded)
}
function response(api: Exports, ok: boolean, borrow = false) {
  const ptr = api.response_ptr() >>> 0
  const n = api.response_bytes() >>> 0
  if (
    !ptr ||
    !n ||
    n > 32 * 1024 * 1024 ||
    ptr + n > api.memory.buffer.byteLength
  )
    throw new InvalidGeometry()
  const data = new Uint8Array(api.memory.buffer, ptr, n)
  if (!ok)
    throw new InvalidGeometry(
      undefined,
      undefined,
      new TextDecoder().decode(data.subarray(0, 1024)),
    )
  return borrow ? data : data.slice()
}
function program(
  api: Exports,
  e: Extract<Effect, {kind: 'operation' | 'recipe'}>,
  resource?: Uint8Array,
) {
  const code = e.kind === 'operation' ? operationCode(e) : e.code
  const asset = e.kind === 'recipe' ? e.asset : undefined
  const text = new TextEncoder().encode(code)
  let binary: Uint8Array
  try {
    binary = resource ?? (asset ? readAssetBytes(asset) : new Uint8Array())
  } catch {
    throw new InvalidGeometry()
  }
  if (binary.length > maxImportBytes) throw new InvalidGeometry()
  const view = bytes(api, binary.length + text.length)
  view.set(binary)
  view.set(text, binary.length)
  return api.modify(
    27,
    binary.length,
    asset ? ['glb', 'obj', 'stl'].indexOf(asset.format) : 0,
    0,
    false,
  )
}
function artifact(api: Exports, request: GeometryRequest) {
  const peer = request.peer ?? []
  if (
    peer.length % 9 ||
    peer.length > maxTriangles * 9 ||
    !peer.every(Number.isFinite)
  )
    throw new InvalidGeometry()
  if (peer.length)
    bytes(api, 8 * peer.length).set(
      new Uint8Array(new Float64Array(peer).buffer),
    )
  const ok = api.geometry_output(
    outputFormats.indexOf(request.format),
    request.height ?? 0,
    peer.length / 3,
  )
  return response(api, !!ok)
}
function applyEffect(
  api: Exports,
  effect: Effect,
  shape: Shape,
  size: Dimensions,
  resource?: Uint8Array,
) {
  let op: number, tool: number[]
  switch (effect.kind) {
    case 'operation':
    case 'recipe':
      return program(api, effect, resource)
    case 'constraint':
      op = 26
      tool = [
        'XYZ'.indexOf(effect.axis),
        ['above', 'below', 'center', 'min', 'max'].indexOf(effect.mode),
        effect.gap,
        ...effect.bounds,
      ]
      break
    case 'mirror':
      op = 11
      tool = [
        'XYZ'.indexOf(effect.axis),
        effect.keep ? 2 : 1,
        effect.offset,
        0,
        ...(effect.tilt ?? [0, 0]),
      ]
      break
    case 'linearArray':
      op = 12
      tool = [
        'XYZ'.indexOf(effect.axis),
        effect.count,
        effect.spacing,
        0,
        ...(effect.tilt ?? [0, 0]),
      ]
      break
    case 'radialArray':
      op = 13
      tool = [
        'XYZ'.indexOf(effect.axis),
        effect.count,
        effect.radius,
        effect.step,
        ...(effect.tilt ?? [0, 0]),
      ]
      break
    case 'sweep':
    case 'loft':
    case 'bezierSweep':
    case 'arcSweep':
    case 'nurbsSweep':
    case 'compositeSweep':
    case 'revolve': {
      op = {
        sweep: 14,
        loft: 15,
        bezierSweep: 16,
        arcSweep: 17,
        revolve: 18,
        nurbsSweep: 19,
        compositeSweep: 20,
      }[effect.kind]
      const base = profileXZ(shape, size)
      const n = base.length / 2
      const segments =
        effect.kind === 'loft'
          ? effect.levels.length
          : 'segments' in effect
            ? effect.segments
            : 0
      // Revolves may collapse axis vertices and omit caps. Their exact
      // triangle budget is checked in the kernel after inspecting the profile.
      if (effect.kind !== 'revolve') {
        const spans =
          effect.kind === 'loft'
            ? effect.levels.length
            : effect.kind === 'sweep'
              ? effect.path.length / 3
              : segments
        if (2 * n * (spans + 1) - 4 > maxTriangles) throw new InvalidGeometry()
      }
      const data = [n, segments, effect.kind === 'revolve' ? effect.angle : 0]
      if (effect.kind === 'revolve') data.push(effect.radius, 0, 0)
      for (let i = 0; i < base.length; i += 2)
        data.push(base[i], 0, base[i + 1])
      if (effect.kind === 'nurbsSweep') {
        data.push(
          effect.degree,
          effect.weights.length,
          0,
          0,
          0,
          0,
          ...effect.path,
        )
        for (const w of effect.weights) data.push(w, 0, 0)
        for (const u of effect.knots) data.push(u, 0, 0)
      } else if ('path' in effect) data.push(...effect.path)
      if (effect.kind === 'loft')
        for (const level of effect.levels) {
          data.push(
            level.x,
            level.y,
            level.z,
            level.sx,
            level.sz,
            level.points ? 1 : 0,
          )
          if (level.points) {
            if (level.points.length !== base.length) throw new InvalidGeometry()
            for (let i = 0; i < base.length; i += 2)
              data.push(level.points[i], 0, level.points[i + 1])
          }
        }
      tool = data
      break
    }
    case 'boolean':
      op = booleanOps.indexOf(effect.operation)
      tool = effect.triangles
      break
    case 'meshEdit':
      op = 30 + meshEditOps.indexOf(effect.op)
      tool = faceEdit(effect.op)
        ? faceTool(api, effect, 0)
        : effect.amount === undefined
          ? effect.anchors
          : [...effect.anchors, effect.amount, 0, 0]
      break
    case 'rotate':
    case 'scale': {
      op = effect.kind === 'rotate' ? 23 : 24
      const {anchors, basis, pivot} = effect
      // Keep anchors first for reference resolution. Extended operations
      // store packed pivot data, local-to-operation columns and anchor count.
      tool = [...anchors]
      let mode = 0
      if (basis || pivot) {
        mode = pivot ? {cursor: 2, active: 3, individual: 4}[pivot.kind] : 1
        if (pivot) tool.push(...pivot.values)
        while (tool.length % 3) tool.push(0)
        tool.push(
          ...(basis ?? [1, 0, 0, 0, 1, 0, 0, 0, 1]),
          anchors.length / 3,
          0,
          0,
        )
      }
      tool.push(
        scaleAxes.indexOf(effect.axis),
        effect.kind === 'rotate' ? effect.angle : effect.factor,
        mode,
      )
      break
    }
    case 'planeCut':
      op = 25
      tool = ['XYZ'.indexOf(effect.axis), effect.offset, 0]
      break
    case 'move':
      op = 3
      tool = [...effect.anchors, ...effect.delta]
      break
    case 'split':
      op = 4
      tool = effect.anchors
      break
    case 'facePaint': {
      op = 28
      const selection = faceTool(api, effect, effect.material ? 1 : 0)
      tool = [
        ...selection.slice(0, -3),
        ...effect.color,
        ...selection.slice(-3),
      ]
      break
    }
    case 'duplicateFaces':
      op = 46
      tool = [...faceTool(api, effect, 0), ...effect.delta]
      break
    case 'faceDetail':
      op = 5
      tool = faceTool(api, effect, effect.inset, effect.depth)
      break
    case 'bevelEdges':
      op = 7
      tool = [...effect.anchors, effect.width, 0, 0]
      break
    case 'loopCut':
      op = 8
      tool = [...effect.anchors, effect.ratio, 0, 0]
      break
    case 'weld':
      op = 9
      tool = effect.anchors
      break
    case 'bridge':
      op = 10
      tool = faceTool(api, effect, 0)
      break
    case 'shell':
      op = 21
      tool = faceTool(api, effect, effect.thickness)
      break
    case 'fillet':
      op = 22
      tool = [...effect.anchors, effect.radius, effect.segments, 0]
      break
    case 'edgeBevel':
      op = 6
      tool = [...effect.anchors, effect.width, 0, 0]
      break
  }
  if (
    (effect.kind === 'move' ||
      effect.kind === 'rotate' ||
      effect.kind === 'scale') &&
    effect.radius !== undefined
  ) {
    op = effect.kind === 'move' ? 43 : effect.kind === 'rotate' ? 44 : 45
    tool.push(effect.radius, 0, 0)
  }
  if (!tool.length || tool.length % 3) throw new InvalidGeometry()
  const start = api.reserve_stream(tool.length / 3) >>> 0
  if (
    !start ||
    start % 8 ||
    start + tool.length * 8 > api.memory.buffer.byteLength
  )
    throw new InvalidGeometry()
  new Float64Array(api.memory.buffer, start, tool.length).set(tool)
  const refs = 'refs' in effect ? effect.refs : undefined
  if (refs) sendNames(api, refs)
  return api.modify(op, 0, 0, Number(effect.id.slice(2)), !!refs)
}

// JS owns the document keys. A token identifies an immutable Rust frame,
// including the original polygons and their corner attributes.
type Checkpoint = {key: string; token: number; bytes: number}
function replay(
  api: Exports,
  prefix: Checkpoint[],
  last: number,
  budget: number,
) {
  let index = 0
  return (input: unknown, evaluate: () => void) => {
    const cacheable = index < last && budget > 0
    const key = cacheable ? JSON.stringify(input) : ''
    const hit = prefix[index]
    if (cacheable && hit?.key === key && api.restore(index, hit.token)) {
      index++
      budget -= hit.bytes
      return
    }
    prefix.length = index
    api.trim_prefix(index)
    evaluate()
    if (!cacheable) return
    const bytes = (api.frame_cost() >>> 0) + key.length * 2
    if (bytes <= budget) {
      const token = api.checkpoint()
      if (token) {
        prefix.push({key, token, bytes})
        index++
        budget -= bytes
        return
      }
    }
    budget = 0
  }
}

function runEdit(
  api: Exports,
  request:
    | EditableRequest
    | {
        mesh: EditableRequest['mesh']
        expectedGeneration: number
        commands: (Effect & {op: string})[]
      },
): EditableResult {
  try {
    const encoded = encodeTopology(request)
    bytes(api, encoded.length).set(encoded)
    // Decode before release. No view onto WASM memory escapes this call.
    return decodeTopology(
      response(api, !!api.evaluate_editable_binary(), true),
    ) as EditableResult
  } catch (error) {
    if (error instanceof InvalidGeometry) throw error
    throw new InvalidGeometry(
      undefined,
      undefined,
      'Invalid binary topology frame',
    )
  }
}
// The stock Worker passes the binary envelope through unchanged. The returned
// copy can be transferred to the caller after releasing the WASM slots.
export function bindTopologyFrame(instance: WebAssembly.Instance) {
  const api = instance.exports as unknown as Exports
  if (
    api.abi_version() !== modelingProtocol ||
    typeof api.evaluate_editable_binary !== 'function'
  )
    throw new Error('Unsupported modeling ABI')
  return (frame: Uint8Array) => {
    try {
      bytes(api, frame.length).set(frame)
      return response(api, !!api.evaluate_editable_binary())
    } finally {
      api.release()
    }
  }
}
export function bindTopology(instance: WebAssembly.Instance) {
  const api = instance.exports as unknown as Exports
  if (
    api.abi_version() !== modelingProtocol ||
    typeof api.evaluate_editable_binary !== 'function'
  )
    throw new Error('Unsupported modeling ABI')
  return (request: EditableRequest | EditableRequestBuffers) => {
    try {
      const mesh = isEditableMeshBuffers(request.mesh)
        ? unpackEditableMesh(request.mesh)
        : request.mesh
      return runEdit(api, {...request, mesh})
    } finally {
      api.release()
    }
  }
}
// Validate the contiguous XYZ, normal and UV block in one pass. A callback
// per scalar boxes millions of values on large WASM frames.
function finiteBuffer(values: Float32Array) {
  for (let i = 0; i < values.length; i++)
    if (!Number.isFinite(values[i])) return false
  return true
}
function validIndices(values: Uint32Array, limit: number) {
  for (let i = 0; i < values.length; i++) if (values[i] >= limit) return false
  return true
}

export function bindKernel(
  instance: WebAssembly.Instance,
  cacheBytes = 8 * 1024 * 1024,
) {
  const prefix: Checkpoint[] = []
  const api = instance.exports as unknown as Exports
  if (
    api.abi_version() !== modelingProtocol ||
    typeof api.evaluate_mesh_binary !== 'function' ||
    typeof api.evaluate_editable_binary !== 'function'
  )
    throw new Error('Unsupported modeling ABI')
  return (
    size: Dimensions,
    shape: Shape = box,
    request?: GeometryRequest,
    imports?: ReadonlyMap<string, Uint8Array>,
  ): Packet => {
    if (!validSize(size)) throw new InvalidGeometry()
    try {
      shape = resolveBindings({size, shape}).shape
    } catch (error) {
      if (error instanceof BindingError)
        throw new InvalidGeometry(undefined, error.id, error.message)
      throw error
    }
    const read = (modified: boolean): Packet => {
      const ptr = api.frame_packet() >>> 0
      if (!ptr) throw new InvalidGeometry()
      const bytes = api.packet_bytes() >>> 0
      const memory = api.memory.buffer
      if (
        ptr % 4 ||
        bytes < 12 ||
        bytes > 32 * 1024 * 1024 ||
        ptr + bytes > memory.byteLength
      )
        throw new Error('Invalid modeling result')
      const [v, t, e] = new Uint32Array(memory, ptr, 3)
      const colored = bytes === 4 * (3 + 11 * v + 4 * t + 2 * e)
      if (
        !v ||
        !t ||
        t > maxTriangles ||
        !e ||
        bytes !== 4 * (3 + (colored ? 11 : 8) * v + 4 * t + 2 * e)
      )
        throw new Error('Invalid modeling layout')
      const data = memory.slice(ptr + 12, ptr + bytes)
      const [tags, origins, caps, remap] = JSON.parse(
        new TextDecoder().decode(response(api, true)),
      )
      const packet: Packet = {
        tags,
        origins,
        ...(caps?.length ? {caps} : {}),
        ...(remap?.length ? {remap} : {}),
        ...(colored
          ? {colors: new Float32Array(data, 32 * v + 16 * t + 8 * e, 3 * v)}
          : {}),
        offset: shape.offset,
        positions: new Float32Array(data, 0, 3 * v),
        normals: new Float32Array(data, 12 * v, 3 * v),
        uv: new Float32Array(data, 24 * v, 2 * v),
        indices: new Uint32Array(data, 32 * v, 3 * t),
        triangleToFace: new Uint32Array(data, 32 * v + 12 * t, t),
        edgeEndpoints: new Uint32Array(data, 32 * v + 16 * t, 2 * e),
      }
      const end =
        shape.kind === 'box'
          ? 6 + 4 * (shape.openings ?? []).filter((c) => c.enabled).length
          : 6
      if (
        !finiteBuffer(new Float32Array(data, 0, 8 * v)) ||
        (packet.colors && !finiteBuffer(packet.colors)) ||
        !validIndices(packet.indices, v) ||
        !validIndices(packet.edgeEndpoints, v)
      )
        throw new Error('Invalid modeling buffers')
      const profileCount = shape.kind === 'profile' ? shape.points.length : 0
      const bevelEnd =
        bevelStart + (shape.kind === 'profile' ? profileCount : 20)
      const faces = packet.triangleToFace
      for (let k = 0; k < faces.length; k++) {
        const i = faces[k]
        if (modified) {
          if (i >= patchStart && i < patchStart + t) continue
        } else if (
          i < end ||
          (shape.bevel && i >= bevelStart && i < bevelEnd) ||
          (i >= profileSideStart && i < profileSideStart + profileCount)
        )
          continue
        throw new Error('Invalid modeling buffers')
      }
      return packet
    }
    try {
      const conflict = stackConflict(shape)
      if (conflict) throw new InvalidGeometry(undefined, conflict)
      const {effects, wires, ...base} = shape
      if (wires && request)
        throw new InvalidGeometry(
          undefined,
          undefined,
          'Separate loose points and edges before solid export',
        )
      if (base.bevelDisabled) base.bevel = undefined
      let active = effects?.filter((e) => e.enabled) ?? []
      if (base.editable) {
        if (base.kind !== 'mesh' || wires) throw new InvalidGeometry()
        let result = runEdit(api, {
          mesh: base.editable,
          commands: [{op: 'inspect'}],
          expectedGeneration: base.editable.generation,
        })
        // Evaluate the loose graph together with its faces. Generated copies
        // are a transient projection and never become the editable base.
        while (active.length) {
          const effect = active[0]
          if (
            effect.kind !== 'mirror' &&
            effect.kind !== 'linearArray' &&
            effect.kind !== 'radialArray'
          )
            break
          if (!validEffect(effect))
            throw new InvalidGeometry(undefined, effect.id)
          try {
            result = runEdit(api, {
              mesh: result.mesh,
              expectedGeneration: result.mesh.generation,
              commands: [{...effect, op: effect.kind}],
            })
          } catch (error) {
            if (error instanceof InvalidGeometry)
              throw new InvalidGeometry(undefined, effect.id, error.detail)
            throw error
          }
          active = active.slice(1)
        }
        const projected = projectTopology(result)
        projected.offset = shape.offset
        if (!active.length && !request) return projected
        if (projected.wires || !result.diagnostics.solid)
          throw new InvalidGeometry(
            undefined,
            active[0]?.id,
            'A closed solid without loose elements is required',
          )
        base.data = indexedTopology(projected)
        delete base.editable
        delete base.editableSource
      }
      const stage = replay(
        api,
        prefix,
        active.length,
        Math.min(cacheBytes, 8 * 1024 * 1024),
      )
      stage([size, base], () => {
        if (solve(api, size, base)) {
          if (base.kind !== 'mesh') {
            sendNames(
              api,
              base.kind === 'profile'
                ? base.points.map((p) => p.id)
                : [
                    'box',
                    ...(base.openings ?? [])
                      .filter((c) => c.enabled)
                      .map((c) => c.id),
                  ],
            )
            if (
              !api.base_origins(
                size.width,
                size.height,
                size.depth,
                base.kind === 'profile',
                !!base.bevel,
              )
            )
              throw new InvalidGeometry()
          }
          return
        }
        const edges = api.crossing_edges() >>> 0
        if (edges && shape.kind === 'profile') {
          const [a, b] = new Uint32Array(api.memory.buffer, edges, 2)
          if (a < b && b < shape.points.length)
            throw new InvalidGeometry([a, b])
        }
        throw new InvalidGeometry()
      })
      for (const effect of active) {
        try {
          const resource =
            effect.kind === 'recipe' && effect.asset
              ? imports?.get(effect.asset.data)
              : undefined
          if (!validEffect(effect, resource)) throw new InvalidGeometry()
          stage(effect, () => {
            if (applyEffect(api, effect, shape, size, resource)) return
            // The inspector localizes native modifier failures by step.
            if (
              effect.kind === 'recipe' ||
              effect.kind === 'operation' ||
              ('refs' in effect && effect.refs)
            )
              response(api, false)
            throw new InvalidGeometry()
          })
        } catch (error) {
          if (error instanceof InvalidGeometry)
            throw new InvalidGeometry(error.crossing, effect.id, error.detail)
          throw error
        }
      }
      const packet = read(base.kind === 'mesh' || active.length > 0)
      if (wires !== undefined && !isWires(wires, packet.positions))
        throw new InvalidGeometry()
      if (request) packet.artifact = artifact(api, request)
      return wires ? appendWires(packet, wires) : packet
    } finally {
      api.release()
    }
  }
}
