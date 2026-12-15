import {registerStudio} from '@dreamerbird/workbench/registration'
registerStudio()
import theatre, {getProject, onChange, types as t} from '@dreamerbird/core'
import {privateAPI} from '@dreamerbird/core'
import {globals} from '@dreamerbird/workbench/integration-tests/sceneCoreFixtures'
import {getCoreTicker} from '@dreamerbird/core'
import getWorkbench from '@dreamerbird/workbench/getWorkbench'
import {PLACEMENTS_REGISTRY_KEY} from '../../PlacementManager'
import {bindSceneOutline} from '../../sceneOutline'
import {registerAllAgentCommands} from '../registerCommands'
import {AgentCommandRegistry} from '../registry'
import {createAgentRuntime} from '../runtime'
import {
  registerSceneSheetObject,
  unregisterSceneSheetObject,
} from '../runtime/objectRuntime'

const studio = getWorkbench()
void theatre.init({workbench: true, usePersistentStorage: false})
let projectNumber = 0

async function setup(
  state?: ReturnType<typeof studio.createContentOfSaveFile>,
) {
  const project = getProject(`outline-test-${++projectNumber}`, {
    state: state ?? {
      definitionVersion: globals.currentProjectStateDefinitionVersion,
      revisionHistory: [],
      sheetsById: {},
    },
  })
  getCoreTicker().tick()
  await project.ready
  const sheet = project.sheet('Scene')
  const keys = ['Chair 1', 'Chair 2', 'Chair 3']
  const placements = sheet.object(
    PLACEMENTS_REGISTRY_KEY,
    {list: t.string('[]')},
    {hideFromOutline: true},
  )
  const xyz = (x: number, y: number, z: number) =>
    t.compound({x: t.number(x), y: t.number(y), z: t.number(z)})
  const chairs = keys.map((key, i) => {
    const obj = sheet.object(key, {
      position: xyz(i * 2, 0, 0),
      rotation: xyz(0, 0, 0),
      scale: xyz(1, 1, 1),
      characterPathId: t.string(''),
    })
    registerSceneSheetObject(`model:${key}`, obj)
    return obj
  })
  placements.initialValue = {
    list: JSON.stringify(
      keys.map((key, i) => ({key, position: {x: i * 2, y: 0, z: 0}})),
    ),
  }

  const agent = createAgentRuntime({
    project,
    sheet,
    library: {} as never,
    getWorkbench: () => studio as never,
    subscribeHistoric: (listener) =>
      onChange(privateAPI(project).pointers.historic, () => listener()),
  })
  const stopOutline = bindSceneOutline(sheet)
  const registry = new AgentCommandRegistry()
  registerAllAgentCommands(registry, agent)
  return {
    chairs,
    sheet,
    project,
    revision: () => agent.revision,
    call: (name: string, args: unknown = {}) =>
      registry.execute(name, args, {
        requestId: name,
        signal: new AbortController().signal,
      }) as Promise<any>,
    dispose() {
      stopOutline()
      agent.dispose()
      keys.forEach((key, i) =>
        unregisterSceneSheetObject(`model:${key}`, chairs[i]!),
      )
    },
  }
}

test('agent renames an instance and edits and disbands a native collection with stable object IDs', async () => {
  const scene = await setup()
  try {
    const first = 'model:Chair 1'
    const second = 'model:Chair 2'
    const third = 'model:Chair 3'
    const renamed = await scene.call('objects.rename', {
      objectId: first,
      name: 'Aisle seat',
      expectedRevision: scene.revision(),
    })
    expect(await scene.call('objects.get', {objectId: first})).toMatchObject({
      id: first,
      key: 'Chair 1',
      name: 'Aisle seat',
    })

    const created = await scene.call('collections.create', {
      name: 'Chair row',
      objectIds: [first, second],
      expectedRevision: renamed.revision,
    })
    expect(await scene.call('collections.list')).toEqual([
      {id: created.id, name: 'Chair row', objectIds: [first, second]},
    ])
    const native =
      studio.atomP.historic.projects.stateByProjectId[
        scene.project.address.projectId
      ]!.outlineCollections
    expect(require('@dreamerbird/core').val(native)).toMatchObject([
      {id: created.id, name: 'Chair row', members: ['Chair 1', 'Chair 2']},
    ])

    await expect(
      scene.call('collections.update', {
        id: created.id,
        name: 'Old revision',
        expectedRevision: renamed.revision,
      }),
    ).rejects.toMatchObject({code: 'REVISION_CONFLICT'})
    await expect(
      scene.call('collections.create', {
        name: 'Another row',
        objectIds: [second, third],
        expectedRevision: created.revision,
      }),
    ).rejects.toMatchObject({code: 'INVALID_STATE'})

    const updated = await scene.call('collections.update', {
      id: created.id,
      name: 'Front row',
      objectIds: [first, second, third],
      expectedRevision: created.revision,
    })
    const moved = await scene.call('collections.transform', {
      id: created.id,
      translation: {x: 0, y: 0, z: 5},
      rotation: {x: 0, y: Math.PI / 2, z: 0},
      scale: 2,
      expectedRevision: updated.revision,
    })
    const positions = scene.chairs.map((chair) => chair.value.position)
    for (const [i, position] of positions.entries()) {
      expect(position.x).toBeCloseTo(2)
      expect(position.z).toBeCloseTo(9 - 4 * i)
    }

    const edited = await scene.call('objects.update', {
      objectId: second,
      props: {position: {x: 8, y: 0, z: 5}},
      expectedRevision: moved.revision,
    })
    expect(scene.chairs[1]!.value.position).toEqual({x: 8, y: 0, z: 5})
    expect(scene.chairs[0]!.value.position).toEqual(positions[0])
    expect(scene.chairs[2]!.value.position).toEqual(positions[2])

    const reduced = await scene.call('collections.update', {
      id: created.id,
      objectIds: [first],
      expectedRevision: edited.revision,
    })
    expect(await scene.call('collections.list')).toEqual([
      {id: created.id, name: 'Front row', objectIds: [first]},
    ])
    const emptied = await scene.call('collections.update', {
      id: created.id,
      objectIds: [],
      expectedRevision: reduced.revision,
    })
    expect(await scene.call('collections.list')).toEqual([
      {id: created.id, name: 'Front row', objectIds: []},
    ])
    await scene.call('collections.delete', {
      id: created.id,
      expectedRevision: emptied.revision,
    })
    expect(await scene.call('collections.list')).toEqual([])
    expect(await scene.call('objects.list')).toHaveLength(3)
  } finally {
    scene.dispose()
  }
})

test('the scene state carries native collections and names to a new project', async () => {
  const source = await setup()
  const first = 'model:Chair 1'
  const second = 'model:Chair 2'
  let state: ReturnType<typeof studio.createContentOfSaveFile>
  let id: string
  try {
    const renamed = await source.call('objects.rename', {
      objectId: first,
      name: 'Aisle',
    })
    const created = await source.call('collections.create', {
      name: 'Bench area',
      objectIds: [first, second],
      expectedRevision: renamed.revision,
    })
    id = created.id
    state = studio.createContentOfSaveFile(source.project.address.projectId)
  } finally {
    source.dispose()
  }

  const copy = await setup(state)
  try {
    expect(await copy.call('objects.get', {objectId: first})).toMatchObject({
      id: first,
      name: 'Aisle',
    })
    expect(await copy.call('collections.list')).toEqual([
      {id, name: 'Bench area', objectIds: [first, second]},
    ])
    studio.transaction(({set}) =>
      set(copy.chairs[1]!.props.characterPathId, 'path:any'),
    )
    getCoreTicker().tick()
    const before = copy.chairs.map((chair) => chair.value.position)
    await expect(
      copy.call('collections.transform', {id, translation: {x: 5, y: 0, z: 0}}),
    ).rejects.toMatchObject({code: 'INVALID_STATE'})
    expect(copy.chairs.map((chair) => chair.value.position)).toEqual(before)
  } finally {
    copy.dispose()
  }
})
