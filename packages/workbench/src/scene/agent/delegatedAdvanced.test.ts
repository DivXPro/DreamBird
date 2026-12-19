import {delegatedAdvanced} from './delegatedAdvanced'
import type {SharedClient} from '../collaboration/client'
import type {SharedSnapshot} from '../collaboration/shared'

const snapshot = {
  scene: 's',
  incarnation: 'i',
  revision: 3,
  state: {},
  versions: {},
} as SharedSnapshot
function setup(operations = ['*'], resources = ['*']) {
  const client = {
    inspect: jest.fn(async () => ({ok: true})),
    view: () => ({status: {access: {grant: {operations, resources}}}}),
  } as unknown as SharedClient
  const guard = jest.fn((input: {expectedRevision: number}) => {
    if (input.expectedRevision !== snapshot.revision)
      throw new Error('revision conflict')
    return snapshot
  })
  const submit = jest.fn(async () => ({ok: true}) as never)
  const commit = () => ({revision: 4})
  return {api: delegatedAdvanced(client, guard, submit, commit), submit}
}

test('advanced edits serialize their operation, target, payload and observed revision', async () => {
  const {api, submit} = setup()
  await api.assetHealth.repair({
    expectedRevision: 3,
    assetId: 'asset1',
    action: 'history',
    revision: 2,
  })
  expect(submit).toHaveBeenLastCalledWith(
    [
      {
        uid: 'asset:asset1',
        operation: 'repair_asset',
        args: [JSON.stringify({action: 'history', revision: 2})],
      },
    ],
    3,
  )
  await api.bones.map({
    expectedRevision: 3,
    targetId: 'target',
    sourceId: 'source',
    overrides: {a: 'b'},
    version: 1,
  })
  expect(submit).toHaveBeenLastCalledWith(
    [
      {
        uid: 'asset:target',
        operation: 'map_bones',
        args: [
          JSON.stringify({sourceId: 'source', overrides: {a: 'b'}, version: 1}),
        ],
      },
    ],
    3,
  )
  await api.runtimeExtensions.change({
    expectedRevision: 3,
    instanceId: 'r',
    action: 'bake',
  })
  expect(submit).toHaveBeenLastCalledWith(
    [
      {
        uid: 'runtime:r',
        operation: 'runtime_extension',
        args: [JSON.stringify({action: 'bake'})],
      },
    ],
    3,
  )
  await expect(
    api.runtimeExtensions.change({
      expectedRevision: 2,
      instanceId: 'r',
      action: 'bake',
    }),
  ).rejects.toThrow('revision conflict')
})

test('bone queries require delegation for both source and target', async () => {
  const {api} = setup(['map_bones'], ['asset:target'])
  await expect(
    api.bones.preview({
      expectedRevision: 3,
      targetId: 'target',
      sourceId: 'source',
    }),
  ).rejects.toMatchObject({code: 'FORBIDDEN'})
})

test('trusted local bus exposes advanced queries with revision checks', async () => {
  const {createAgentEditApi} = await import('./editCommands')
  const {createLocalEditBus} = await import('../collaboration/editBus')
  const {domainFixture} = await import('../collaboration/domainFixture')
  const {createRuntimeRegistry} = await import(
    '../collaboration/runtimeRegistry'
  )
  const runtime = createRuntimeRegistry()
  const access = {reads: ['transform'], writes: ['transform']}
  runtime.register(
    {
      ...access,
      id: 'custom',
      version: '1.0.0',
      mode: 'deterministic',
      property: 'position.y',
      inputs: {},
    },
    ['base'],
    access,
  )
  const bus = createLocalEditBus({
    domainContext: {runtime},
    scene: 's',
    actorId: 'local',
    state: domainFixture(),
  })
  expect(createAgentEditApi(bus).advanced).toBeUndefined()
  const api = createAgentEditApi(bus, {trustedLocal: true}).advanced!
  await expect(
    api.runtimeExtensions.catalog({expectedRevision: 0}),
  ).resolves.toContainEqual(expect.objectContaining({id: 'custom'}))
  await expect(
    api.assetHealth.list({expectedRevision: 1}),
  ).rejects.toMatchObject({code: 'REVISION_CONFLICT'})
  await expect(
    api.runtimeExtensions.run({
      expectedRevision: 0,
      instanceId: 'demo',
      extension: 'wind',
      version: '1.0.0',
      target: 'box',
      inputs: {amplitude: 2, frequency: 1},
      seed: 7,
      start: 0,
      end: 1,
      fps: 4,
    }),
  ).resolves.toMatchObject({revision: 1})
  await expect(
    api.runtimeExtensions.list({expectedRevision: 1}),
  ).resolves.toMatchObject([{instanceId: 'demo', target: 'box'}])
})
