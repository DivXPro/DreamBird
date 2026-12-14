import type {Solid} from '../../modeling/document'
import {createSolid, inputHash} from '../../modeling/edits'
import {AgentApiError} from '../errors'
import {AgentCommandRegistry} from '../registry'
import type {AgentRuntime} from '../runtime'
import {registerModelingCommands} from './modeling'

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
  const service = {
    capabilities: () => ({backend: 'wasm'}),
    ensure: jest.fn(pending),
    analyze: jest.fn(async () => ({metrics: {volume: 1}})),
    get: jest.fn(() => ({
      inputHash: inputHash(solid),
      controller: {read: () => ({...solid, status: 'ready'})},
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
    limits: {maxBatch: 64},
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
