import {strict as assert} from 'node:assert'
import {beforeEach, test} from 'node:test'
import {createPlaygroundScene} from './playgroundScene'
import {IDBFactory} from 'fake-indexeddb'
import {
  loadSceneSyncState,
  SceneRevisionConflictError,
} from '@dreamerbird/workbench/scene-sync'
import project from '../../../packages/core/src/utils/state/__fixtures__/0.7/representative.json'
import {
  createPlaygroundStore,
  parsePlaygroundProject,
  serializePlaygroundProject,
} from './playgroundStore'

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory()
})

const seed = () => ({
  definitionVersion: '0.4.0',
  revisionHistory: [],
  sheetsById: {},
})

void test('seeds once across tabs, then restores autosaves and explicit blank scenes', async () => {
  let seeds = 0
  const create = () =>
    createPlaygroundStore(() => {
      seeds++
      return seed()
    })
  const first = create()
  const [one, two] = await Promise.all([first.load(), create().load()])
  assert.deepEqual(one, two)
  assert.deepEqual(one?.content, seed())

  const sync = await loadSceneSyncState(first)
  await sync.onStateChange(project)
  assert.equal(sync.hasUnsavedChanges(), false)
  assert.deepEqual((await create().load())?.content, project)

  await first.replace(undefined)
  const blank = await create().load()
  assert.ok(blank)
  assert.notEqual(blank.revision, one?.revision)
  assert.equal(blank.content, undefined)
  assert.equal(seeds, 1)
})

void test('stale saves and replacements leave the newer scene intact', async () => {
  const first = createPlaygroundStore(seed)
  const second = createPlaygroundStore(seed)
  const a = await loadSceneSyncState(first)
  const b = await loadSceneSyncState(second)
  await a.onStateChange(project)
  await assert.rejects(b.onStateChange(seed()), SceneRevisionConflictError)
  assert.equal(b.hasUnsavedChanges(), true)
  assert.equal(second.getStatus(), 'error')
  await assert.rejects(second.replace(undefined), SceneRevisionConflictError)
  assert.deepEqual((await second.load())?.content, project)
  assert.equal(second.getStatus(), 'saved')
})

void test('status tracks transaction completion and failed writes roll back', async () => {
  const store = createPlaygroundStore(seed)
  const sync = await loadSceneSyncState(store)
  const changes: string[] = []
  const unsubscribe = store.onStatus(() => changes.push(store.getStatus()))
  await sync.onStateChange(project)
  await assert.rejects(sync.onStateChange({invalid: () => {}}))
  unsubscribe()
  assert.deepEqual((await store.load())?.content, project)
  assert.deepEqual(changes, ['saving', 'saved', 'saving', 'error'])
})

void test('native project files round-trip tracks and asset references', async () => {
  const store = createPlaygroundStore(seed)
  await store.load()
  const text = serializePlaygroundProject(project)
  assert.deepEqual(JSON.parse(text), project)
  await store.replace(parsePlaygroundProject(text))
  assert.deepEqual((await store.load())?.content, project)
})

void test('invalid files cannot replace a saved scene', async () => {
  const store = createPlaygroundStore(seed)
  const original = await store.load()
  assert.throws(() => parsePlaygroundProject('{'))
  const badTrack = structuredClone(project)
  badTrack.sheetsById.SheetA.sequence.tracksByObject.obj.trackData[
    '1'
  ].keyframes.byId['0'].handles = []
  for (const invalid of [
    badTrack,
    null,
    {},
    {...project, definitionVersion: 'future'},
    {...project, revisionHistory: [1]},
    {...project, sheetsById: []},
    {...project, sheetsById: {Scene: null}},
    {...project, sheetsById: {Scene: {staticOverrides: {byObject: []}}}},
  ]) {
    assert.throws(() => parsePlaygroundProject(JSON.stringify(invalid)))
    await assert.rejects(store.replace(invalid))
  }
  assert.deepEqual(await store.load(), original)
})

void test('DreamBird reopens an existing Theatre database without reseeding it', async () => {
  const old = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('theatre-studio-playground', 1)
    request.onupgradeneeded = () => {
      const scene = request.result.createObjectStore('scene')
      scene.put('old-revision', 'revision')
      scene.put(project, 'content')
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  old.close()
  const store = createPlaygroundStore(createPlaygroundScene)
  assert.deepEqual(await store.load(), {
    revision: 'old-revision',
    content: project,
  })
  const courier = createPlaygroundScene()
  await store.replace(
    parsePlaygroundProject(serializePlaygroundProject(courier)),
  )
  assert.deepEqual((await store.load())?.content, courier)
})
