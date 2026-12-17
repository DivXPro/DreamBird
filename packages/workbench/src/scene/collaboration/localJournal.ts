import type {HistoryEntry, Receipt} from './transactions'

type Journal = {
  version: 1
  sessionId: string
  revision: number
  snapshot: unknown
  receipts: Record<string, Receipt>
}

function parse(raw: string): Journal {
  const value: unknown = JSON.parse(raw)
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('Invalid journal')
  const journal = value as Journal
  if (
    journal.version !== 1 ||
    typeof journal.sessionId !== 'string' ||
    !journal.sessionId ||
    !Number.isSafeInteger(journal.revision) ||
    journal.revision < 1 ||
    !Object.prototype.hasOwnProperty.call(journal, 'snapshot') ||
    !journal.receipts ||
    typeof journal.receipts !== 'object' ||
    Array.isArray(journal.receipts)
  )
    throw new Error('Invalid journal')
  const seen = new Set<number>()
  for (const [id, receipt] of Object.entries(journal.receipts)) {
    const pair: unknown = JSON.parse(id)
    if (
      !Array.isArray(pair) ||
      pair.length !== 2 ||
      typeof pair[0] !== 'string' ||
      !pair[0].trim() ||
      JSON.stringify(pair) !== id ||
      !receipt ||
      pair[1] !== receipt.commitId ||
      seen.has(receipt.revision) ||
      (receipt.revision === journal.revision &&
        pair[0] !== journal.sessionId) ||
      receipt.status !== 'COMMITTED' ||
      typeof receipt.commitId !== 'string' ||
      !Number.isSafeInteger(receipt.revision) ||
      receipt.revision < 1 ||
      receipt.revision > journal.revision
    )
      throw new Error('Invalid journal')
    seen.add(receipt.revision)
  }
  if (seen.size !== journal.revision) throw new Error('Incomplete journal')
  return journal
}

/** A single-session journal. The caller must ensure only one host writes the key. */
export function createLocalJournal(
  storage: Pick<Storage, 'getItem' | 'setItem'>,
  key: string,
  fallback: unknown,
) {
  let baseline = storage.getItem(key)
  const initial = baseline === null ? fallback : parse(baseline).snapshot
  let session: string | undefined
  let pending: string | undefined
  return {
    initial,
    persist(entry: HistoryEntry<unknown, unknown>): 'COMMITTED' | 'REJECTED' {
      const raw = storage.getItem(key)
      const current = raw === null ? undefined : parse(raw)
      if (session === undefined) {
        if (raw !== baseline || entry.baseRevision !== 0) return 'REJECTED'
      } else if (raw !== baseline || !current || current.sessionId !== session)
        return 'REJECTED'

      const receipts = session === undefined ? {} : current!.receipts
      const receiptKey = JSON.stringify([entry.sessionId, entry.commitId])
      const existing = Object.prototype.hasOwnProperty.call(
        receipts,
        receiptKey,
      )
        ? receipts[receiptKey]
        : undefined
      // Only the workspace can compare the original semantic request.
      // Never acknowledge a second raw write under an existing ID.
      if (existing) return 'REJECTED'
      const revision = session === undefined ? 0 : current!.revision
      if (
        entry.baseRevision !== revision ||
        entry.receipt.status !== 'COMMITTED' ||
        entry.receipt.commitId !== entry.commitId ||
        entry.receipt.revision !== revision + 1
      )
        return 'REJECTED'
      const next: Journal = {
        version: 1,
        sessionId: entry.sessionId,
        revision: revision + 1,
        snapshot: entry.after,
        receipts: {...receipts, [receiptKey]: entry.receipt},
      }
      const serialized = JSON.stringify(next)
      pending = serialized
      storage.setItem(key, serialized)
      baseline = serialized
      pending = undefined
      session = entry.sessionId
      return 'COMMITTED'
    },
    lookup(sessionId: string, commitId: string): Receipt | undefined {
      const raw = storage.getItem(key)
      // A fresh host starts at revision zero. Previous-run receipts must
      // never acknowledge its first write, even if session IDs repeat.
      if (pending !== undefined && raw !== pending) {
        if (raw !== baseline) throw new Error('Journal changed during recovery')
        pending = undefined
        return undefined
      }
      if (raw === null || (session === undefined && pending === undefined))
        return undefined
      if (raw !== baseline && raw !== pending)
        throw new Error('Journal replaced by another host')
      const journal = parse(raw)
      const receiptKey = JSON.stringify([sessionId, commitId])
      const receipt = Object.prototype.hasOwnProperty.call(
        journal.receipts,
        receiptKey,
      )
        ? journal.receipts[receiptKey]
        : undefined
      if (receipt && pending === raw) {
        baseline = raw
        session = journal.sessionId
        pending = undefined
      }
      return receipt
    },
  }
}
