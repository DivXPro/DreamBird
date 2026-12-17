import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {
  loadSceneSyncState,
  SceneCommitRejectedError,
  SceneRevisionConflictError,
} from '../sceneSync'
import {createLocalSceneSync, type LocalScenePersist} from './localSync'

test('loads the exported M31 prism unchanged and publishes only committed geometry', async () => {
  const sample = join(
    __dirname,
    '../../../../../docs/verification/samples/m31/prism.json',
  )
  const prism = JSON.parse(readFileSync(sample, 'utf8'))
  const local = createLocalSceneSync(prism, 'editor')
  const editor = await loadSceneSyncState(local.adapter)
  const viewer = local.openObserver('viewer')
  const other = local.openObserver('other')
  const notify = jest.fn()
  viewer.subscribe(notify)
  expect(viewer).not.toHaveProperty('commit')
  expect(editor.initialState).toEqual(prism)
  const draft = editor.initialState as typeof prism
  const objects = draft.sheetsById.Scene.staticOverrides.byObject
  const [
    {
      procedural: {uid},
    },
  ] = JSON.parse(objects.Placements.list)
  const mesh = objects['Editable mesh']
  const model = JSON.parse(mesh.modelingDocument)
  const view = {selection: [uid], camera: [0, 2, 4], playhead: 3, tool: 'move'}
  viewer.view.update(view)
  other.view.update({gesture: {delta: 1}, playhead: 1})
  model.base.editable.generation++
  model.base.editable.vertices[0].position[0] = -0.1
  mesh.modelingDocument = JSON.stringify(model)
  expect(viewer.snapshot()).toEqual({state: prism, revision: 0})
  expect(viewer.geometry.resolve(uid).generation).toBe(1)
  other.view.update({gesture: null})
  other.close()
  expect(notify).not.toHaveBeenCalled()
  expect(local.history()).toEqual([])

  await editor.onStateChange(draft)
  expect(notify.mock.calls).toEqual([[1]])
  expect(viewer.view.getSnapshot()).toMatchObject({...view, gesture: null})
  expect(viewer.snapshot()).toEqual({state: draft, revision: 1})
  expect(viewer.geometry.resolve(uid).generation).toBe(2)
  expect((await loadSceneSyncState(local.adapter)).initialState).toEqual(draft)
  expect(local.history()).toMatchObject([
    {
      actor: {actorId: 'editor'},
      reads: [{resourceId: 'scene', version: 0}],
      writes: [{resourceId: 'scene', version: 1}],
      before: prism,
      after: draft,
    },
  ])
  local.dispose()
  expect(() => viewer.snapshot()).toThrow()
  await expect(local.adapter.load()).rejects.toThrow()
})

test('replays the original receipt without rolling back a later project', async () => {
  const local = createLocalSceneSync({x: 0}, 'editor')
  const first = {baseRevision: '0', content: {x: 1}, commitId: 'one'}
  const second = {baseRevision: '1', content: {x: 2}, commitId: 'two'}
  await local.adapter.commit(first)
  await local.adapter.commit(second)
  await expect(local.adapter.commit(first)).resolves.toEqual({revision: '1'})
  await expect(
    local.adapter.commit({...first, content: {x: 3}}),
  ).rejects.toBeInstanceOf(SceneCommitRejectedError)
  expect(local.receipt('one')).toEqual({
    status: 'COMMITTED',
    commitId: 'one',
    revision: 1,
  })
  expect(local.history()).toHaveLength(2)
  expect(await local.adapter.load()).toEqual({content: {x: 2}, revision: '2'})
  local.dispose()
})

test('keeps stale drafts unsaved and rejects accidental revision coercion', async () => {
  const local = createLocalSceneSync({x: 0}, 'editor')
  const stale = await loadSceneSyncState(local.adapter)
  for (const baseRevision of [null, '', '00', '0.0']) {
    await expect(
      local.adapter.commit({baseRevision, content: {x: 4}, commitId: 'bad'}),
    ).rejects.toBeInstanceOf(SceneRevisionConflictError)
  }
  await local.adapter.commit({
    baseRevision: '0',
    content: {x: 1},
    commitId: 'one',
  })
  await expect(stale.onStateChange({x: 2})).rejects.toMatchObject({
    name: 'SceneRevisionConflictError',
    currentRevision: '1',
  })
  expect(stale.hasUnsavedChanges()).toBe(true)
  expect(local.history()).toHaveLength(1)
  local.dispose()
})

test('an unknown persistence outcome retries the original write before publishing', async () => {
  const persist = jest
    .fn<ReturnType<LocalScenePersist>, Parameters<LocalScenePersist>>()
    .mockResolvedValueOnce('UNKNOWN')
    .mockResolvedValue('COMMITTED')
  const local = createLocalSceneSync({x: 0}, 'editor', persist)
  const editor = await loadSceneSyncState(local.adapter)
  const viewer = local.openObserver('viewer')
  const notify = jest.fn()
  viewer.subscribe(notify)
  const draft = {x: 1}
  await expect(editor.onStateChange(draft)).rejects.toThrow()
  const [[entry]] = persist.mock.calls
  expect(local.receipt(entry.commitId)).toMatchObject({status: 'UNKNOWN'})
  expect(editor.hasUnsavedChanges()).toBe(true)
  expect(viewer.snapshot()).toEqual({state: {x: 0}, revision: 0})
  expect(notify).not.toHaveBeenCalled()
  expect(local.history()).toEqual([])

  await editor.onStateChange(draft)
  expect(persist.mock.calls).toEqual([[entry], [entry]])
  expect(local.receipt(entry.commitId)).toEqual(entry.receipt)
  expect(editor.hasUnsavedChanges()).toBe(false)
  expect(notify.mock.calls).toEqual([[1]])
  expect(local.history()).toEqual([entry])
  local.dispose()
})

test('a definitive rejection lets the next edit replace the failed draft', async () => {
  const persist = jest
    .fn<ReturnType<LocalScenePersist>, Parameters<LocalScenePersist>>()
    .mockResolvedValueOnce('REJECTED')
    .mockResolvedValue('COMMITTED')
  const local = createLocalSceneSync({x: 0}, 'editor', persist)
  const editor = await loadSceneSyncState(local.adapter)
  await expect(editor.onStateChange({x: 1})).rejects.toBeInstanceOf(
    SceneCommitRejectedError,
  )
  expect(editor.hasUnsavedChanges()).toBe(true)
  expect(local.receipt(persist.mock.calls[0][0].commitId)).toBeUndefined()
  await editor.onStateChange({x: 2})
  expect(persist).toHaveBeenCalledTimes(2)
  expect(local.history()).toMatchObject([{before: {x: 0}, after: {x: 2}}])
  local.dispose()
})

test('compares the saved JSON form of projects with undefined optional fields', async () => {
  const local = createLocalSceneSync({x: 0, optional: undefined}, 'editor')
  const change = {
    commitId: 'edit',
    baseRevision: '0',
    content: {x: 1, optional: undefined},
  }
  await local.adapter.commit(change)
  await expect(
    local.adapter.commit({...change, content: {x: 1}}),
  ).resolves.toEqual({revision: '1'})
  const [entry] = local.history()
  expect(entry.before).not.toHaveProperty('optional')
  expect(entry.after).not.toHaveProperty('optional')
  expect(change.content).toHaveProperty('optional')
  const editor = await loadSceneSyncState(local.adapter)
  for (const bad of [NaN, [undefined], () => true, new Map()]) {
    await expect(editor.onStateChange({x: bad})).rejects.toBeInstanceOf(
      SceneCommitRejectedError,
    )
  }
  await editor.onStateChange({x: 2})
  expect(local.history()).toHaveLength(2)
  local.dispose()
})
