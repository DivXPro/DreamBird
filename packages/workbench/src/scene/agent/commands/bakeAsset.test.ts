import {getProject, privateAPI} from '@dreamerbird/core'
import {WebIO} from '@gltf-transform/core'
import {BoxGeometry, Group, Mesh, MeshStandardMaterial, Scene} from 'three'
import {getProjectUserEditing} from '../../../projectUserEditing'
import {modelingService} from '../../modeling/agentService'
import {ModelingRuntime} from '../../modeling/runtime'
import {Library} from '../../assetLibrary/library'
import {
  LibraryError,
  type WritableLibrarySource,
} from '../../assetLibrary/source'
import type {LibraryEntry} from '../../assetLibrary/types'
import {
  registerExportRenderContext,
  type ExportRenderContext,
} from '../../videoExport/exportRenderContext'
import type {SolidController} from '../../modeling/commands'
import {registerSolid} from '../../modeling/output'
import {registerBakeAssetCommand} from './bakeAsset'
import {AgentCommandRegistry} from '../registry'
import {createAgentRuntime} from '../runtime'

let serial = 0
const args = {objectId: 'model:Block', name: 'Block', frame: 10}
const cleanup: Array<() => void> = []
afterEach(() => {
  while (cleanup.length) cleanup.pop()!()
})

function setup(readOnly = false) {
  const entries = new Map<string, LibraryEntry>()
  const blobs = new Map<string, Blob>()
  const source: WritableLibrarySource = {
    id: 'bakes',
    listEntries: async () => [...entries.values()],
    getEntry: async (id) => entries.get(id),
    putEntry: async (entry) => void entries.set(entry.id, entry),
    deleteEntry: async (id) => void entries.delete(id),
    getBlobUrl: async () => 'blob:test',
    putBlob: async (blob) => {
      const id = 'blob-' + blobs.size
      blobs.set(id, blob)
      return id
    },
    deleteBlob: async (id) => void blobs.delete(id),
    getRigAliases: async () => [],
    putRigAlias: async () => {},
  }
  const library = new Library({sources: readOnly ? [] : [source]})
  const project = getProject('bake-' + ++serial)
  const sheet = project.sheet('Scene')
  const runtime = createAgentRuntime({
    project,
    sheet,
    library,
    getWorkbench: () => undefined,
    subscribeHistoric: () => () => {},
  })
  const modeling = new ModelingRuntime({enabled: true})
  const canEdit = jest.fn(() => true)
  runtime.bindHandlers({
    modeling: modelingService(() => ({
      runtime: modeling,
      canEdit,
      includeDemoModel: false,
      place: jest.fn(),
      editing: getProjectUserEditing(sheet.address.projectId),
    })),
  })
  const registry = new AgentCommandRegistry()
  registerBakeAssetCommand(registry, runtime)
  const scene = new Scene()
  const placement = new Group()
  placement.position.x = 123
  const body = new Mesh(
    new BoxGeometry(100, 2, 3),
    new MeshStandardMaterial({color: 'red'}),
  )
  placement.add(body)
  scene.add(placement)
  body.add(new Mesh(new BoxGeometry()))
  const refresh = jest.fn()
  const isExact = jest.fn(() => true)
  const controller = {
    object: {sheet},
    refresh,
    read: () => ({shape: {}}),
    revision: () => 'test-revision',
    isExact,
    awaitExact: async () => {},
  } as unknown as SolidController
  cleanup.push(
    registerSolid(scene, 'Block', {mesh: body, controller, id: 'block'}),
  )
  const context = {
    scene,
    getFrameloop: () => 'always',
    setFrameloop: jest.fn(),
    invalidate: jest.fn(),
    advance: jest.fn(),
  } as unknown as ExportRenderContext
  cleanup.push(registerExportRenderContext(context), runtime.dispose)
  const start = (input = args) =>
    registry.execute('modeling.bakeAsset', input, {
      requestId: 'bake',
      signal: new AbortController().signal,
    }) as Promise<{jobId: string}>
  async function bake() {
    const {jobId} = await start()
    const job = () => runtime.jobs.get<{assetId: string; name: string}>(jobId)
    while (job().state === 'running')
      await new Promise((resolve) => setTimeout(resolve, 1))
    return job()
  }
  return {
    runtime,
    modeling,
    canEdit,
    context,
    body,
    source,
    entries,
    blobs,
    start,
    bake,
    refresh,
    isExact,
  }
}

test('bakes the exact frame as metres with local pivot, normals and material, excluding helpers', async () => {
  const {runtime, context, body, blobs, bake, refresh} = setup()
  const sequence = runtime.sheet.sequence
  sequence.position = 2
  const before = runtime.revision
  refresh.mockImplementation(() => {
    const frame = Math.round(
      sequence.position * privateAPI(sequence).subUnitsPerUnit,
    )
    body.position.y = frame === 10 ? 1 : 0
    body.material.color.set(frame === 10 ? 'blue' : 'red')
  })
  const result = await bake()
  expect(result).toMatchObject({
    state: 'succeeded',
    phase: 'loaded',
    result: {name: 'Block', frame: 10, assetId: expect.any(String)},
  })
  expect(sequence.position).toBe(2)
  expect(context.advance).toHaveBeenCalledTimes(1)
  expect(body.material.color.getHexString()).toBe('ff0000')
  expect(body.position.y).toBe(0)
  expect(body.children).toHaveLength(1)
  expect(runtime.revision).toBe(before)
  const doc = await new WebIO().readBinary(
    new Uint8Array(await blobs.get('blob-0')!.arrayBuffer()),
  )
  const root = doc.getRoot()
  expect(root.listMeshes()).toHaveLength(1)
  const node = root.listNodes().find((n) => n.getMesh())!
  expect(node.getWorldTranslation()).toEqual([0, 1, 0])
  expect(node.getWorldScale()).toEqual([1, 1, 1])
  const prim = node.getMesh()!.listPrimitives()[0]
  expect(prim.getMaterial()!.getBaseColorFactor()).toEqual([0, 0, 1, 1])
  for (const attr of ['normal', 'position']) {
    expect(
      Array.from(prim.getAttribute(attr.toUpperCase())!.getArray()!),
    ).toEqual(Array.from(body.geometry.getAttribute(attr).array))
  }
})

test('same content retries return the saved id, name collisions never replace existing models', async () => {
  const {bake, body, entries, blobs} = setup()
  const first = await bake()
  expect(first.state).toBe('succeeded')
  expect((await bake()).result).toEqual(first.result)
  expect(blobs.size).toBe(1)
  body.material.color.set('green')
  expect((await bake()).result!.name).toBe('Block (2)')
  expect(entries.get(first.result!.assetId)?.name).toBe('Block')
  expect(blobs.size).toBe(2)
})

test('rejects read-only storage, missing models and invalid frames before starting a job', async () => {
  await expect(setup(true).start()).rejects.toMatchObject({
    code: 'INVALID_STATE',
  })
  const {start, refresh} = setup()
  await expect(
    start({...args, objectId: 'model:missing'}),
  ).rejects.toMatchObject({code: 'OBJECT_NOT_FOUND'})
  for (const frame of [-1, 1.1, 100000])
    await expect(start({...args, frame})).rejects.toMatchObject({
      code: 'INVALID_ARGUMENT',
    })
  expect(refresh).not.toHaveBeenCalled()
})

test('quota failure rolls back the blob and permits retry', async () => {
  const {source, blobs, bake} = setup()
  jest
    .spyOn(source, 'putEntry')
    .mockRejectedValueOnce(new LibraryError('quota', 'full'))
  expect(await bake()).toMatchObject({
    state: 'failed',
    error: {code: 'STORAGE_ERROR'},
  })
  expect(blobs.size).toBe(0)
  expect((await bake()).state).toBe('succeeded')
})

test('cancellation during storage compensates only the newly written asset', async () => {
  const {source, blobs, entries, runtime, start} = setup()
  const write = source.putEntry
  let jobId: string
  source.putEntry = async (entry) => {
    await write(entry)
    runtime.jobs.cancel(jobId)
  }
  const removed = new Promise<void>((resolve) => {
    const remove = source.deleteBlob
    source.deleteBlob = async (id) => {
      await remove(id)
      resolve()
    }
  })
  jobId = (await start()).jobId
  await removed
  expect(runtime.jobs.get(jobId).state).toBe('cancelled')
  expect(blobs.size).toBe(0)
  expect(entries.size).toBe(0)
})

test('failed frame never exports a stale body and restores the playhead', async () => {
  const {runtime, isExact, blobs, bake} = setup()
  runtime.sheet.sequence.position = 2
  isExact.mockReturnValue(false)
  expect(await bake()).toMatchObject({
    state: 'failed',
    error: {code: 'INVALID_STATE', details: {key: 'Block', frame: 10}},
  })
  expect(runtime.sheet.sequence.position).toBe(2)
  expect(blobs.size).toBe(0)
})

test('checks modeling capability and permission again after seeking', async () => {
  const {modeling, start, canEdit, refresh, bake, blobs} = setup()
  modeling.config.enabled = false
  await expect(start()).rejects.toMatchObject({code: 'CAPABILITY_UNAVAILABLE'})
  modeling.config.enabled = true
  canEdit.mockReturnValue(false)
  await expect(start()).rejects.toMatchObject({code: 'FORBIDDEN'})
  canEdit.mockReturnValue(true)
  refresh.mockImplementationOnce(() => canEdit.mockReturnValue(false))
  expect(await bake()).toMatchObject({
    state: 'failed',
    error: {code: 'FORBIDDEN'},
  })
  expect(blobs.size).toBe(0)
})

test('ignores another invalid solid while capturing the selected body', async () => {
  const {context, bake} = setup()
  const controller = {
    read: () => ({shape: {}}),
    revision: () => 'test-revision',
    refresh: jest.fn(),
    isExact: () => false,
    awaitExact: async () => {},
  } as unknown as SolidController
  cleanup.push(
    registerSolid(context.scene, 'Other', {
      controller,
      mesh: new Mesh(),
      id: 'other',
    }),
  )
  expect((await bake()).state).toBe('succeeded')
})

test('a command cannot bake the same key from a different active project', async () => {
  const first = setup()
  setup()
  await expect(first.start()).rejects.toMatchObject({code: 'OBJECT_NOT_FOUND'})
  expect(first.blobs.size).toBe(0)
})
