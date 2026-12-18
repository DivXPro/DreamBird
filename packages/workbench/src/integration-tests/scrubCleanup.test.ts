import {setupTestSheet} from './testUtils'

async function setupScrub() {
  const {studio, project, objPublicAPI, obj} = await setupTestSheet({
    staticOverrides: {byObject: {}},
  })
  const store = studio._store
  const id = project.address.projectId
  const before = store.getCommittedProjectState(id)!
  const scrub = studio.scrub()
  const capture = () =>
    scrub.capture(({set}) => set(objPublicAPI.props.position.x, 2))
  return {studio, store, id, before, scrub, capture, obj}
}

test.each(['protect', 'replace'])(
  'a rejected scrub releases both previews after %s',
  async (action) => {
    const {store, id, before, scrub, capture} = await setupScrub()
    capture()
    expect(store.hasTemporaryChanges()).toBe(true)
    if (action === 'protect') store.protectProject(id)
    else
      store.applyCommittedProjectState(id, {
        ...before,
        revisionHistory: ['replacement'],
      })
    const expected = store.getCommittedProjectState(id)
    expect(() => scrub.commit()).toThrow(
      action === 'protect' ? /authorized edit bus/ : /replaced/,
    )
    expect(scrub.status).toBe('Discarded')
    expect(store.hasTemporaryChanges()).toBe(false)
    expect(store.getCommittedProjectState(id)).toEqual(expected)
  },
)

test('a throwing recapture discards both earlier previews', async () => {
  const {store, id, before, scrub, capture} = await setupScrub()
  capture()
  expect(() =>
    scrub.capture(() => {
      throw new Error('callback failed')
    }),
  ).toThrow('callback failed')
  expect(scrub.status).toBe('Discarded')
  expect(store.hasTemporaryChanges()).toBe(false)
  expect(store.getCommittedProjectState(id)).toEqual(before)
})

test.each([false, true])(
  'failed flag setup rolls back the property preview (recapture=%s)',
  async (recapture) => {
    const {store, id, before, scrub, capture, obj} = await setupScrub()
    if (recapture) capture()
    const read = jest
      .spyOn(obj.template, 'getDefaultsAtPointer')
      .mockImplementationOnce(() => {
        throw new Error('flag setup failed')
      })
    try {
      expect(capture).toThrow('flag setup failed')
    } finally {
      read.mockRestore()
    }
    expect(scrub.status).toBe('Discarded')
    expect(store.hasTemporaryChanges()).toBe(false)
    expect(store.getCommittedProjectState(id)).toEqual(before)
  },
)

test('a reentrant commit rejected before Saaz also clears both previews', async () => {
  const {store, scrub, capture} = await setupScrub()
  capture()
  expect(() => store.transaction(() => scrub.commit())).toThrow(
    /active Studio transaction/,
  )
  expect(scrub.status).toBe('Discarded')
  expect(store.hasTemporaryChanges()).toBe(false)
})
