import {createLocalJournal} from './localJournal'
import type {HistoryEntry} from './transactions'

const entry = (revision: number): HistoryEntry<unknown, unknown> => ({
  sessionId: 's',
  commitId: `c${revision}`,
  baseRevision: revision - 1,
  operation: {},
  actor: {actorId: 'a'},
  before: {},
  after: {revision},
  reads: [],
  writes: [],
  receipt: {status: 'COMMITTED', commitId: `c${revision}`, revision},
})

describe('local journal', () => {
  it('saves snapshots and receipts and reopens at a new session baseline', () => {
    let raw: string | null = null
    const storage = {
      getItem: () => raw,
      setItem: (_: string, value: string) => {
        raw = value
      },
    }
    const journal = createLocalJournal(storage, 'key', {})
    expect(journal.persist(entry(1))).toBe('COMMITTED')
    expect(journal.lookup('s', 'c1')).toEqual(entry(1).receipt)
    const reopened = createLocalJournal(storage, 'key', {})
    expect(reopened.initial).toEqual({revision: 1})
    expect(reopened.persist({...entry(1), sessionId: 'new'})).toBe('COMMITTED')
  })
  it('recovers a receipt after an uncertain write and rejects changed storage', () => {
    let raw: string | null = null
    const storage = {
      getItem: () => raw,
      setItem: (_: string, value: string) => {
        raw = value
        throw Error('uncertain')
      },
    }
    const journal = createLocalJournal(storage, 'key', {})
    expect(() => journal.persist(entry(1))).toThrow()
    expect(journal.lookup('s', 'c1')).toEqual(entry(1).receipt)
    expect(() => journal.persist(entry(2))).toThrow('uncertain')
  })
  it('fails on malformed storage and read errors', () => {
    expect(() =>
      createLocalJournal({getItem: () => '{}', setItem: () => {}}, 'key', {}),
    ).toThrow()
    expect(() =>
      createLocalJournal(
        {
          getItem: () => {
            throw Error('read')
          },
          setItem: () => {},
        },
        'key',
        {},
      ),
    ).toThrow('read')
  })
})

test('separate actors may reuse IDs, while a second host cannot overwrite the journal', () => {
  let raw: string | null = null
  const storage = {
    getItem: () => raw,
    setItem: (_key: string, value: string) => {
      raw = value
    },
  }
  const host = createLocalJournal(storage, 'key', {})
  const stale = createLocalJournal(storage, 'key', {})
  expect(host.persist(entry(1))).toBe('COMMITTED')
  expect(stale.persist(entry(1))).toBe('REJECTED')
  const next = entry(2)
  next.sessionId = 'assistant'
  next.commitId = next.receipt.commitId = 'c1'
  expect(host.persist(next)).toBe('COMMITTED')
  expect(host.lookup('s', 'c1')).toEqual(entry(1).receipt)
  expect(host.lookup('assistant', 'c1')).toEqual(next.receipt)
  const broken = JSON.parse(storage.getItem()!)
  broken.receipts = {}
  raw = JSON.stringify(broken)
  expect(() => createLocalJournal(storage, 'key', {})).toThrow()
})

test('a failed first write cannot reuse a previous run’s receipt', () => {
  let raw: string | null = null
  const storage = {
    getItem: () => raw,
    setItem: (_key: string, value: string) => {
      raw = value
    },
  }
  const old = createLocalJournal(storage, 'key', {})
  old.persist(entry(1))
  const next = createLocalJournal(
    {
      ...storage,
      setItem() {
        throw new Error('full')
      },
    },
    'key',
    {},
  )
  expect(next.lookup('s', 'c1')).toBeUndefined()
  expect(() => next.persist({...entry(1), after: {changed: true}})).toThrow(
    'full',
  )
  expect(next.lookup('s', 'c1')).toBeUndefined()
})
