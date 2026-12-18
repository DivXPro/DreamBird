import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {bindTopology, bindKernel, InvalidGeometry} from './kernel'
import {appendEffect, decode, encode, initialSize, box} from './document'
import {
  editTopology,
  emptyTopology,
  topologyFromPacket,
  topologyShape,
  type EditableCommand,
  type EditableRecord,
} from './editable'
import {projectTopology} from './editablePacket'
import {
  editableBuffers,
  packEditableMesh,
  transferableBuffers,
  unpackEditableMesh,
} from './editableBuffers'

const instance = new WebAssembly.Instance(
  new WebAssembly.Module(readFileSync(join(__dirname, 'kernel.wasm'))),
)
const edit = bindTopology(instance)
const render = bindKernel(instance)
const apply = (mesh: EditableRecord, ...commands: EditableCommand[]) =>
  edit({mesh, commands, expectedGeneration: mesh.generation})
const points = [
  [0, 0, 0],
  [2, 0, 0],
  [2, 1, 0],
  [0, 1, 0],
]
const plate = () =>
  apply(
    emptyTopology(),
    ...points.map((position) => ({op: 'createVertex' as const, position})),
    ...points.map((_, i) => ({
      op: 'connect' as const,
      vertices: [i + 1, ((i + 1) % 4) + 1],
    })),
    {op: 'fill', vertices: [1, 2, 3, 4]},
  )
const prism = () =>
  apply(plate().mesh, {op: 'extrude', face: 9, delta: [0, 0, 0.2]})
it('projects real edges only, saves stable identities and restores the deleted cap', () => {
  const result = prism()
  expect(result.diagnostics.solid).toBe(true)
  const stored = encode(topologyShape(result.mesh))
  expect(
    encode(topologyShape(unpackEditableMesh(packEditableMesh(result.mesh)))),
  ).toBe(stored)
  const shape = decode(stored)!
  expect(encode(shape)).toBe(stored)
  const packet = render(initialSize, shape)
  expect(packet.edgeIds).toHaveLength(12)
  expect(new Set(packet.vertexIds).size).toBe(8)
  expect(new Set(packet.triangleToFace).size).toBe(6)
  expect(packet.indices).toHaveLength(36)
  const {mesh} = apply(shape.editable!, {
    op: 'delete',
    mode: 'onlyFaces',
    selection: {faces: [9]},
  })
  expect([mesh.vertices.length, mesh.edges.length, mesh.faces.length]).toEqual([
    8, 12, 5,
  ])
  const cap = result.mesh.faces.find((f) => f.id === 9)!
  const repaired = apply(mesh, {op: 'fill', vertices: cap.vertices})
  expect(repaired.diagnostics.solid).toBe(true)
  expect(repaired.mesh.faces.some((f) => f.id === 9)).toBe(false)
})
it('roundtrips coincident vertices and a wire sharing a surface endpoint without implicit welding', () => {
  const {mesh} = apply(
    plate().mesh,
    {op: 'createVertex', position: [0, 0, 2]},
    {op: 'connect', vertices: [1, 10]},
    {op: 'duplicate', selection: {vertices: [1]}},
  )
  const p = render(initialSize, decode(encode(topologyShape(mesh))))
  expect(p.wires?.isolated).toHaveLength(1)
  expect(p.wires?.edges).toBe(1)
  expect(new Set(p.vertexIds).size).toBe(6)
  expect(p.vertexIds![p.edgeEndpoints[p.edgeEndpoints.length - 2]]).toBe(1)
  expect(topologyFromPacket(p)).toEqual(mesh)
})
it('transfers editable topology without losing stable IDs, precision or optional attributes', () => {
  const {mesh} = plate()
  mesh.vertices[0].weights = []
  mesh.vertices[1].weights = [0.12345678912345678]
  mesh.vertices[2].color = [0.2, 0.4, 0.6, 0.8]
  mesh.vertices[3].position[0] = 0.12345678912345678
  Object.assign(mesh.edges[0], {sharp: false, seam: true, crease: 0})
  Object.assign(mesh.edges[1], {seam: false})
  Object.assign(mesh.faces[0], {
    material: 0,
    smooth: false,
    tags: [],
    source: '',
    uv: [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ],
    normals: points.map(() => [0, 0, 1]),
    colors: points.map(() => [0.2, 0.4, 0.6, 0.8]),
  })
  const original = packEditableMesh(mesh)
  const transfer = transferableBuffers(editableBuffers(original))
  const received = structuredClone(original, {transfer})
  expect(transfer.every((buffer) => buffer.byteLength === 0)).toBe(true)
  expect(Object.prototype.toString.call(received.edgeVertices)).toBe(
    '[object Uint32Array]',
  )
  expect(Array.from(received.faceOffsets)).toEqual([0, 4])
  expect(Object.prototype.toString.call(received.positions)).toBe(
    '[object Float64Array]',
  )
  expect(unpackEditableMesh(received)).toStrictEqual(mesh)
  const request = {
    commands: [{op: 'inspect'} as const],
    expectedGeneration: mesh.generation,
  }
  expect(edit({...request, mesh: received})).toEqual(edit({...request, mesh}))
})
it('keeps legacy input unchanged, converts six semantic quads and isolates failed command batches', () => {
  const original = encode(box)
  const mesh = topologyFromPacket(render(initialSize, box))
  expect([mesh.vertices.length, mesh.edges.length, mesh.faces.length]).toEqual([
    8, 12, 6,
  ])
  expect(apply(mesh, {op: 'validate'}).diagnostics.solid).toBe(true)
  expect(decode(encode(topologyShape(mesh, box)))?.editableSource).toBe(
    original,
  )
  const old = JSON.stringify(mesh)
  expect(() =>
    apply(
      mesh,
      {op: 'duplicate', selection: {vertices: [1]}},
      {op: 'connect', vertices: [1, 999]},
    ),
  ).toThrow(/command 1/)
  expect(JSON.stringify(mesh)).toBe(old)
  expect(encode(box)).toBe(original)
  expect(() => edit({mesh, commands: [], expectedGeneration: 1})).toThrow()
})
it('rejects malformed saved references, unsupported versions and invalid solid requests', () => {
  const record = plate().mesh
  const doc = JSON.parse(encode(topologyShape(record)))
  doc.base.editable.version = 2
  expect(decode(JSON.stringify(doc))).toBeUndefined()
  doc.base.editable.version = 1
  doc.base.editable.edges.pop()
  expect(decode(JSON.stringify(doc))).toBeUndefined()
  expect(() =>
    render(initialSize, topologyShape(record), {format: 'stl'}),
  ).toThrow(InvalidGeometry)
  expect(projectTopology(plate()).edgeEndpoints).toHaveLength(8)
})
it('cancels a pending worker without accepting late writes', async () => {
  const controller = new AbortController()
  const worker = {
    postMessage: jest.fn(),
    terminate: jest.fn(),
  } as unknown as Worker
  const mesh = emptyTopology()
  const pending = editTopology(mesh, [{op: 'inspect'}], 0, {
    signal: controller.signal,
    wasmUrl: 'test',
    workerFactory: () => worker,
  })
  controller.abort()
  await expect(pending).rejects.toBeDefined()
  expect(worker.terminate).toHaveBeenCalledTimes(1)
  expect(mesh).toEqual(emptyTopology())
})

it('replays patterns on the whole graph and leaves control IDs untouched', () => {
  const {mesh} = apply(
    plate().mesh,
    {op: 'createVertex', position: [0, 0, 2]},
    {op: 'connect', vertices: [1, 10]},
  )
  const base = topologyShape(mesh)
  const shape = appendEffect(base, {
    kind: 'linearArray',
    axis: 'X',
    count: 3,
    spacing: 3,
  })!
  const pattern = render(initialSize, decode(encode(shape)))
  expect(pattern.editable!.mesh.vertexIds).toHaveLength(15)
  expect(pattern.wires?.edges).toEqual(3)
  expect(new Set(pattern.edgeIds).size).toEqual(15)
  expect(mesh.generation).toBe(2)
  expect(mesh.vertices).toHaveLength(5)
  const mirrored = render(
    initialSize,
    appendEffect(base, {kind: 'mirror', axis: 'X', keep: false, offset: 0}),
  )
  expect(
    mirrored.editable!.mesh.positions.some((x, i) => i % 3 === 0 && x === -2),
  ).toBe(true)
  expect(mirrored.wires?.edges).toBe(1)
})

it('passes only closed solids to the existing solid exporter', () => {
  const {mesh} = prism()
  const artifact = render(initialSize, topologyShape(mesh), {
    format: 'stl',
  }).artifact!
  expect(artifact.byteLength).toBeGreaterThan(84)
  const withPoint = apply(mesh, {op: 'createVertex', position: [3, 3, 3]})
  expect(() =>
    render(initialSize, topologyShape(withPoint.mesh), {format: 'stl'}),
  ).toThrow(/closed solid/)
})

it('fails closed on stale responses and unavailable protocols', async () => {
  const mesh = emptyTopology()
  for (const mismatch of ['generation', 'protocol']) {
    const worker = {
      terminate: jest.fn(),
      postMessage({id, protocol}: {id: number; protocol: number}) {
        this.onmessage({
          data: {
            id,
            protocol: mismatch === 'protocol' ? 0 : protocol,
            result: {mesh},
          },
        })
      },
      onmessage: (_event: unknown) => {},
    }
    await expect(
      editTopology(mesh, [{op: 'createVertex', position: [0, 0, 0]}], 0, {
        workerFactory: () => worker as unknown as Worker,
        wasmUrl: 'test',
      }),
    ).rejects.toThrow(mismatch === 'generation' ? /Stale/ : /protocol/)
    expect(worker.terminate).toHaveBeenCalled()
  }
})

it('chamfers one, adjacent and all prism edges without orphaning geometry', () => {
  const {mesh} = prism()
  for (const edges of [[5], [5, 6], mesh.edges.map((e) => e.id)]) {
    const result = apply(mesh, {op: 'bevel', edges, amount: 0.03})
    expect(result.diagnostics.solid).toBe(true)
    expect(result.selection.faces!.length).toBeGreaterThanOrEqual(edges.length)
    expect(result.mesh.faces.every((f) => f.vertices.length >= 3)).toBe(true)
    expect(apply(result.mesh, {op: 'inspect'}).mesh).toEqual(result.mesh)
  }
  expect(() => apply(mesh, {op: 'bevel', edges: [5], amount: 2})).toThrow(
    InvalidGeometry,
  )
})
it('bridges disjoint boundary cycles and rejects incomplete loops', () => {
  const {mesh} = apply(
    plate().mesh,
    {op: 'delete', mode: 'onlyFaces', selection: {faces: [9]}},
    {
      op: 'duplicate',
      selection: {edges: [5, 6, 7, 8]},
      matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 1, 1],
    },
  )
  const edges = mesh.edges.map((e) => e.id)
  const result = apply(mesh, {op: 'bridge', edges})
  expect(result.selection.faces).toHaveLength(4)
  expect(result.diagnostics.boundary).toHaveLength(8)
  expect(() => apply(mesh, {op: 'bridge', edges: edges.slice(1)})).toThrow(
    InvalidGeometry,
  )
})
it('fills an eight-edge frame with four quads and dissolves an interior edge', () => {
  const ring = [
    [0, 0],
    [1, 0],
    [2, 0],
    [2, 1],
    [2, 2],
    [1, 2],
    [0, 2],
    [0, 1],
  ]
  const {mesh} = apply(
    emptyTopology(),
    ...ring.map(([x, y]) => ({
      op: 'createVertex' as const,
      position: [x, y, 0],
    })),
    ...ring.map((_, i) => ({
      op: 'connect' as const,
      vertices: [i + 1, ((i + 1) % 8) + 1],
    })),
  )
  const edges = mesh.edges.map((e) => e.id)
  const grid = apply(mesh, {op: 'gridFill', edges})
  expect(grid.selection.faces).toHaveLength(4)
  expect(grid.mesh.vertices.at(-1)?.position).toEqual([1, 1, 0])
  const e = grid.mesh.edges.find((e) => !edges.includes(e.id))!.id
  const joined = apply(grid.mesh, {op: 'dissolve', edges: [e]})
  expect(joined.mesh.faces).toHaveLength(3)
  expect(joined.remap[e]).toEqual([])
  expect(() =>
    apply(grid.mesh, {op: 'dissolve', edges: [e, edges[0]]}),
  ).toThrow(InvalidGeometry)
})
