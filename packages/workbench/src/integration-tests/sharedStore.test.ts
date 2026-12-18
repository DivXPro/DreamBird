import {setupTestSheet} from './testUtils'

test('protected projects reject legacy transactions and preview commits but accept client projections', async () => {
  const {studio, project, objPublicAPI} = await setupTestSheet({
    staticOverrides: {byObject: {}},
  })
  const store = studio._store
  const id = project.address.projectId
  const before = store.getCommittedProjectState(id)!
  const x = objPublicAPI.props.position.x
  const preview = store.tempTransaction(({set}) => set(x, 8))
  const projectSnapshot = store.protectProject(id)
  expect(studio.createContentOfSaveFile(id)).toEqual(before)
  expect(() => preview.commit()).toThrow(/authorized edit bus/)
  expect(store.hasTemporaryChanges()).toBe(false)
  expect(() => store.transaction(({set}) => set(x, 9), false)).toThrow(
    /authorized edit bus/,
  )
  const recaptured = store.tempTransaction(() => {})
  recaptured.recapture(({set}) => set(x, 10))
  expect(() => recaptured.commit(false)).toThrow(/authorized edit bus/)
  expect(store.getCommittedProjectState(id)).toEqual(before)
  expect(studio.createContentOfSaveFile(id)).toEqual(before)
  const state = {...before, revisionHistory: ['remote']}
  const apply = () => store.applyCommittedProjectState(id, state)
  expect(apply).toThrow(/authorized edit bus/)
  projectSnapshot(state, apply)
  expect(store.getCommittedProjectState(id)).toEqual(state)
  expect(apply).toThrow(/authorized edit bus/)
  store.protectProject(id)
  expect(() => projectSnapshot(state, apply)).toThrow(/replaced/)
  store.undo()
  expect(store.getCommittedProjectState(id)).toEqual(state)
})

test('a preview cannot overwrite a replacement, but unrelated drafts remain valid', async () => {
  const first = await setupTestSheet({staticOverrides: {byObject: {}}})
  const second = await setupTestSheet({staticOverrides: {byObject: {}}})
  const store = first.studio._store
  const id = first.project.address.projectId
  const replacement = {
    ...store.getCommittedProjectState(id)!,
    revisionHistory: ['replacement'],
  }
  const old = store.tempTransaction(({set}) =>
    set(first.objPublicAPI.props.position.x, 5),
  )
  const other = store.tempTransaction(({set}) =>
    set(second.objPublicAPI.props.position.x, 2),
  )
  store.applyCommittedProjectState(id, replacement)
  expect(() => old.commit()).toThrow(/replaced/)
  other.commit()
  expect(store.hasTemporaryChanges()).toBe(false)
  expect(store.getCommittedProjectState(id)).toEqual(replacement)
  const secondId = second.project.address.projectId
  const committed = store.getCommittedProjectState(secondId)
  store.undo()
  expect(store.getCommittedProjectState(secondId)).not.toEqual(committed)
  store.redo()
  expect(store.getCommittedProjectState(secondId)).toEqual(committed)
  expect(store.getCommittedProjectState(id)).toEqual(replacement)
})

test('one protected write rejects a whole local batch', async () => {
  const local = await setupTestSheet({staticOverrides: {byObject: {}}})
  const shared = await setupTestSheet({staticOverrides: {byObject: {}}})
  const store = local.studio._store
  store.protectProject(shared.project.address.projectId)
  const id = local.project.address.projectId
  const before = store.getCommittedProjectState(id)
  expect(() =>
    store.transaction(({set}) => {
      set(local.objPublicAPI.props.position.x, 1)
      set(shared.objPublicAPI.props.position.x, 2)
    }),
  ).toThrow(/authorized edit bus/)
  expect(store.getCommittedProjectState(id)).toEqual(before)
})
