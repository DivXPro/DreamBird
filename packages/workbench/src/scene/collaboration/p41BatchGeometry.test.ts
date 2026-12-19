import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {createSharedAuthority, type AuthorityRecord} from './authority'
import {createLocalEditBus} from './editBus'
import {
  applySharedEdits,
  configureSharedModeling,
  sharedTargets,
} from './domain'
import {readScene} from './domainScene'
import {evaluatePart} from './domainModeling'
import {domainFixture} from './domainFixture'
import {catalogModel} from './modelCatalog'
import {scanAssetHealth} from './assetHealth'
import {geometryId} from '../modeling/geometryId'
import {encode} from '../modeling/document'
import {registerExternalAssetBytes} from '../modeling/importBytes'
import type {SharedDomainContext} from './domainTexture'
import type {ModelEntry} from '../assetLibrary/types'
import type {
  SharedActor,
  SharedEdit,
  SharedIntent,
  SharedLease,
  SharedRequest,
  SharedResult,
} from './shared'

configureSharedModeling(
  new WebAssembly.Instance(
    new WebAssembly.Module(
      readFileSync(join(__dirname, '../modeling/kernel.wasm')),
    ),
  ),
)

const scene = 'stage'
const alice: SharedActor = {scene, id: 'alice', type: 'human', session: 'a'}
const move = (x: number): SharedEdit => ({
  uid: 'box',
  source: 'target | position(' + x + ', 0, 0)',
})
const intent = (edits: SharedEdit[]): SharedIntent => ({kind: 'edit', edits})
const ok = (result: SharedResult) => {
  if (!result.ok) throw new Error(result.code + ' ' + result.message)
  return result
}
const transaction = ({id, fence}: SharedLease, requestId: string) =>
  ({kind: 'commit', id, fence, requestId}) as SharedRequest

function setup() {
  let time = 100
  const options = {scene, state: domainFixture(), now: () => time, ttl: 50}
  const authority = createSharedAuthority(options)
  const {record, handle} = authority
  const run = (actor: SharedActor, value: SharedIntent) => {
    const acquired = ok(
      handle(actor, {
        kind: 'acquire',
        base: record().revision,
        intent: value,
        incarnation: record().incarnation,
      }),
    ).lease!
    return ok(handle(actor, transaction(acquired, String(acquired.fence))))
      .receipt!
  }
  const position = () =>
    sharedTargets(record().state).find((target) => target.uid === 'box')!
      .position
  const reserve = (actor: SharedActor, base: number, value: SharedIntent) =>
    handle(actor, {
      kind: 'acquire',
      base,
      intent: value,
      incarnation: record().incarnation,
    })
  return {...authority, options, run, position, reserve}
}

test.each([65, 256, 1000])(
  'commits %i edits as one atomic revision with a complete undo and redo step',
  (count) => {
    const {run, position, record, handle} = setup()
    const edits = Array.from({length: count}, (_, i) => move(i + 1))
    const receipt = run(alice, intent(edits))
    expect(receipt.revision).toBe(1)
    expect(receipt.operations).toHaveLength(count)
    expect(position()).toEqual([count, 0, 0])
    const undone = run(alice, {kind: 'undo'})
    expect(undone.operations).toHaveLength(count + 1)
    expect(position()).toEqual([0, 0, 0])
    const redone = run(alice, {kind: 'redo'})
    expect(redone.operations).toHaveLength(count + 1)
    expect(position()).toEqual([count, 0, 0])
    expect(record().revision).toBe(3)
    expect(ok(handle(alice, {kind: 'inspect'})).status!.revision).toBe(3)
  },
)

test('geometry undo and redo retain a concurrent material edit on the same object', () => {
  const {run, record} = setup()
  const bob = {...alice, id: 'bob', session: 'b'}
  const row = () => readScene(record().state).objects.Box
  const original = row()
  run(alice, intent([{uid: 'box', source: 'target | convertTopology()'}]))
  run(
    bob,
    intent([
      {uid: 'box', source: 'target | material("#fff111",roughness=0.2)'},
    ]),
  )
  const edited = row()
  expect(edited.modelingDocument).not.toBe(original.modelingDocument)
  run(alice, {kind: 'undo'})
  const {modelingParams, modelingDocument, ...rest} = row()
  expect(modelingDocument).toEqual(original.modelingDocument)
  expect(modelingParams).toEqual(original.modelingParams)
  expect(Object.keys(rest).length).toBeGreaterThan(0)
  expect(edited).toMatchObject(rest)
  run(alice, {kind: 'redo'})
  expect(row()).toEqual(edited)
})

test('rejects partial failures without persisting an intermediate state', () => {
  const {record, reserve} = setup()
  const edits = [
    ...Array.from({length: 64}, (_, i) => move(i + 1)),
    {uid: 'missing', source: 'target | position(1, 0, 0)'},
  ]
  const before = JSON.stringify(record().state)
  expect(reserve(alice, 0, intent(edits))).toMatchObject({code: 'INVALID'})
  expect(record().revision).toBe(0)
  expect(JSON.stringify(record().state)).toBe(before)
})

test('shared placement accepts only catalog models and validated project imports', () => {
  const hash = 'a'.repeat(64)
  const model = (overrides: Partial<ModelEntry>): ModelEntry => ({
    id: 'model-' + hash,
    kind: 'model',
    name: 'Imported',
    rig: 'static',
    blobId: hash,
    contentHash: hash,
    boneCount: 0,
    vertexCount: 3,
    createdAt: 1,
    ...overrides,
  })
  expect(catalogModel(model({}))).toBe(true)
  expect(catalogModel(model({blobId: 'project:' + 'model-' + hash}))).toBe(true)
  expect(catalogModel(model({contentHash: 'b'.repeat(64)}))).toBe(false)
  expect(catalogModel(model({blobId: 'b'.repeat(64)}))).toBe(false)
  expect(catalogModel(model({id: 'model-' + hash + '-extra'}))).toBe(false)
  expect(catalogModel(model({id: 'arbitrary', blobId: hash}))).toBe(false)
  expect(
    catalogModel(
      model({id: 'seed-model-invalid', blobId: 'custom:models/invalid'}),
    ),
  ).toBe(false)
})

test('enforces the edit count and total source budget before applying', () => {
  const {reserve} = setup()
  expect(
    reserve(alice, 0, intent(Array.from({length: 1025}, () => move(1)))),
  ).toMatchObject({code: 'INVALID', message: 'Supply 1 to 1024 edits.'})
  const oversized = [
    {uid: 'box', source: 'target | position(1, 0, 0)' + ' '.repeat(4_500_000)},
    {uid: 'box', source: 'target | position(2, 0, 0)' + ' '.repeat(4_000_000)},
  ]
  expect(reserve(alice, 0, intent(oversized))).toMatchObject({
    code: 'INVALID',
  })
  const fixture = domainFixture()
  expect(() => applySharedEdits(fixture, oversized)).toThrow()
  expect(readScene(fixture).items.has('box')).toBe(true)
})

test('a persisted large transaction recovers its history after restart', () => {
  let saved: AuthorityRecord | undefined
  const first = createSharedAuthority({
    scene,
    state: domainFixture(),
    now: () => 100,
    ttl: 50,
    persist: (record) => {
      saved = record
    },
  })
  const edits = Array.from({length: 256}, (_, i) => move(i + 1))
  const lease = ok(
    first.handle(alice, {
      kind: 'acquire',
      base: 0,
      intent: intent(edits),
      incarnation: first.record().incarnation,
    }),
  ).lease!
  ok(first.handle(alice, transaction(lease, 'large')))
  expect(saved?.revision).toBe(1)

  const restored = createSharedAuthority({
    scene,
    state: domainFixture(),
    now: () => 100,
    ttl: 50,
    restore: saved,
  })
  const undoLease = ok(
    restored.handle(alice, {
      kind: 'acquire',
      base: 1,
      intent: {kind: 'undo'},
      incarnation: restored.record().incarnation,
    }),
  ).lease!
  ok(restored.handle(alice, transaction(undoLease, 'undo')))
  expect(
    sharedTargets(restored.record().state).find((t) => t.uid === 'box')!
      .position,
  ).toEqual([0, 0, 0])
})

const separate = (
  uid: string,
  selection: unknown,
  prefix = 'part',
): SharedEdit => ({
  uid,
  source:
    'target | separateMesh("selected", "' +
    prefix +
    '", ' +
    JSON.stringify(JSON.stringify(selection)) +
    ')',
})

function editableFixture() {
  const state = domainFixture()
  const converted = applySharedEdits(state, [
    {uid: 'box', source: 'target | convertTopology()'},
  ])
  const mesh = readScene(converted.state).items.get('box')!.solid!.shape
    .editable!
  return {state: converted.state, mesh}
}

test('separates every mixed element selection combination through one topology rule', () => {
  type Mesh = ReturnType<typeof editableFixture>['mesh']
  const outsideVertex = (mesh: Mesh) => {
    const face = mesh.faces[0]!
    return mesh.vertices.find((v) => !face.vertices.includes(v.id))!.id
  }
  const outsideEdge = (mesh: Mesh) => {
    const face = mesh.faces[0]!
    return mesh.edges.find(
      (e) =>
        !face.vertices.includes(e.vertices[0]) &&
        !face.vertices.includes(e.vertices[1]),
    )!.id
  }
  for (const [label, pick] of [
    ['vertices', (mesh: Mesh) => ({vertices: [mesh.vertices[0]!.id]})],
    ['edges', (mesh: Mesh) => ({edges: [mesh.edges[0]!.id]})],
    ['faces', (mesh: Mesh) => ({faces: [mesh.faces[0]!.id]})],
    [
      'vertices+edges',
      (mesh: Mesh) => ({
        vertices: [mesh.vertices[0]!.id],
        edges: [mesh.edges[1]!.id],
      }),
    ],
    [
      'vertices+faces',
      (mesh: Mesh) => ({
        vertices: [outsideVertex(mesh)],
        faces: [mesh.faces[0]!.id],
      }),
    ],
    [
      'edges+faces',
      (mesh: Mesh) => ({
        edges: [outsideEdge(mesh)],
        faces: [mesh.faces[0]!.id],
      }),
    ],
    [
      'vertices+edges+faces',
      (mesh: Mesh) => ({
        vertices: [outsideVertex(mesh)],
        edges: [outsideEdge(mesh)],
        faces: [mesh.faces[0]!.id],
      }),
    ],
  ] as const) {
    const {state, mesh} = editableFixture()
    const selection = pick(mesh)
    const change = applySharedEdits(state, [separate('box', selection)])
    const index = readScene(change.state)
    const parts = [...index.items.values()].filter(
      (item) => item.uid === 'box' || item.uid.startsWith('part:'),
    )
    expect({label, enough: parts.length >= 2}).toEqual({label, enough: true})
    for (const part of parts) {
      expect(part.solid?.shape.editable).toBeDefined()
      expect(part.solid?.shape.editable?.generation).toBe(1)
    }
    const editable = readScene(change.state).items.get('box')!.solid!.shape
      .editable!
    const continued = applySharedEdits(change.state, [
      {
        uid: 'box',
        source:
          'target | meshEdit(' +
          JSON.stringify(
            JSON.stringify([{op: 'createVertex', position: [9, 9, 9]}]),
          ) +
          ')',
      },
    ])
    const next = readScene(continued.state).items.get('box')!.solid!.shape
      .editable!
    expect(next.generation).toBe(editable.generation + 1)
    expect(next.vertices).toHaveLength(editable.vertices.length + 1)
  }
})

test('separates mixed selections on multiple objects in one transaction and rejects stale IDs', () => {
  const converted = applySharedEdits(domainFixture(), [
    {uid: 'box', source: 'target | convertTopology()'},
    {uid: 'lamp', source: 'target | convertTopology()'},
  ])
  const boxMesh = readScene(converted.state).items.get('box')!.solid!.shape
    .editable!
  const lampMesh = readScene(converted.state).items.get('lamp')!.solid!.shape
    .editable!
  const change = applySharedEdits(converted.state, [
    separate(
      'box',
      {vertices: [boxMesh.vertices[0]!.id], edges: [boxMesh.edges[1]!.id]},
      'split-a',
    ),
    separate('lamp', {edges: [lampMesh.edges[1]!.id]}, 'split-b'),
  ])
  const created = [...readScene(change.state).items.values()].filter((item) =>
    item.uid.startsWith('split-'),
  )
  expect(created).toHaveLength(2)
  const before = JSON.stringify(converted.state)
  expect(() =>
    applySharedEdits(converted.state, [
      separate('box', {vertices: [boxMesh.vertices[0]!.id]}),
      separate('box', {vertices: [99999]}),
    ]),
  ).toThrow()
  expect(JSON.stringify(converted.state)).toBe(before)
})

test('executes validated custom Geometry Pipe recipes in the shared authority with rollback on failure', () => {
  const nested = (value: unknown) => JSON.stringify(JSON.stringify(value))
  const append = (code: string) => ({
    uid: 'box',
    source:
      'target | modeling(' +
      nested([
        {
          op: 'append',
          modifier: {id: 'op1', kind: 'recipe', enabled: true, code},
        },
      ]) +
      ')',
  })
  const state = domainFixture()
  const custom = 'result = box(1, 2, 1) | bevel("top_rim", 0.05, segs=1)\n'
  const change = applySharedEdits(state, [append(custom)])
  const solid = readScene(change.state).items.get('box')!.solid!
  expect(solid.shape.effects).toMatchObject([{kind: 'recipe', code: custom}])
  const packet = evaluatePart(solid)
  expect(packet.indices.length / 3).toBeGreaterThan(12)
  expect(packet.indices.length).toBeGreaterThan(0)

  for (const code of [
    'result = load("x")',
    '<script>alert(1)</script>',
    'result = box(1, 1, 1); process.exit()',
    ' '.repeat(8193),
    'result = ' + 'box('.repeat(70) + '1,1,1' + ')'.repeat(70),
  ]) {
    expect(() => applySharedEdits(state, [append(code)])).toThrow()
  }
  expect(JSON.stringify(state)).toBe(JSON.stringify(domainFixture()))

  const changed = applySharedEdits(change.state, [
    {
      uid: 'box',
      source:
        'target | modeling(' +
        nested([
          {
            op: 'setParam',
            id: 'op1',
            field: 'code',
            value: 'result = box(2, 1, 1)\n',
          },
        ]) +
        ')',
    },
  ])
  expect(
    readScene(changed.state).items.get('box')!.solid!.shape.effects,
  ).toMatchObject([{kind: 'recipe', code: 'result = box(2, 1, 1)\n'}])
  expect(() =>
    applySharedEdits(change.state, [
      {
        uid: 'box',
        source:
          'target | modeling(' +
          nested([
            {
              op: 'setParam',
              id: 'op1',
              field: 'code',
              value: 'result = load("x")',
            },
          ]) +
          ')',
      },
    ]),
  ).toThrow()
})

function staticGlb(bytes: number): Uint8Array {
  const binaryBytes = 44 + bytes
  const json = new TextEncoder().encode(
    JSON.stringify({
      asset: {version: '2.0'},
      scene: 0,
      scenes: [{nodes: [0]}],
      nodes: [{name: 'StaticTriangle', mesh: 0}],
      meshes: [
        {
          primitives: [{attributes: {POSITION: 0}, indices: 1}],
        },
      ],
      buffers: [{byteLength: binaryBytes}],
      bufferViews: [
        {buffer: 0, byteOffset: 0, byteLength: 36, target: 34962},
        {buffer: 0, byteOffset: 36, byteLength: 6, target: 34963},
        {buffer: 0, byteOffset: 44, byteLength: binaryBytes - 44},
      ],
      accessors: [
        {
          bufferView: 0,
          componentType: 5126,
          count: 3,
          type: 'VEC3',
          min: [0, 0, 0],
          max: [1, 1, 0],
        },
        {bufferView: 1, componentType: 5123, count: 3, type: 'SCALAR'},
      ],
    }),
  )
  const jsonChunk = new Uint8Array(Math.ceil(json.length / 4) * 4).fill(0x20)
  jsonChunk.set(json)
  const binary = new Uint8Array(binaryBytes)
  binary.set(
    new Uint8Array(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]).buffer),
    0,
  )
  binary.set(new Uint8Array(new Uint16Array([0, 1, 2]).buffer), 36)
  const result = new Uint8Array(12 + 8 + jsonChunk.length + 8 + binary.length)
  const view = new DataView(result.buffer)
  view.setUint32(0, 0x46546c67, true)
  view.setUint32(4, 2, true)
  view.setUint32(8, result.length, true)
  view.setUint32(12, jsonChunk.length, true)
  view.setUint32(16, 0x4e4f534a, true)
  result.set(jsonChunk, 20)
  const binaryStart = 20 + jsonChunk.length
  view.setUint32(binaryStart, binary.length, true)
  view.setUint32(binaryStart + 4, 0x004e4942, true)
  result.set(binary, binaryStart + 8)
  return result
}

test('reuses verified rig derivation for skeletonless external models across large batches', () => {
  const bytes = staticGlb(2 * 1024 * 1024)
  const blobId = geometryId(bytes)
  registerExternalAssetBytes(blobId, bytes)
  const context = {
    models: new Set([blobId]),
    textures: new Set([blobId]),
    animationCatalog: {
      modelRigs: new Map(),
      rigBones: new Map(),
      rigs: new Map(),
      clips: new Map(),
      gestures: new Map(),
    },
  } as SharedDomainContext
  const imported = applySharedEdits(
    domainFixture(),
    [
      {
        uid: 'model-' + blobId,
        source: 'target | import_asset("LargeStatic", "rig-static", 0, 3, 1)',
        blobId,
        upload: bytes,
      },
    ],
    context,
  )
  expect(scanAssetHealth(imported.state, context)).toEqual([])
  const started = performance.now()
  const edits = Array.from({length: 1000}, (_, index) => move(index + 1))
  const change = applySharedEdits(imported.state, edits, context)
  expect(performance.now() - started).toBeLessThan(5000)
  expect(
    sharedTargets(change.state).find((target) => target.uid === 'box')!
      .position,
  ).toEqual([1000, 0, 0])
})

function sectionMesh() {
  return {
    version: 1,
    generation: 0,
    nextId: 25,
    vertices: [
      {id: 1, position: [0, 0, 0]},
      {id: 2, position: [1, 0, 0], color: [0.2, 0.3, 0.4, 1]},
      {id: 3, position: [2, 0, 0]},
      {id: 4, position: [0, 1, 0]},
      {id: 5, position: [1, 1, 0], color: [0.2, 0.3, 0.4, 1]},
      {id: 6, position: [2, 1, 0]},
      {id: 7, position: [4, 0, 0]},
      {id: 8, position: [5, 0, 0]},
      {id: 9, position: [5, 1, 0]},
      {id: 10, position: [4, 1, 0]},
    ],
    edges: [
      {id: 11, vertices: [1, 2], sharp: true},
      {id: 12, vertices: [2, 5]},
      {id: 13, vertices: [5, 4]},
      {id: 14, vertices: [4, 1]},
      {id: 15, vertices: [2, 3]},
      {id: 16, vertices: [3, 6]},
      {id: 17, vertices: [6, 5]},
      {id: 18, vertices: [7, 8]},
      {id: 19, vertices: [8, 9]},
      {id: 20, vertices: [9, 10]},
      {id: 21, vertices: [10, 7]},
    ],
    faces: [
      {
        id: 22,
        vertices: [1, 2, 5, 4],
        material: 1,
        smooth: true,
        tags: ['left'],
        uv: [
          [0, 0],
          [1, 0],
          [1, 1],
          [0, 1],
        ],
        normals: [
          [0, 0, 1],
          [0, 0, 1],
          [0, 0, 1],
          [0, 0, 1],
        ],
      },
      {
        id: 23,
        vertices: [2, 3, 6, 5],
        material: 2,
        tags: ['right'],
        uv: [
          [0, 0],
          [1, 0],
          [1, 1],
          [0, 1],
        ],
        normals: [
          [0, 0, 1],
          [0, 0, 1],
          [0, 0, 1],
          [0, 0, 1],
        ],
      },
      {
        id: 24,
        vertices: [7, 8, 9, 10],
        material: 3,
        tags: ['far'],
        uv: [
          [2, 0],
          [3, 0],
          [3, 1],
          [2, 1],
        ],
        normals: [
          [0, 0, 1],
          [0, 0, 1],
          [0, 0, 1],
          [0, 0, 1],
        ],
      },
    ],
  }
}

function selectionState(keys: readonly string[]) {
  const state = domainFixture()
  const objects = readScene(state).objects
  for (const uid of keys) {
    const key = uid.charAt(0).toUpperCase() + uid.slice(1)
    objects[key] = {
      ...objects[key],
      rotation: {x: 0, y: 0, z: 0.25},
      scale: {x: 1.5, y: 1, z: 1},
      modelingDocument: encode({
        kind: 'mesh',
        data: [[], [], []],
        editable: sectionMesh() as never,
      }),
    }
  }
  return state
}

test('separates overlapping non-contiguous selections and preserves topology records, transforms and history', async () => {
  const state = selectionState(['lamp'])
  const original = JSON.parse(JSON.stringify(state))
  const source = readScene(state).items.get('lamp')!.solid!.shape.editable!
  const sourceFaces = new Map(source.faces.map((face) => [face.id, face]))
  const selection = {
    vertices: [5],
    edges: [12],
    faces: [22, 24],
  }
  const split = separate('lamp', selection, 'section')
  const change = applySharedEdits(state, [split])
  const index = readScene(change.state)
  const parts = [...index.items.values()].filter(
    (item) => item.uid === 'lamp' || item.uid.startsWith('section:'),
  )
  expect(parts).toHaveLength(2)
  expect(
    parts.map((part) =>
      part
        .solid!.shape.editable!.faces.map((face) => face.id)
        .sort((a, b) => a - b),
    ),
  ).toEqual([[23], [22, 24]])
  for (const part of parts) {
    const mesh = part.solid!.shape.editable!
    expect(mesh.generation).toBe(1)
    for (const face of mesh.faces)
      expect(face).toEqual(sourceFaces.get(face.id))
    const objects = index.objects as Record<string, Record<string, unknown>>
    expect(objects[part.key]!.rotation).toEqual({x: 0, y: 0, z: 0.25})
    expect(objects[part.key]!.scale).toEqual({x: 1.5, y: 1, z: 1})
    expect(part.position).toEqual([2, 0, 0])
  }
  const [rest, selected] = parts
  expect(rest!.solid!.shape.editable!.faces.map((face) => face.id)).toEqual([
    23,
  ])
  expect(
    selected!
      .solid!.shape.editable!.faces.map((face) => face.id)
      .sort((a, b) => a - b),
  ).toEqual([22, 24])
  for (const vertexId of [2, 5]) {
    const left = rest!.solid!.shape.editable!.vertices.find(
      (vertex) => vertex.id === vertexId,
    )
    const right = selected!.solid!.shape.editable!.vertices.find(
      (vertex) => vertex.id === vertexId,
    )
    expect(left?.id).toBe(vertexId)
    ;[0.2, 0.3, 0.4, 1].forEach((channel, index) =>
      expect(left!.color![index]).toBeCloseTo(channel, 6),
    )
    expect(right).toEqual(left)
  }
  const edited = applySharedEdits(change.state, [
    {
      uid: 'section:1',
      source:
        'target | meshEdit(' +
        JSON.stringify(
          JSON.stringify([{op: 'createVertex', position: [9, 9, 9]}]),
        ) +
        ')',
    },
  ])
  expect(
    readScene(edited.state).items.get('section:1')!.solid!.shape.editable!
      .vertices.length,
  ).toBe(selected!.solid!.shape.editable!.vertices.length + 1)

  const bus = createLocalEditBus({scene: 'split', actorId: 'alice', state})
  const committed = await bus.submit([split], 0)
  expect(committed).toMatchObject({
    ok: true,
    receipt: {reversible: true},
  })
  const after = JSON.parse(JSON.stringify(bus.snapshot().state))
  expect(await bus.undo()).toMatchObject({ok: true})
  expect(bus.snapshot().state).toStrictEqual(original)
  expect(await bus.redo()).toMatchObject({ok: true})
  expect(bus.snapshot().state).toStrictEqual(after)
})

test('rejects invalid and stale mixed selections without partial state and reverses multi-object splits', async () => {
  const state = selectionState(['box', 'lamp'])
  const before = JSON.stringify(state)
  for (const selection of [
    {vertices: [999]},
    {faces: [999]},
    {vertices: [5], faces: [999]},
    {vertices: [], edges: [], faces: []},
  ]) {
    expect(() =>
      applySharedEdits(state, [separate('lamp', selection)]),
    ).toThrow()
  }
  expect(JSON.stringify(state)).toBe(before)
  expect(() =>
    applySharedEdits(state, [
      separate('box', {vertices: [5], edges: [12]}),
      separate('lamp', {faces: [999]}),
    ]),
  ).toThrow()
  expect(JSON.stringify(state)).toBe(before)

  const bus = createLocalEditBus({
    scene: 'split-batch',
    actorId: 'alice',
    state,
  })
  const original = JSON.parse(JSON.stringify(state))
  const edits = [
    separate('box', {vertices: [5], edges: [12], faces: [22]}, 'left'),
    separate('lamp', {faces: [23, 24]}, 'right'),
  ]
  expect(await bus.submit(edits, 0)).toMatchObject({
    ok: true,
    receipt: {reversible: true},
  })
  const after = JSON.parse(JSON.stringify(bus.snapshot().state))
  const items = [...readScene(after).items.values()]
  expect(items.filter((item) => item.uid.startsWith('left:'))).toHaveLength(1)
  expect(items.filter((item) => item.uid.startsWith('right:'))).toHaveLength(1)
  expect(await bus.undo()).toMatchObject({ok: true})
  expect(bus.snapshot().state).toStrictEqual(original)
  expect(await bus.redo()).toMatchObject({ok: true})
  expect(bus.snapshot().state).toStrictEqual(after)
})

test('evaluates recipe modifier chains deterministically, bakes for re-editing and tracks multiple boolean sources', () => {
  const nested = (value: unknown) => JSON.stringify(JSON.stringify(value))
  const mirror = {
    id: 'op1',
    kind: 'mirror',
    enabled: true,
    axis: 'X',
    keep: true,
    offset: 2,
  }
  const array = {
    id: 'op2',
    kind: 'linearArray',
    enabled: true,
    axis: 'Y',
    count: 2,
    spacing: 2,
  }
  const recipe = {
    id: 'op3',
    kind: 'recipe',
    enabled: true,
    code: 'result = box(1, 2, 1) | bevel("top_rim", 0.05, segs=1)\n',
  }
  const stacked = applySharedEdits(domainFixture(), [
    {uid: 'box', source: 'target | bevel(0.05)'},
    {
      uid: 'box',
      source:
        'target | modeling(' +
        nested([
          {op: 'append', modifier: mirror},
          {op: 'append', modifier: array},
          {op: 'move', id: 'op2', direction: -1},
          {op: 'append', modifier: recipe},
        ]) +
        ')',
    },
  ])
  const solid = readScene(stacked.state).items.get('box')!.solid!
  expect(solid.shape.effects?.map((effect) => effect.id)).toEqual([
    'op2',
    'op1',
    'op3',
  ])
  const first = evaluatePart(solid)
  const second = evaluatePart(solid)
  expect(first.positions).toEqual(second.positions)
  expect(first.indices).toEqual(second.indices)
  expect(first.indices.length).toBeGreaterThan(36)

  const baked = applySharedEdits(stacked.state, [
    {uid: 'box', source: 'target | applyModifiers()'},
  ])
  const bakedItem = readScene(baked.state).items.get('box')!
  expect(bakedItem.solid!.shape.editable).toBeDefined()
  expect(bakedItem.solid!.shape.effects).toBeUndefined()
  const beforeVertices = bakedItem.solid!.shape.editable!.vertices.length
  const generation = bakedItem.solid!.shape.editable!.generation
  const edited = applySharedEdits(baked.state, [
    {
      uid: 'box',
      source:
        'target | meshEdit(' +
        nested([{op: 'createVertex', position: [4, 4, 4]}]) +
        ')',
    },
  ])
  const editedMesh = readScene(edited.state).items.get('box')!.solid!.shape
    .editable!
  expect(editedMesh.generation).toBe(generation + 1)
  expect(editedMesh.vertices).toHaveLength(beforeVertices + 1)

  const state = domainFixture()
  const firstBoolean = applySharedEdits(state, [
    {uid: 'box', source: 'target | boolean("lamp","difference",linked=true)'},
  ])
  const firstEffect = readScene(firstBoolean.state).items.get('box')!.solid!
    .shape.effects![0]
  expect(firstEffect).toMatchObject({
    kind: 'boolean',
    operation: 'difference',
    source: JSON.stringify(['Lamp', 'lamp']),
  })
  const frozen = applySharedEdits(firstBoolean.state, [
    {
      uid: 'box',
      source:
        'target | modeling(' +
        nested([{op: 'freeze', id: firstEffect.id}]) +
        ')',
    },
  ])
  const detached = readScene(frozen.state).items.get('box')!.solid!.shape
    .effects![0]
  expect(detached).not.toHaveProperty('source')
  expect(() =>
    applySharedEdits(frozen.state, [
      {uid: 'lamp', source: 'target | delete()'},
    ]),
  ).not.toThrow()

  const secondBoolean = applySharedEdits(frozen.state, [
    {uid: 'box', source: 'target | boolean("wall","union",linked=true)'},
  ])
  const effects = readScene(secondBoolean.state).items.get('box')!.solid!.shape
    .effects!
  expect(effects).toHaveLength(2)
  expect(effects[0]).not.toHaveProperty('source')
  expect(effects[1]).toMatchObject({
    kind: 'boolean',
    operation: 'union',
    source: JSON.stringify(['Wall', 'wall']),
  })
  const moved = applySharedEdits(secondBoolean.state, [
    {uid: 'wall', source: 'target | position(0.5, 0, 0)'},
  ])
  expect(moved.reads).toEqual(
    expect.arrayContaining([
      'object:wall',
      'object:box',
      'mesh:embedded:wall',
      'modifiers:embedded:wall',
      'modifiers:embedded:box',
      'transform:box',
    ]),
  )
  expect(moved.writes).toContain('mesh:embedded:box')
  expect(() =>
    applySharedEdits(secondBoolean.state, [
      {uid: 'wall', source: 'target | delete()'},
    ]),
  ).toThrow()
})
