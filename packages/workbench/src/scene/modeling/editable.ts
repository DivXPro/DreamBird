import type {Shape} from './document'
import type {Packet} from './kernel'
export type ElementSet = {
  vertices?: number[]
  edges?: number[]
  faces?: number[]
}
export type EditableRecord = {
  version: 1
  generation: number
  nextId: number
  vertices: {
    id: number
    position: number[]
    color?: number[]
    weights?: number[]
  }[]
  edges: {
    id: number
    vertices: number[]
    sharp?: boolean
    seam?: boolean
    crease?: number
  }[]
  faces: {
    id: number
    vertices: number[]
    material?: number
    smooth?: boolean
    tags?: string[]
    source?: string
    uv?: number[][]
    normals?: number[][]
    colors?: number[][]
  }[]
}
export type Influence = {
  falloff?: 'smooth' | 'linear' | 'constant'
  connected?: boolean
}
export type EditableCommand =
  | {op: 'inspect' | 'validate'}
  | {op: 'createVertex'; position: number[]}
  | {op: 'connect' | 'fill'; vertices: number[]}
  | {op: 'fill'; edges: number[]}
  | {op: 'bridge'; edges: number[]; cuts?: number; twist?: number}
  | {op: 'gridFill'; edges: number[]; span?: number; offset?: number}
  | {op: 'dissolve'; edges: number[]}
  | {
      op: 'bevel'
      edges: number[]
      amount: number
      segments?: number
      profile?: number
    }
  | {op: 'extrude'; faces: number[]; mode: 'region'; delta: number[]}
  | {
      op: 'extrude'
      faces: number[]
      mode: 'individual' | 'normal'
      distance: number
    }
  | {op: 'extrude'; face: number; delta: number[]}
  | {
      op: 'delete'
      mode:
        | 'vertices'
        | 'edges'
        | 'faces'
        | 'onlyFaces'
        | 'onlyEdgesAndFaces'
        | 'loose'
      selection: ElementSet
    }
  | {op: 'duplicate'; selection: ElementSet; matrix?: number[]}
  | {op: 'merge'; vertices: number[]; distance?: number}
  | {op: 'slide'; selection: ElementSet; factor: number}
  | {
      op: 'transform'
      selection: ElementSet
      matrix: number[]
      proportional?: Influence & {radius: number}
    }
export type EditableRequest = {
  mesh: EditableRecord
  commands: EditableCommand[]
  expectedGeneration: number
}
export type EditableResult = {
  mesh: EditableRecord
  selection: ElementSet
  remap: Record<string, number[]>
  diagnostics: {
    solid: boolean
    boundary: number[]
    nonManifold: number[]
    inconsistent?: number[]
    nonManifoldVertices?: number[]
    intersections?: number[][]
    incomplete?: boolean
  }
  triangles: number[][]
} // triangles: [faceId, cornerIndexA,cornerIndexB,cornerIndexC]

import {encode, withinDocumentBudget} from './document'
import {
  editableBuffers,
  packEditableMesh,
  transferableBuffers,
  unpackEditableMesh,
  unpackEditableResult,
  type EditableResultBuffers,
} from './editableBuffers'
import {encodeTopology, decodeTopology} from './topologyBinary'
import {modelingWorkerProtocol} from './kernel'
import {validTopology} from './editableRecord'

export function emptyTopology(): EditableRecord {
  return {
    version: 1,
    generation: 0,
    nextId: 1,
    vertices: [],
    edges: [],
    faces: [],
  }
}
export function topologyShape(record: EditableRecord, previous?: Shape): Shape {
  if (!validTopology(record)) throw new Error('Invalid editable topology')
  const shape: Shape = {kind: 'mesh', data: [[], [], []], editable: record}
  if (previous?.offset) shape.offset = previous.offset
  if (previous?.editable) {
    if (previous.effects) shape.effects = previous.effects
    if (previous.editableSource) shape.editableSource = previous.editableSource
    if (previous.sources) shape.sources = previous.sources
  } else if (previous) shape.editableSource = encode(previous)
  if (!withinDocumentBudget(encode(shape)))
    throw new Error('Topology exceeds the document size limit')
  return shape
}

// Keep one warm idle instance per origin, never share an in-flight job.
// A cancelled job owns its Worker, so termination cannot cancel a concurrent
// transaction, and a late message cannot be mistaken for a newer response.
let idle:
  | {worker: Worker; url: string; timer: ReturnType<typeof setTimeout>}
  | undefined
let serial = 0
export async function editTopology(
  mesh: EditableRecord,
  commands: EditableCommand[],
  expectedGeneration = mesh.generation,
  options: {
    signal?: AbortSignal
    wasmUrl?: string
    workerFactory?: () => Worker
  } = {},
): Promise<EditableResult> {
  const {signal} = options
  signal?.throwIfAborted()
  if (expectedGeneration !== mesh.generation)
    throw new Error('Stale topology generation')
  if (!validTopology(mesh)) throw new Error('Invalid editable topology')
  const url = options.wasmUrl ?? new URL('./kernel.wasm', import.meta.url).href
  let reused: Worker | undefined
  if (!options.workerFactory && idle?.url === url) {
    reused = idle.worker
    clearTimeout(idle.timer)
    idle = undefined
  }
  const id = ++serial
  let healthy = false
  const worker =
    reused ??
    options.workerFactory?.() ??
    new Worker(new URL('./modeling.worker', import.meta.url), {type: 'module'})
  let timer: ReturnType<typeof setTimeout> | undefined
  let abort: () => void = () => {}
  try {
    return await new Promise<EditableResult>((resolve, reject) => {
      abort = () => reject(signal?.reason)
      signal?.addEventListener('abort', abort, {once: true})
      timer = setTimeout(
        () => reject(new Error('Topology evaluation timed out')),
        reused ? 15000 : 30000,
      )
      worker.onerror = (e) => reject(new Error(e.message))
      worker.onmessage = ({data}) => {
        if (data?.protocol !== modelingWorkerProtocol || data.id !== id)
          return reject(new Error('Unsupported modeling protocol'))
        let result: EditableResult | undefined
        try {
          const wire: EditableResult | EditableResultBuffers | undefined =
            data.result
          result = data.resultFrame
            ? (decodeTopology(data.resultFrame) as EditableResult)
            : wire && unpackEditableResult(wire)
        } catch (error) {
          return reject(error)
        }
        if (!result || !validTopology(result.mesh))
          return reject(
            new Error(data.detail ?? data.error ?? 'Invalid topology result'),
          )
        const written = commands.some(
          (c) => c.op !== 'inspect' && c.op !== 'validate',
        )
        if (result.mesh.generation !== expectedGeneration + Number(written))
          return reject(new Error('Stale topology response'))
        healthy = true
        resolve(result)
      }
      if (!options.workerFactory) {
        const topologyFrame = encodeTopology({
          mesh,
          commands,
          expectedGeneration,
        })
        worker.postMessage(
          {id, protocol: modelingWorkerProtocol, url, topologyFrame},
          [topologyFrame.buffer],
        )
        return
      }
      // Custom workers can continue to consume the typed column layout.
      const packed = packEditableMesh(mesh)
      worker.postMessage(
        {
          id,
          protocol: modelingWorkerProtocol,
          url,
          topology: {mesh: packed, commands, expectedGeneration},
        },
        transferableBuffers(editableBuffers(packed)),
      )
    })
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', abort)
    if (healthy && !options.workerFactory && !idle && !signal?.aborted) {
      worker.onmessage = worker.onerror = null
      idle = {
        worker,
        url,
        timer: setTimeout(() => {
          if (idle?.worker === worker) {
            idle = undefined
            worker.terminate()
          }
        }, 15000),
      }
    } else worker.terminate()
  }
}

type LegacyPacket = Pick<
  Packet,
  'positions' | 'indices' | 'triangleToFace' | 'edgeEndpoints'
> &
  Partial<Packet>
export function topologyFromPacket(packet: LegacyPacket): EditableRecord {
  if (packet.editable) return unpackEditableMesh(packet.editable.mesh)
  const m = emptyTopology()
  const surface = new Map<string, number>()
  const looseStart = packet.positions.length / 3 - (packet.wires?.vertices ?? 0)
  const ids: number[] = []
  for (let i = 0; i < packet.positions.length / 3; i++) {
    const position = Array.from(packet.positions.subarray(i * 3, i * 3 + 3))
    const key = position.join()
    // Legacy packets split vertices at seams. Only legacy surface corners
    // use position identity. Loose vertices retain their own storage slots.
    let id = i < looseStart ? surface.get(key) : undefined
    if (id === undefined) {
      id = m.nextId++
      m.vertices.push({id, position})
      if (i < looseStart) surface.set(key, id)
    }
    ids.push(id)
  }
  const seen = new Set<string>()
  function edge(a: number, b: number) {
    const key = a < b ? a + ':' + b : b + ':' + a
    if (seen.has(key)) return
    seen.add(key)
    m.edges.push({id: m.nextId++, vertices: [a, b]})
  }
  for (let i = 0; i < packet.edgeEndpoints.length; i += 2)
    edge(ids[packet.edgeEndpoints[i]], ids[packet.edgeEndpoints[i + 1]])
  const groups = new Map<number, number[][]>()
  packet.triangleToFace.forEach((role, i) => {
    const list = groups.get(role) ?? []
    list.push(Array.from(packet.indices.subarray(3 * i, 3 * i + 3)))
    groups.set(role, list)
  })
  for (const [role, tris] of groups) {
    const add = (ring: number[]) => {
      const vertices = ring.map((i) => ids[i])
      vertices.forEach((a, i) => edge(a, vertices[(i + 1) % vertices.length]))
      const attr = (data: Float32Array | undefined, n: number) =>
        data && ring.map((i) => Array.from(data.subarray(i * n, i * n + n)))
      m.faces.push({
        id: m.nextId++,
        vertices,
        source: String(role),
        tags: packet.tags?.[role],
        uv: attr(packet.uv, 2),
        normals: attr(packet.normals, 3),
        colors: attr(packet.colors, 3)?.map((c) => [...c, 1]),
      })
    }
    const boundary = new Map<string, [number, number]>()
    const channels = new Map<number, string>()
    let seam = false
    for (const tri of tris)
      tri.forEach((a, i) => {
        const b = tri[(i + 1) % 3],
          x = ids[a],
          y = ids[b]
        const value = [
          packet.uv?.subarray(2 * a, 2 * a + 2),
          packet.normals?.subarray(3 * a, 3 * a + 3),
          packet.colors?.subarray(3 * a, 3 * a + 3),
        ].join('/')
        if (channels.has(x) && channels.get(x) !== value) seam = true
        channels.set(x, value)
        if (!boundary.delete(y + ':' + x)) boundary.set(x + ':' + y, [a, b])
      })
    const links = new Map(
      [...boundary.values()].map(([a, b]) => [ids[a], [a, b]]),
    )
    const ring: number[] = []
    let current = ids[tris[0][0]]
    const first = current
    while (links.has(current)) {
      const [a, b] = links.get(current)!
      links.delete(current)
      ring.push(a)
      current = ids[b]
    }
    // A single polygon cannot represent holes, inner vertices or UV seams.
    if (
      !seam &&
      current === first &&
      ring.length === boundary.size &&
      ring.length === tris.length + 2
    )
      add(ring)
    else tris.forEach(add)
  }
  if (!validTopology(m)) throw new Error('Invalid legacy topology')
  return m
}
