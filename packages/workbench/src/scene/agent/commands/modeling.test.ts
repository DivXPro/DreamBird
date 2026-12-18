import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {appendEffect, decode, encode} from '../../modeling/document'
import {queryFeatures} from '../../modeling/featureQuery'
import {bindKernel} from '../../modeling/kernel'
import type {Solid} from '../../modeling/document'
import {applyEdits, createSolid, inputHash} from '../../modeling/edits'
import {AgentApiError} from '../errors'
import {AgentCommandRegistry} from '../registry'
import type {AgentRuntime} from '../runtime'
import {registerModelingCommands} from './modeling'

const solve = bindKernel(
  new WebAssembly.Instance(
    new WebAssembly.Module(
      readFileSync(join(__dirname, '../../modeling/kernel.wasm')),
    ),
  ),
)

const base = {
  id: 'box',
  kind: 'box',
  size: [4, 3, 0.25],
  anchor: 'bottomCenter',
}
const objectId = 'model:wall:1'
const opening = {
  op: 'append',
  modifier: {
    id: 'opening01',
    kind: 'rectOpening',
    enabled: true,
    face: {owner: 'box', role: 'front', cardinality: 'one'},
    centerX: 0,
    bottom: 0,
    width: 1,
    height: 2.25,
  },
}

function harness() {
  let solid = createSolid(base)
  let revision = 1
  const registry = new AgentCommandRegistry()
  const controller = new AbortController()
  const pending = () => Promise.resolve()
  const mounted = {read: () => ({...solid, status: 'ready'})}
  const service = {
    writeGuard: (check: () => void) => check,
    checkDimensions: jest.fn(),
    constraint: jest.fn((_key: string, source: string) => ({
      source: JSON.stringify([source, 'uid']),
      bounds: [0, 0, 0, 2, 2, 2],
    })),
    referenceFrame: jest.fn(async (_key: string, prefix: Solid) =>
      solve(prefix.size, prefix.shape),
    ),
    capabilities: () => ({backend: 'wasm'}),
    inspectSources: () => ({}),
    ensure: jest.fn(pending),
    analyze: jest.fn(async () => ({metrics: {volume: 1}})),
    get: jest.fn(() => ({
      inputHash: inputHash(solid),
      controller: mounted,
      mesh: {
        positions: new Float32Array([
          0,
          0,
          0,
          1,
          0,
          0,
          0,
          1,
          0,
          ...Array(15).fill(0),
        ]),
        indices: new Uint32Array([0, 1, 2, 0, 1, 2, 0, 1, 2, 0, 1, 2]),
        edgeEndpoints: new Uint32Array(10),
        triangleToFace: new Uint32Array([2, 0, 2, 1]),
      },
    })),
    create: jest.fn(async (args: {guard: () => void; solid: Solid}) => {
      args.guard()
      solid = args.solid
      return 'wall:1'
    }),
    apply: jest.fn(async (args: {guard: () => void; solid: Solid}) => {
      args.guard()
      solid = args.solid
    }),
  }
  const runtime = {
    handlers: {modeling: service},
    assertCurrent: jest.fn(),
    assertRevision(expected: number) {
      if (revision !== expected)
        throw new AgentApiError('REVISION_CONFLICT', 'stale')
    },
    get revision() {
      return revision
    },
    nextRevision: jest.fn(async () => ++revision),
  }
  registerModelingCommands(registry, runtime as unknown as AgentRuntime)
  function execute(command: string, args?: unknown) {
    return registry.execute('modeling.' + command, args, {
      requestId: 'modeling',
      signal: controller.signal,
    })
  }
  return {
    runtime,
    service,
    execute,
    signal: controller.signal,
    current: () => solid,
    edit: () => ({
      objectId,
      expectedRevision: revision,
      expectedInputHash: inputHash(solid),
      ops: [opening],
    }),
  }
}

test('create waits for mount and apply returns the committed revision and new hash', async () => {
  const {runtime, service, execute, edit} = harness()
  await expect(execute('capabilities')).resolves.toMatchObject({
    backend: 'wasm',
    featureKinds: ['edge', 'face', 'feature'],
    preflight: true,
    limits: {
      maxDocumentUnits: 4 * 1024 * 1024,
      maxTriangles: 65536,
      maxImportBytes: 4 * 1024 * 1024,
      maxBatch: 64,
      maxSourceDepth: 16,
      maxBevelSegments: 32,
      maxBridgeCuts: 32,
      maxGridSpan: 1023,
    },
  })
  let mount!: () => void
  service.create.mockImplementationOnce(async () => {
    await new Promise<void>((resolve) => {
      mount = resolve
    })
    return 'wall:1'
  })
  const pending = execute('create', {base, name: 'Wall', expectedRevision: 1})
  expect(runtime.nextRevision).not.toHaveBeenCalled()
  mount()
  await expect(pending).resolves.toEqual({
    objectId,
    revision: 2,
    inputHash: edit().expectedInputHash,
  })
  const before = edit()
  const result = await execute('apply', before)
  expect(result).toMatchObject({
    objectId,
    revision: 3,
    inputHash: edit().expectedInputHash,
    warnings: [],
  })
  expect(edit().expectedInputHash).not.toBe(before.expectedInputHash)
  expect(service.apply).toHaveBeenCalledTimes(1)
})

test('inspect awaits geometry, paginates semantic faces, and omits binary streams', async () => {
  const {execute, signal, service, current} = harness()
  current().shape.effects = [
    {
      id: 'effect1',
      kind: 'boolean',
      triangles: Array(36).fill(0),
      enabled: true,
      operation: 'union',
    },
  ]
  let settle!: () => void
  service.ensure.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        settle = resolve
      }),
  )
  const pending = execute('inspect', {objectId, offset: 1, limit: 1})
  expect(service.ensure).toHaveBeenCalledWith('wall:1', signal)
  expect(service.get).not.toHaveBeenCalled()
  settle()
  const result = await pending
  expect(result).toMatchObject({
    base,
    totalFaces: 3,
    offset: 1,
    stats: {vertices: 8, edges: 5, triangles: 4, faces: 3},
    faces: [
      {
        id: 1,
        owner: 'box',
        role: 'back',
        triangles: 1,
        anchors: [0, 0, 0, 1, 0, 0, 0, 1, 0],
      },
    ],
    modifiers: [{kind: 'boolean', triangleCount: 4}],
  })
  expect(result).not.toHaveProperty('modifiers[0].triangles')
  expect(result).not.toHaveProperty('mesh')
})

test('preflight measures the proposed wall, preserves the scene and reports parameter reads', async () => {
  const {execute, service, current, edit, runtime} = harness()
  const args = {
    ...edit(),
    ops: [
      opening,
      {
        op: 'bindParam',
        id: 'opening01',
        field: 'width',
        expression: 'box.width / 4',
      },
      {
        op: 'bindParam',
        id: 'opening01',
        field: 'height',
        expression: 'opening01.width + 1',
      },
    ],
  }
  const candidate = applyEdits(current(), args.ops)
  const budget = {
    documentUnits: encode(candidate.shape).length,
    triangles: solve(candidate.size, candidate.shape).indices.length / 3,
    maxDocumentUnits: 4 * 1024 * 1024,
    maxTriangles: 65536,
    maxImportBytes: 4 * 1024 * 1024,
  }
  await expect(execute('preflight', args)).resolves.toMatchObject({
    scope: 'scene',
    revision: 1,
    inputHash: args.expectedInputHash,
    targets: [objectId],
    writes: [objectId],
    reads: expect.arrayContaining([
      objectId,
      objectId + '/box.width',
      objectId + '/opening01.width',
    ]),
    budget,
  })
  expect(current()).toEqual(createSolid(base))
  expect(service.apply).not.toHaveBeenCalled()
  expect(runtime.nextRevision).not.toHaveBeenCalled()
  await execute('apply', args)
  expect(current()).toEqual(candidate)
  service.get.mockReturnValue({
    ...service.get(),
    mesh: solve(candidate.size, candidate.shape),
  })
  await expect(execute('inspect', {objectId})).resolves.toMatchObject({
    revision: 2,
    bindings: candidate.shape.bindings,
    budget,
  })
  await expect(execute('apply', args)).rejects.toMatchObject({
    code: 'REVISION_CONFLICT',
  })
  expect(service.apply).toHaveBeenCalledTimes(1)
  expect(runtime.nextRevision).toHaveBeenCalledTimes(1)
})

test('preflight records existing, intermediate and final placement dependencies', async () => {
  const {execute, service, edit, runtime} = harness()
  const align = (relativeTo: string, id: string) => ({
    op: 'append',
    modifier: {
      id,
      kind: 'constraint',
      axis: 'X',
      mode: 'center',
      gap: 0,
      enabled: true,
      relativeTo,
    },
  })
  await execute('apply', {...edit(), ops: [align('model:old', 'op1')]})
  const before = edit()
  await expect(
    execute('preflight', {
      ...before,
      ops: [
        {op: 'remove', id: 'op1'},
        align('model:intermediate', 'op2'),
        {op: 'remove', id: 'op2'},
        align('model:new', 'op3'),
      ],
    }),
  ).resolves.toMatchObject({
    reads: expect.arrayContaining([
      objectId,
      'model:old',
      'model:intermediate',
      'model:new',
    ]),
    targets: [objectId],
    writes: [objectId],
  })
  expect(edit()).toEqual(before)
  expect(service.apply).toHaveBeenCalledTimes(1)
  expect(runtime.nextRevision).toHaveBeenCalledTimes(1)
})

test.each(['revision', 'input', 'controller'])(
  'preflight rejects a stale %s after evaluating the candidate',
  async (changed) => {
    const {execute, service, edit, runtime, current} = harness()
    service.referenceFrame.mockImplementationOnce(async (_, candidate) => {
      if (changed === 'revision') await runtime.nextRevision()
      if (changed === 'input') current().size.width += 1
      if (changed === 'controller') {
        const previous = service.get()
        service.get.mockReturnValue({
          ...previous,
          controller: {...previous.controller},
        })
      }
      return solve(candidate.size, candidate.shape)
    })
    await expect(execute('preflight', edit())).rejects.toMatchObject({
      code: 'REVISION_CONFLICT',
    })
    expect(service.referenceFrame).toHaveBeenCalledTimes(1)
    expect(service.apply).not.toHaveBeenCalled()
    expect(runtime.revision).toBe(changed === 'revision' ? 2 : 1)
  },
)

test('a successful preflight cannot authorize a subsequent stale apply', async () => {
  const {execute, edit, runtime, service} = harness()
  const args = edit()
  await execute('preflight', args)
  await runtime.nextRevision()
  for (const command of ['preflight', 'apply']) {
    await expect(execute(command, args)).rejects.toMatchObject({
      code: 'REVISION_CONFLICT',
    })
    await expect(
      execute(command, {...edit(), expectedInputHash: 'stale'}),
    ).rejects.toMatchObject({
      code: 'REVISION_CONFLICT',
      details: {currentHash: args.expectedInputHash},
    })
  }
  expect(service.referenceFrame).toHaveBeenCalledTimes(1)
  expect(service.apply).not.toHaveBeenCalled()
  expect(runtime.revision).toBe(2)
})

test('preflight rejects invalid late operations and protected dimensions without writing', async () => {
  const {execute, edit, runtime, service} = harness()
  const before = edit()
  await expect(
    execute('preflight', {
      ...before,
      ops: [opening, {op: 'remove', id: 'missing'}],
    }),
  ).rejects.toMatchObject({
    code: 'INVALID_ARGUMENT',
    details: {index: 1, currentHash: before.expectedInputHash},
  })
  service.checkDimensions.mockImplementationOnce(() => {
    throw new AgentApiError('INVALID_STATE', 'Animated dimension')
  })
  await expect(
    execute('preflight', {
      ...before,
      ops: [{op: 'setParam', id: 'box', field: 'width', value: 5}],
    }),
  ).rejects.toMatchObject({code: 'INVALID_STATE'})
  expect(service.referenceFrame).not.toHaveBeenCalled()
  expect(service.apply).not.toHaveBeenCalled()
  expect(runtime.nextRevision).not.toHaveBeenCalled()
  expect(edit()).toEqual(before)
})

test('features paginates after resolving cardinality and reports the live budget', async () => {
  const {execute, service, current, runtime} = harness()
  const {shape, size} = current()
  const mesh = solve(size, shape)
  service.get.mockReturnValue({...service.get(), mesh})
  const query = {kind: 'edge', role: 'front', axis: 'Y'} as const
  const {matches} = queryFeatures(mesh, shape, query)
  const first = await execute('features', {objectId, query, limit: 1})
  const second = await execute('features', {
    objectId,
    query,
    offset: 1,
    limit: 1,
  })
  expect(first).toMatchObject({
    totalMatches: 2,
    offset: 0,
    matches: [matches[0]],
    diagnostic: {code: 'ambiguous'},
    budget: {documentUnits: encode(shape).length, triangles: 12},
  })
  expect(second).toMatchObject({
    totalMatches: 2,
    offset: 1,
    matches: [matches[1]],
    diagnostic: {code: 'ambiguous'},
  })
  await expect(
    execute('features', {objectId, query, offset: 2}),
  ).resolves.toMatchObject({
    totalMatches: 2,
    matches: [],
  })
  for (const invalid of [
    {offset: -1},
    {limit: 0},
    {limit: 129},
    {query: {kind: 'bad'}},
  ])
    await expect(
      execute('features', {objectId, query, ...invalid}),
    ).rejects.toMatchObject({code: 'INVALID_ARGUMENT'})
  expect(service.apply).not.toHaveBeenCalled()
  expect(runtime.nextRevision).not.toHaveBeenCalled()
})

test('stale hashes, malformed input and invalid late operations have no side effects', async () => {
  const {execute, edit, service, runtime} = harness()
  const args = edit()
  await expect(
    execute('apply', {...args, expectedRevision: 2}),
  ).rejects.toMatchObject({code: 'REVISION_CONFLICT'})
  await expect(
    execute('apply', {...args, expectedInputHash: 'stale'}),
  ).rejects.toMatchObject({
    code: 'REVISION_CONFLICT',
    details: {currentHash: args.expectedInputHash},
  })
  await expect(
    execute('apply', {...args, ops: [opening, {op: 'remove', id: 'missing'}]}),
  ).rejects.toMatchObject({
    code: 'INVALID_ARGUMENT',
    details: {index: 1, currentHash: args.expectedInputHash},
  })
  await expect(
    execute('create', {base: {...base, extra: true}}),
  ).rejects.toMatchObject({code: 'INVALID_ARGUMENT'})
  await expect(
    execute('inspect', {objectId: 'camera:wall'}),
  ).rejects.toMatchObject({code: 'INVALID_ID_KIND'})
  await expect(
    execute('inspect', {objectId, limit: 129}),
  ).rejects.toMatchObject({code: 'INVALID_ARGUMENT'})
  expect(runtime.nextRevision).not.toHaveBeenCalled()
  expect(service.create).not.toHaveBeenCalled()
  expect(service.apply).not.toHaveBeenCalled()
})

test('a remount during evaluation invalidates the commit guard', async () => {
  const {execute, runtime, edit, service} = harness()
  service.apply.mockImplementationOnce(async ({guard}) => {
    runtime.assertCurrent.mockImplementation(() => {
      throw new AgentApiError('API_DISPOSED', 'remounted')
    })
    guard()
  })
  await expect(execute('apply', edit())).rejects.toMatchObject({
    code: 'API_DISPOSED',
  })
  expect(runtime.nextRevision).not.toHaveBeenCalled()
})

test('analysis is opt-in, validates arguments and ensures both solids before comparison', async () => {
  const {execute, service, signal} = harness()
  await execute('inspect', {objectId})
  expect(service.analyze).not.toHaveBeenCalled()
  for (const input of [
    {compareTo: objectId},
    {sectionHeight: NaN},
    {sectionHeight: '1'},
  ]) {
    await expect(
      execute('inspect', {objectId, ...input}),
    ).rejects.toMatchObject({code: 'INVALID_ARGUMENT'})
  }
  await expect(
    execute('inspect', {objectId, compareTo: 'model:peer', sectionHeight: 0.5}),
  ).resolves.toMatchObject({analysis: {metrics: {volume: 1}}})
  expect(service.ensure).toHaveBeenCalledWith('peer', signal)
  expect(service.analyze).toHaveBeenCalledWith('wall:1', 0.5, 'peer')
})

test.each<[string, number, number]>([
  ['extrude', 0, 0.2],
  ['inset', 0.05, 0],
  ['inset and extrude', 0.05, 0.2],
])(
  'agent and viewport face detail agree after document round trip: %s',
  async (_label, inset, depth) => {
    const {execute, edit, current} = harness()
    const anchors = [-2, 0, 0.125, 2, 0, 0.125, 2, 3, 0.125, -2, 3, 0.125]
    const effect = {kind: 'faceDetail' as const, anchors, inset, depth}
    const viewport = appendEffect(current().shape, effect)
    await execute('apply', {
      ...edit(),
      ops: [{op: 'append', modifier: {...effect, id: 'op1', enabled: true}}],
    })
    const agent = decode(encode(current().shape))!
    const restoredViewport = decode(encode(viewport))!
    const result = solve(current().size, agent)
    expect(result.indices.length).toBeGreaterThan(0)
    expect(result).toEqual(solve(current().size, restoredViewport))
    expect(result).not.toEqual(solve(current().size, createSolid(base).shape))
  },
)

test('an Agent batch binds a copied edge to the uncommitted prefix and rejects spoofed references atomically', async () => {
  const {execute, edit, current, service} = harness()
  const row = {
    op: 'append',
    modifier: {
      id: 'op1',
      kind: 'linearArray',
      axis: 'X',
      count: 2,
      spacing: 6,
      enabled: true,
    },
  }
  const split = {
    id: 'op2',
    kind: 'split',
    anchors: [4, 0, 0.125, 8, 0, 0.125],
    enabled: true,
  }
  const submit = (modifier: object) =>
    execute('apply', {...edit(), ops: [row, {op: 'append', modifier}]})
  await expect(
    submit({...split, refs: ['box:4', 'box:5']}),
  ).rejects.toMatchObject({code: 'INVALID_ARGUMENT'})
  expect(service.apply).not.toHaveBeenCalled()
  await submit(split)
  expect(service.apply).toHaveBeenCalledTimes(1)
  expect(current().shape.effects?.[1]).toMatchObject({
    refs: ['box:4/op1:linearArray:1', 'box:5/op1:linearArray:1'],
  })
  const result = solve(
    {...current().size, width: 5},
    decode(encode(current().shape))!,
  )
  expect(Object.values(result.origins ?? {})).toContain(
    'box:4/op1:linearArray:1/op2:mid',
  )
})

test.each([
  {
    kind: 'edgeBevel' as const,
    anchors: [-2, 0, 0.125, 2, 0, 0.125],
    width: 0.03,
  },
  {
    kind: 'fillet' as const,
    anchors: [-2, 0, 0.125, 2, 0, 0.125],
    radius: 0.03,
    segments: 3,
  },
  {kind: 'loft' as const, levels: [{x: 0, y: 1, z: 0, sx: 0.75, sz: 0.9}]},
  {kind: 'sweep' as const, path: [0, 2, 0]},
  {kind: 'revolve' as const, radius: 3, angle: 180, segments: 12},
])('Agent and viewport $kind use identical saved geometry', async (effect) => {
  const {execute, edit, current} = harness()
  const original = current()
  const viewport = appendEffect(original.shape, effect)
  await execute('apply', {
    ...edit(),
    ops: [{op: 'append', modifier: {...effect, id: 'op1', enabled: true}}],
  })
  const actual = solve(current().size, decode(encode(current().shape))!)
  expect(actual).toEqual(solve(original.size, decode(encode(viewport))!))
  expect(actual.positions).not.toEqual(
    solve(original.size, original.shape).positions,
  )
})

test.each([
  'cyl',
  'cone',
  'sphere',
  'icosphere',
  'torus',
  'pipe',
  'gear',
  'thread',
  'text3d',
])('create %s produces a solvable, editable operation', async (primitive) => {
  const {execute, current} = harness()
  await execute('create', {
    base: {kind: 'primitive', primitive, size: 2, height: 1},
  })
  const {size, shape} = current()
  expect(shape.effects).toMatchObject([
    {kind: 'operation', op: primitive, enabled: true},
  ])
  expect(solve(size, shape).indices.length).toBeGreaterThan(0)
})

test('invalid primitive and workplane options fail before placement', async () => {
  const {execute, service} = harness()
  const primitive = {kind: 'primitive', primitive: 'cyl', size: 1, height: 1}
  const position = {x: 0, y: 0, z: 0}
  for (const patch of [
    {segments: 2},
    {segments: 3.5},
    {primitive: 'icosphere', segments: 5},
    {text: 'x'},
    {primitive: 'unknown'},
  ]) {
    await expect(
      execute('create', {base: {...primitive, ...patch}}),
    ).rejects.toMatchObject({code: 'INVALID_ARGUMENT'})
  }
  for (const patch of [
    {normal: {x: 1, y: 0, z: 0}},
    {position, normal: position},
  ]) {
    await expect(execute('create', {base, ...patch})).rejects.toMatchObject({
      code: 'INVALID_ARGUMENT',
    })
  }
  expect(service.create).not.toHaveBeenCalled()
})

test('an initial geometry recipe is committed together with the base', async () => {
  const {execute, service, current} = harness()
  const recipe = 'result = box(2, 1, 1)'
  await expect(
    execute('create', {base, recipe: ' '.repeat(12)}),
  ).rejects.toMatchObject({code: 'INVALID_ARGUMENT'})
  expect(service.create).not.toHaveBeenCalled()
  await expect(execute('create', {base, recipe})).resolves.toMatchObject({
    revision: 2,
  })
  expect(current().shape.effects).toMatchObject([
    {kind: 'recipe', code: recipe},
  ])
  expect(service.create).toHaveBeenCalledTimes(1)
  expect(service.apply).not.toHaveBeenCalled()
})
