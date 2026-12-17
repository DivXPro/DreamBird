import {readFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {
  boxDocument,
  encode,
  initialSize,
  type Effect,
} from '../modeling/document'
import {
  createGeometryStore,
  readSceneGeometry,
  type GeometryScene,
  type GeometryInput,
  type DerivedGeometry,
} from './geometry'

function buffer() {
  return {controlFaces: [[9], [], [9, 10]], dispose: jest.fn()}
}

const shared: GeometryScene = {
  placements: [
    {placementId: 'a', resourceId: 'body', sourceId: 'source'},
    {placementId: 'b', resourceId: 'body', sourceId: 'source'},
    {placementId: 'c', resourceId: 'copy', sourceId: 'source'},
  ],
  resources: ['body', 'copy'].map((resourceId) => ({
    resourceId,
    document: boxDocument,
    params: initialSize,
  })),
}

test('old embedded controls round trip unchanged and stale or ambiguous picks require reselection', async () => {
  const original = JSON.parse(
    readFileSync(
      resolve(
        __dirname,
        '../../../../../docs/verification/samples/m31/prism.json',
      ),
      'utf8',
    ),
  )
  const before = JSON.stringify(original)
  const scene = readSceneGeometry(original)
  const id = scene.placements[0].placementId
  const store = createGeometryStore(scene)
  const observer = store.openSession('observer', 2)
  const build = jest.fn(async ({document}: GeometryInput) => {
    const {faces} = JSON.parse(document).base.editable
    return {
      dispose: jest.fn(),
      controlFaces: [[faces[0].id], [], [faces[0].id, faces[1].id]],
    }
  })
  expect(observer.resolve(id)).toMatchObject({
    generation: 1,
    sourceId: id,
    resourceId: 'embedded:' + id,
  })
  const handle = (await observer.evaluate(id, 'kernel', build))!
  expect(observer.pick(id, handle, 0)).toBe(9)
  expect(observer.pick(id, handle, 1)).toBeUndefined()
  expect(observer.pick(id, handle, 2)).toBeUndefined()
  store.clearCache()
  const rebuilt = (await observer.evaluate(id, 'kernel', build))!
  expect(rebuilt.controlFaces).toEqual(handle.controlFaces)
  expect(rebuilt).not.toBe(handle)
  expect(handle.dispose).toHaveBeenCalledTimes(1)
  expect(observer.pick(id, handle, 0)).toBeUndefined()
  const doc = JSON.parse(scene.resources[0].document)
  doc.base.editable.generation++
  store.update({
    ...scene,
    resources: [{...scene.resources[0], document: JSON.stringify(doc)}],
  })
  expect(observer.resolve(id).generation).toBe(2)
  expect(observer.pick(id, rebuilt, 0)).toBeUndefined()
  expect(rebuilt.dispose).toHaveBeenCalledTimes(1)
  expect(JSON.stringify(original)).toBe(before)
  store.dispose()
})

test('shared fixtures survive rename, move and removal; an embedded independent copy retains provenance', () => {
  function read(key: string, x: number, remove = false, width = 1) {
    const a = {
      key,
      position: {x},
      procedural: {uid: 'a', schema: 1, resourceId: 'body'},
    }
    const b = {
      key: 'other',
      procedural: {uid: 'b', schema: 1, resourceId: 'body', sourceId: 'a'},
    }
    const c = {key: 'copy', procedural: {uid: 'c', schema: 1, sourceId: 'a'}}
    const body = {modelingDocument: boxDocument}
    return readSceneGeometry({
      sheetsById: {
        Scene: {
          staticOverrides: {
            byObject: {
              Placements: {list: JSON.stringify(remove ? [b, c] : [a, b, c])},
              [key]: body,
              other: body,
              copy: {...body, modelingParams: {width}},
            },
          },
        },
      },
    })
  }
  const store = createGeometryStore(read('old', 0))
  const session = store.openSession('s', 1)
  const original = session.resolve('a')
  expect(session.resolve('b').version).toEqual(original.version)
  const copy = session.resolve('c')
  expect(copy).toMatchObject({resourceId: 'embedded:c', sourceId: 'a'})
  store.update(read('renamed', 3))
  expect(session.resolve('a').version).toBe(original.version)
  store.update(read('renamed', 3, true, 2))
  expect(session.resolve('b').version).toBe(original.version)
  expect(session.resolve('c').version).not.toBe(copy.version)
  expect(session.resolve('b').params.width).toBe(1)
  expect(() => session.resolve('a')).toThrow('a')
  store.dispose()
})

test('an unresolved resource is located by stable IDs and remains recoverable', () => {
  const broken = {...shared, resources: shared.resources.slice(1)}
  const store = createGeometryStore(broken)
  const session = store.openSession('s', 1)
  expect(() => session.resolve('b')).toThrow('b / body')
  expect(session.resolve('c').resourceId).toBe('copy')
  store.update(shared)
  expect(session.resolve('b').resourceId).toBe('body')
  store.dispose()
  for (const value of [
    null,
    {},
    {
      sheetsById: {
        Scene: {staticOverrides: {byObject: {Placements: {list: '['}}}},
      },
    },
  ])
    expect(readSceneGeometry(value)).toEqual({placements: [], resources: []})
})

function linked(
  width = 0.1,
  reverse = false,
  x = 0,
  sourceWidth = 1,
): GeometryScene {
  const effects: Effect[] = [
    {
      id: 'op1',
      kind: 'constraint',
      enabled: true,
      mode: 'above',
      source: JSON.stringify(['original key', 'c']),
      axis: 'Y',
      gap: 0,
      bounds: [0, 0, 0, 1, 1, 1],
    },
    {
      id: 'op2',
      kind: 'mirror',
      enabled: true,
      axis: 'X',
      offset: 1,
      keep: true,
    },
  ]
  const document = encode({
    kind: 'box',
    bevel: width,
    effects: reverse ? effects.reverse() : effects,
  })
  return {
    placements: [
      shared.placements[0],
      {...shared.placements[2], transform: String(x)},
    ],
    resources: [
      {...shared.resources[0], document},
      {...shared.resources[1], params: {...initialSize, width: sourceWidth}},
    ],
  }
}

test('modifier versions identify the affected suffix and record linked reads by UID', () => {
  const store = createGeometryStore(linked())
  const session = store.openSession('a', 1)
  const before = session.resolve('a')
  expect(before.reads).toEqual([
    {resourceId: 'body', version: before.version},
    {resourceId: 'copy', version: session.resolve('c').version},
  ])
  store.update(linked())
  expect(session.resolve('a').version).toBe(before.version)
  store.update(linked(0.2))
  const after = session.resolve('a')
  expect(
    after.modifiers.map(
      (m, i) => m.parameters !== before.modifiers[i].parameters,
    ),
  ).toEqual([true, false, false])
  expect(
    after.modifiers.every((m, i) => m.output !== before.modifiers[i].output),
  ).toBe(true)
  store.update(linked(0.2, false, 2))
  const moved = session.resolve('a')
  expect(moved.modifiers[0]).toEqual(after.modifiers[0])
  expect(moved.modifiers[1].output).not.toEqual(after.modifiers[1].output)
  expect(moved.modifiers[2].output).not.toEqual(after.modifiers[2].output)
  store.update({...linked(), placements: shared.placements.slice(0, 1)})
  expect(() => session.resolve('a')).toThrow('a / body / c')
  store.dispose()
})

test('late results cannot revive after reorder, source edit, undo, cache flush or closing', async () => {
  const store = createGeometryStore(linked())
  const session = store.openSession('s', 1)
  const finish: Array<(handle: DerivedGeometry) => void> = []
  const delayed = () =>
    session.evaluate(
      'a',
      'kernel',
      () => new Promise((resolve) => finish.push(resolve)),
    )
  const old = [delayed()]
  for (const scene of [linked(0.1, true), linked(0.1, true, 0, 3), linked()]) {
    store.update(scene)
    old.push(delayed())
  }
  store.clearCache()
  const current = buffer()
  expect(await session.evaluate('a', 'kernel', async () => current)).toBe(
    current,
  )
  for (const [i, promise] of old.entries()) {
    const stale = buffer()
    finish[i](stale)
    expect(await promise).toBeUndefined()
    expect(stale.dispose).toHaveBeenCalledTimes(1)
  }
  expect(session.pick('a', current, 0)).toBe(9)
  const final = buffer()
  const job = session.evaluate('a', 'kernel2', async () => {
    session.dispose()
    return final
  })
  expect(await job).toBeUndefined()
  expect(final.dispose).toHaveBeenCalledTimes(1)
  expect(current.dispose).toHaveBeenCalledTimes(1)
  store.dispose()
})

test('sessions coalesce builds and independently release per precision and kernel', async () => {
  const store = createGeometryStore(shared)
  const a = store.openSession('a', 1)
  const b = store.openSession('b', 1)
  const build = jest.fn(async () => buffer())
  const [first, second] = await Promise.all([
    a.evaluate('a', 'kernel', build),
    b.evaluate('b', 'kernel', build),
  ])
  expect(first).toBe(second)
  expect(build).toHaveBeenCalledTimes(1)
  a.setPrecision(2)
  const fine = await a.evaluate('a', 'kernel', build)
  expect(fine).not.toBe(first)
  a.dispose()
  expect(fine!.dispose).toHaveBeenCalledTimes(1)
  expect(first!.dispose).not.toHaveBeenCalled()
  const newer = await b.evaluate('b', 'other kernel', build)
  expect(first!.dispose).toHaveBeenCalledTimes(1)
  expect(newer).not.toBe(first)
  store.dispose()
  expect(newer!.dispose).toHaveBeenCalledTimes(1)
})

test('failed jobs can be retried and a failing release cannot block other consumers', async () => {
  const store = createGeometryStore(shared)
  const a = store.openSession('a', 1)
  const b = store.openSession('b', 2)
  await expect(
    a.evaluate('a', 'k', async () => {
      throw Error('worker')
    }),
  ).rejects.toThrow('worker')
  const broken = buffer(),
    other = buffer()
  broken.dispose.mockImplementation(() => {
    throw Error('renderer')
  })
  await a.evaluate('a', 'k', async () => broken)
  await b.evaluate('b', 'k', async () => other)
  const log = jest.spyOn(console, 'error').mockImplementation(() => {})
  try {
    store.dispose()
    expect(other.dispose).toHaveBeenCalledTimes(1)
    expect(log).toHaveBeenCalledTimes(1)
  } finally {
    log.mockRestore()
  }
})
