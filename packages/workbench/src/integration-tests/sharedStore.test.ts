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
