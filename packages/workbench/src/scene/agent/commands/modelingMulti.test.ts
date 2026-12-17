import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {Scene} from 'three'
import {getProjectUserEditing} from '../../../projectUserEditing'
import type * as AgentService from '../../modeling/agentService'
import type * as Commands from '../../modeling/commands'
import {encode, box, initialSize, type Solid} from '../../modeling/document'
import {topologyFromPacket, type EditableRequest} from '../../modeling/editable'
import {bindKernel, bindTopology, InvalidGeometry} from '../../modeling/kernel'
import {ModelingRuntime} from '../../modeling/runtime'
import {AgentApiError} from '../errors'
import {AgentCommandRegistry} from '../registry'
import type {AgentRuntime} from '../runtime'
import {registerModelingCommands} from './modeling'
import {registerPipeCommands} from './pipe'

jest.mock('../../../runtime', () =>
  jest.requireActual('../../../projectUserEditing'),
)
jest.mock('../propAccess', () => ({isPropSequenced: () => false}))
jest.mock('@dreamerbird/core', () => ({
  ...jest.requireActual('@dreamerbird/core'),
  getWorkbenchSync: () => mockStudio,
}))
const mockStudio = {
  selection: [],
  transaction: jest.fn(),
}
const {modelingService} = jest.requireActual<typeof AgentService>(
  '../../modeling/agentService',
)
const {bindSolid} = jest.requireActual<typeof Commands>(
  '../../modeling/commands',
)
const instance = new WebAssembly.Instance(
  new WebAssembly.Module(
    readFileSync(join(__dirname, '../../modeling/kernel.wasm')),
  ),
)
const render = bindKernel(instance)
const edit = bindTopology(instance)
function setup(lease?: () => object | undefined) {
  mockStudio.transaction.mockReset().mockImplementation((write) =>
    write({
      set: (value: {modelingDocument: string}, doc: string) => {
        value.modelingDocument = doc
      },
    }),
  )
  const runtime = new ModelingRuntime({
    enabled: true,
    wasmUrl: 'test',
    workerFactory: () => {
      const worker = {
        onmessage: (_: unknown) => {},
        postMessage({
          id,
          protocol,
          topology,
        }: {
          id: number
          protocol: number
          topology: EditableRequest
        }) {
          worker.onmessage({data: {id, protocol, result: edit(topology)}})
        },
        terminate: jest.fn(),
      }
      return worker as unknown as Worker
    },
  })
  const evaluate = jest
    .spyOn(runtime, 'evaluate')
    .mockImplementation(async (_, size, _preview, shape) => render(size, shape))
  const scene = new Scene()
  const service = modelingService(() => ({
    runtime,
    canEdit: () => !lease,
    lease,
    editing: getProjectUserEditing('multi'),
    includeDemoModel: false,
    place: jest.fn(),
  }))
  function mount(key: string, solid: Solid = {shape: box, size: initialSize}) {
    const value = {
      modelingDocument: encode(solid.shape),
      modelingParams: solid.size,
    }
    const obj = {
      address: {projectId: 'multi', objectKey: key},
      sheet: {sequence: {position: 0}},
      props: {modelingDocument: value},
      value,
      onValuesChange: () => () => {},
    } as unknown as Parameters<typeof bindSolid>[0]
    const controller = bindSolid(obj, runtime, jest.fn(), jest.fn(), true, {
      ...solid,
      mesh: render(solid.size, solid.shape),
    })
    runtime.mount(
      key,
      scene,
      controller,
      {} as Parameters<typeof runtime.mount>[3],
    )
    return controller
  }
  const registry = new AgentCommandRegistry()
  let revision = 1
  let serial = 0
  service.create = async ({solid}) => {
    const key = 'part:' + ++serial
    mount(key, solid)
    return key
  }
  service.ensure = async () => {}
  const agent = {
    get revision() {
      return revision
    },
    handlers: {modeling: service},
    assertCurrent: jest.fn(),
    assertRevision: (expected: number) => {
      if (expected !== revision)
        throw new AgentApiError('REVISION_CONFLICT', 'stale')
    },
    nextRevision: jest.fn(async () => ++revision),
  } as unknown as AgentRuntime
  registerModelingCommands(registry, agent)
  registerPipeCommands(registry, agent)
  const run = (name: string, args: unknown) =>
    registry.execute(name, args, {
      requestId: 'multi',
      signal: new AbortController().signal,
    })
  const keys = ['left', 'right']
  const members = keys.map((key) => mount(key))
  const targets = keys.map((key, i) => ({
    objectId: 'model:' + key,
    expectedInputHash: service.get(key).inputHash,
    expectedGeneration: 0,
    ops: [{op: 'createVertex', position: [i, 1, 0]}] as unknown[],
  }))
  const apply = () => run('modeling.applyMulti', {targets, expectedRevision: 1})
  return {run, apply, targets, members, mount, evaluate, agent}
}

test('Scene Pipe example validates without writes and atomically edits the two new meshes', async () => {
  const {run, agent} = setup()
  const script = readFileSync(
    join(__dirname, '../../../../../../examples/pipe/multi-mesh.pipe'),
    'utf8',
  )
  await expect(run('pipe.validate', {script})).resolves.toMatchObject({
    revision: 1,
    steps: 3,
  })
  expect(agent.nextRevision).not.toHaveBeenCalled()
  await expect(
    run('pipe.execute', {script, expectedRevision: 1}),
  ).resolves.toMatchObject({
    objects: {left: 'model:part:1', right: 'model:part:2'},
    revision: 4,
  })
  expect(mockStudio.transaction).toHaveBeenCalledTimes(1)
  for (const key of ['part:1', 'part:2']) {
    const mesh = agent.handlers.modeling!.get(key).controller.read().shape
      .editable!
    expect(mesh.generation).toBe(1)
    expect(mesh.vertices).toHaveLength(3)
  }
})

test('same local IDs can be edited independently without changing viewport selection', async () => {
  const {targets, apply, members} = setup()
  const edge = topologyFromPacket(members[0].packet()!).edges[0].id
  targets.forEach((target, i) => {
    target.ops = [{op: 'bevel', edges: [edge], amount: 0.02 + i * 0.01}]
  })
  await expect(apply()).resolves.toMatchObject({
    revision: 2,
    results: targets.map(({objectId, expectedInputHash}) => ({
      objectId,
      inputHash: expect.not.stringMatching(expectedInputHash),
      generation: 1,
    })),
  })
  expect(mockStudio.transaction).toHaveBeenCalledTimes(1)
  expect(mockStudio.selection).toEqual([])
  expect(members[0].read().shape).not.toEqual(members[1].read().shape)
})

test.each([
  [{expectedInputHash: 'stale'}, 'REVISION_CONFLICT'],
  [{expectedGeneration: 5}, 'REVISION_CONFLICT'],
  [{ops: [{op: 'dissolve', edges: [9999]}]}, 'INVALID_ARGUMENT'],
  [{ops: [{op: 'separate', mode: 'loose'}]}, 'INVALID_ARGUMENT'],
  [{objectId: 'model:left'}, 'INVALID_ARGUMENT'],
  [{objectId: 'camera:other'}, 'INVALID_ID_KIND'],
  [{extra: true}, 'INVALID_ARGUMENT'],
])('target conflict %j leaves both models intact', async (change, code) => {
  const {apply, targets, members, agent} = setup()
  Object.assign(targets[1], change)
  await expect(apply()).rejects.toMatchObject({code, details: {targetIndex: 1}})
  expect(mockStudio.transaction).not.toHaveBeenCalled()
  expect(agent.nextRevision).not.toHaveBeenCalled()
  for (const member of members) expect(member.read().shape).toEqual(box)
})

test.each(['replace', 'geometry'])(
  'rollback staged results after %s failure',
  async (failure) => {
    const {evaluate, apply, members, mount} = setup()
    evaluate.mockImplementationOnce(async (_, size, _preview, shape) => {
      if (failure === 'replace') mount('right')
      else throw new InvalidGeometry()
      return render(size, shape)
    })
    await expect(apply()).rejects.toMatchObject({
      code: failure === 'replace' ? 'REVISION_CONFLICT' : 'INVALID_ARGUMENT',
    })
    expect(mockStudio.transaction).not.toHaveBeenCalled()
    for (const member of members) {
      expect(member.isExact()).toBe(true)
      expect(member.read().shape).toEqual(box)
    }
  },
)

test('a new project revision during exact evaluation cancels all staged meshes', async () => {
  const {evaluate, agent, apply, members} = setup()
  evaluate.mockImplementationOnce(async (_, size, _preview, shape) => {
    await agent.nextRevision()
    return render(size, shape)
  })
  await expect(apply()).rejects.toMatchObject({code: 'REVISION_CONFLICT'})
  expect(mockStudio.transaction).not.toHaveBeenCalled()
  for (const controller of members) {
    expect(controller.isExact()).toBe(true)
    expect(controller.read().shape).toEqual(box)
  }
})

test('meshEdit rejects duplicate references and malformed ops before either constructor runs', async () => {
  const {run, agent} = setup()
  const batch = JSON.stringify(
    JSON.stringify([{op: 'createVertex', position: [1, 2, 3]}]),
  )
  for (const line of [
    'meshEdit([a,a], [' + batch + ',' + batch + '])',
    'meshEdit([a,b], [' + batch + ',"broken"])',
    'meshEdit([a,unknown], [' + batch + ',' + batch + '])',
  ]) {
    const script = [
      'a = solid("result = base")',
      'b = solid("result = base")',
      line,
    ].join('\n')
    await expect(run('pipe.execute', {script})).rejects.toMatchObject({
      code: 'INVALID_ARGUMENT',
      details: {line: 3, completed: 0},
    })
  }
  expect(agent.nextRevision).not.toHaveBeenCalled()
  expect(mockStudio.transaction).not.toHaveBeenCalled()
})

test('a host modeling lease enables solid preflight only during the authorized command', async () => {
  let current: object | undefined
  const {run, agent} = setup(() => current)
  const input = {script: 's = solid("result = box(2.8, 2.8, 0.36)")'}
  await expect(run('pipe.validate', input)).rejects.toMatchObject({
    code: 'CAPABILITY_UNAVAILABLE',
    message: 'READ_ONLY',
  })
  current = {}
  await expect(run('pipe.validate', input)).resolves.toMatchObject({steps: 1})
  current = undefined
  await expect(run('pipe.validate', input)).rejects.toMatchObject({
    message: 'READ_ONLY',
  })
  expect(agent.nextRevision).not.toHaveBeenCalled()
})
