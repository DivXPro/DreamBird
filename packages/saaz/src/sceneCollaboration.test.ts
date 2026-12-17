// P0 characterization of the raw Saaz transport. Unsafe outcomes below
// document why a scene coordinator must guard writes before they reach Saaz.
import {SaazFront} from './front/SaazFront'
import {FrontMemoryAdapter} from './front/FrontMemoryAdapter'
import SaazBack from './back/SaazBack'
import {BackMemoryAdapter} from './back/BackMemoryAdapter'
import type {Schema} from './types'

type Scene = {sofa?: number; lamp?: number}
type Op = {$schemaVersion: number}
const schema: Schema<Op, {}, {}, Scene> = {
  version: 1,
  editors: {},
  generators: {},
  opShape: {$schemaVersion: 1},
  cellShape: {},
}

async function eventually(check: () => boolean) {
  const deadline = Date.now() + 2000
  while (!check()) {
    if (Date.now() >= deadline) throw new Error('No convergence: ' + check)
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

function room() {
  const dbName = 'p0'
  const backend = new SaazBack({
    schema,
    dbName,
    storageAdapter: new BackMemoryAdapter(),
  })
  const peer = (peerId: string) =>
    new SaazFront({
      peerId,
      backend,
      schema,
      dbName,
      storageAdapter: new FrontMemoryAdapter(),
    })
  const a = peer('a')
  const b = peer('b')
  const ready = async () => {
    await Promise.all([a.ready, b.ready])
    a.tx(undefined, (s) => {
      s.sofa = 0
      s.lamp = 0
    })
    await a.waitForBackendSync()
    await eventually(() => b.committedState.cell.sofa === 0)
  }
  return {a, b, backend, ready, peer}
}

describe('P0 | two scene peers', () => {
  let r: ReturnType<typeof room>
  beforeEach(async () => {
    r = room()
    await r.ready()
  })
  afterEach(() => {
    r.a.teardown()
    r.b.teardown()
    jest.restoreAllMocks()
  })

  test('concurrent disjoint edits converge and a new client catches up from a snapshot', async () => {
    const {a, b, backend, peer} = r
    a.tx(undefined, (s) => {
      s.sofa = 1
    })
    b.tx(undefined, (s) => {
      s.lamp = 2
    })
    await Promise.all([a.waitForBackendSync(), b.waitForBackendSync()])
    await eventually(
      () =>
        a.committedState.cell.lamp === 2 && b.committedState.cell.sofa === 1,
    )
    const pull = await backend.getUpdatesSinceClock({
      peerId: 'new',
      clock: null,
    })
    expect(pull).toMatchObject({hasUpdates: true, snapshot: {type: 'Snapshot'}})
    const late = peer('new')
    try {
      await late.ready
      await eventually(() => late.committedState.cell.sofa === 1)
      expect(late.committedState.cell).toEqual({sofa: 1, lamp: 2})
    } finally {
      late.teardown()
    }
  })

  test('after leaving, a fresh session can recover edits missed while disconnected', async () => {
    const {a, b, peer} = r
    b.teardown()
    a.tx(undefined, (s) => {
      s.lamp = 4
    })
    await a.waitForBackendSync()
    r.b = peer('b-rejoined')
    await r.b.ready
    await eventually(() => r.b.committedState.cell.lamp === 4)
    expect(r.b.committedState.cell).toEqual(a.committedState.cell)
  })

  test('remote drag appears in display state only and discard removes it', async () => {
    const {a, b} = r
    const drag = a.tempTx(undefined, (s) => {
      s.sofa = 5
    })
    await eventually(() => b.state.cell.sofa === 5)
    expect(b.committedState.cell.sofa).toBe(0)
    drag.discard()
    await eventually(() => b.state.cell.sofa === 0)
  })

  test('a delayed same-object write with an old clock is still accepted', async () => {
    const {a, b, backend} = r
    const apply = backend.applyUpdates.bind(backend)
    let resume!: () => void
    const gate = new Promise<void>((resolve) => {
      resume = resolve
    })
    const spy = jest
      .spyOn(backend, 'applyUpdates')
      .mockImplementation(async (opts) => {
        if (opts.peerId === 'a') await gate
        return apply(opts)
      })
    a.tx(undefined, (s) => {
      s.sofa = 1
    })
    try {
      await eventually(() => spy.mock.calls.some(([o]) => o.peerId === 'a'))
      b.tx(undefined, (s) => {
        s.sofa = 2
      })
      await b.waitForBackendSync()
      expect(b.committedState.cell.sofa).toBe(2)
      const latest = await backend.getUpdatesSinceClock({
        peerId: 'b',
        clock: null,
      })
      expect(spy.mock.calls[0][0].backendClock).not.toBe(latest.clock)
    } finally {
      resume()
    }
    await a.waitForBackendSync()
    await eventually(() => b.committedState.cell.sofa === 1)
    expect(a.committedState.cell.sofa).toBe(1)
  })

  test('raw local undo can overwrite a newer remote edit', async () => {
    const {a, b} = r
    a.tx(undefined, (s) => {
      s.sofa = 1
    })
    await a.waitForBackendSync()
    await eventually(() => b.committedState.cell.sofa === 1)
    b.tx(undefined, (s) => {
      s.sofa = 2
    })
    await b.waitForBackendSync()
    await eventually(() => a.committedState.cell.sofa === 2)
    a.undo()
    await a.waitForBackendSync()
    await eventually(() => b.committedState.cell.sofa === 0)
    expect(a.committedState.cell.sofa).toBe(0)
  })
})
