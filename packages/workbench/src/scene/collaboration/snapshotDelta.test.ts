import {domainFixture} from './domainFixture'
import {
  applySnapshotDelta,
  createSnapshotDeltaCache,
  validSnapshot,
} from './snapshotDelta'
import type {SharedDelta, SharedSnapshot} from './shared'

function snapshot(revision: number): SharedSnapshot {
  return {
    scene: 'stage',
    incarnation: 'run',
    revision,
    state: domainFixture(),
    versions: {},
  }
}

function patch(base: number, revision: number): SharedDelta {
  return {
    scene: 'stage',
    incarnation: 'run',
    base,
    revision,
    put: {},
    remove: [],
    versions: {},
  }
}

test('empty deltas preserve snapshot identity and invalid deltas cannot change the snapshot', () => {
  const original = {
    ...snapshot(2),
    versions: {'transform:box': {revision: 2, generation: 2}},
  }
  const change = patch(2, 3)
  expect(applySnapshotDelta(original, patch(2, 2))).toBe(original)
  for (const candidate of [
    null,
    {...change, incarnation: 'other'},
    {...change, scene: 'other'},
    {...change, base: 1},
    {...change, revision: -1},
    {...change, revision: Number.MAX_SAFE_INTEGER + 1},
    {...change, put: {Box: []}},
    {...change, put: {Box: {}}, remove: ['Box']},
    {...change, put: JSON.parse('{"__proto__":{"polluted":true}}')},
    {...change, remove: ['Box', 'Box']},
    {...change, remove: [10]},
    {...change, versions: {'transform:box': {revision: 3, generation: 1}}},
    {...change, versions: {'transform:box': {revision: 2, generation: 2}}},
    {...change, versions: {'transform:box': {revision: 4, generation: 3}}},
    {...patch(2, 2), remove: ['Box']},
  ]) {
    expect(applySnapshotDelta(original, candidate)).toBeUndefined()
  }
  expect(original.state).toEqual(domainFixture())
})

function editedSnapshot(
  previous: SharedSnapshot,
  revision: number,
): SharedSnapshot & {state: ReturnType<typeof domainFixture>} {
  const state = previous.state as ReturnType<typeof domainFixture>
  const {Scene} = state.sheetsById
  const {byObject} = Scene.staticOverrides
  return {
    ...previous,
    revision,
    state: {
      ...state,
      sheetsById: {
        Scene: {
          ...Scene,
          staticOverrides: {
            ...Scene.staticOverrides,
            byObject: {
              ...byObject,
              Box: {...byObject.Box, position: {x: revision}},
            },
          },
        },
      },
    },
  }
}

test('a delta that advances the revision requires object changes and the complete stamp manifest', () => {
  const original = snapshot(0)
  const next = editedSnapshot(original, 1)
  const state = next.state.sheetsById.Scene.staticOverrides.byObject
  state.Lamp = {...state.Lamp, position: {x: 2}}
  const versions = Object.fromEntries(
    ['transform:box', 'transform:lamp'].map((key) => [
      key,
      {generation: 1, revision: 1},
    ]),
  )
  const cache = createSnapshotDeltaCache()
  const complete = {...next, versions}
  cache.append(original, complete, Object.keys(versions))
  const delta = cache.read(original, complete)!
  expect(applySnapshotDelta(original, delta)).toStrictEqual(complete)
  expect(applySnapshotDelta(original, patch(0, 1))).toBeUndefined()
  expect(
    applySnapshotDelta(original, {...delta, put: {}, remove: []}),
  ).toBeUndefined()
  expect(applySnapshotDelta(original, {...delta, versions: {}})).toBeUndefined()
  expect(
    applySnapshotDelta(original, {...delta, put: {Box: delta.put.Box}}),
  ).toBeUndefined()
  expect(
    applySnapshotDelta(original, {
      ...delta,
      versions: {'transform:box': versions['transform:box']},
    }),
  ).toBeUndefined()
  expect(
    applySnapshotDelta(original, {...delta, checksum: undefined}),
  ).toBeUndefined()
  cache.clear()
  const versionsOnly = {...original, revision: 1, versions}
  cache.append(original, versionsOnly, Object.keys(versions))
  expect(cache.read(original, versionsOnly)).toBeUndefined()
})

test('full snapshots validate every resource stamp without requiring stamps for initial resources', () => {
  const original = snapshot(2)
  const valid = {revision: 2, generation: 1}
  expect(validSnapshot(original)).toBe(true)
  for (const stamp of [
    null,
    {revision: 3, generation: 1},
    {revision: 1.5, generation: 1},
    {revision: 1, generation: 0},
    {revision: 1, generation: Number.MAX_SAFE_INTEGER + 1},
  ]) {
    expect(
      validSnapshot({...original, versions: {good: valid, bad: stamp}}),
    ).toBe(false)
  }
})
test.each(['root', 'sheet table', 'scene', 'overrides'])(
  'a change outside the object table in %s clears the index',
  (level) => {
    const cache = createSnapshotDeltaCache()
    const original = snapshot(0)
    const first = {
      ...editedSnapshot(original, 1),
      versions: {'transform:box': {generation: 1, revision: 1}},
    }
    cache.append(original, first, Object.keys(first.versions))
    expect(cache.read(original, first)).toMatchObject({
      base: 0,
      revision: 1,
      put: {Box: {position: {x: 1}}},
    })
    const state = original.state as ReturnType<typeof domainFixture>
    const {sheetsById} = state
    const {Scene} = sheetsById
    const alternate = {
      root: {...state, other: {}},
      'sheet table': {...state, sheetsById: {...sheetsById, extra: {}}},
      scene: {
        ...state,
        sheetsById: {
          Scene: {...Scene, sequence: {...Scene.sequence, length: 9}},
        },
      },
      overrides: {
        ...state,
        sheetsById: {
          Scene: {
            ...Scene,
            staticOverrides: {...Scene.staticOverrides, other: {}},
          },
        },
      },
    }[level]
    const next = {...first, revision: 2, state: alternate}
    cache.append(first, next, [])
    expect(cache.read(original, next)).toBeUndefined()
    expect(cache.read(first, next)).toBeUndefined()
  },
)

test('exceeding the key index budget evicts older revisions independently of the history limit', () => {
  const cache = createSnapshotDeltaCache()
  const initial = snapshot(0)
  let previous = initial
  for (let revision = 1; revision <= 64; revision++) {
    const key = 'resource-' + '界'.repeat(28000) + revision
    const next = {
      ...editedSnapshot(previous, revision),
      versions: {[key]: {revision, generation: 1}},
    }
    cache.append(previous, next, [key])
    if (revision === 1) expect(cache.read(previous, next)).toBeDefined()
    previous = next
  }
  expect(cache.read(initial, {...initial, revision: 1})).toBeUndefined()
  expect(cache.read({...previous, revision: 63}, previous)).toBeDefined()
})
