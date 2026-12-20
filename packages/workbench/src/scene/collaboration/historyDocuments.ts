import type {AuthorityRecord} from './authority'
import {geometryId, maxSceneBytes, packHistorySource} from './geometryAssets'

type History = AuthorityRecord['histories'][string]
type Snapshot = NonNullable<History['undo'][number]['snapshot']>
type Documents = NonNullable<AuthorityRecord['historyDocuments']>
function invalid(): never {
  throw new Error('Invalid history document reference.')
}
function digest(text: string) {
  return geometryId(new TextEncoder().encode(text))
}
function mapRows(
  snapshot: Snapshot,
  convert: (doc: unknown) => unknown,
): Snapshot {
  let changed = false
  function row(value: Record<string, unknown> | null) {
    if (!value || !Object.hasOwn(value, 'modelingDocument')) return value
    const doc = convert(value.modelingDocument)
    if (doc === value.modelingDocument) return value
    changed = true
    return {...value, modelingDocument: doc}
  }
  const rows = Object.fromEntries(
    Object.entries(snapshot.rows).map(([key, {before, after}]) => [
      key,
      {before: row(before), after: row(after)},
    ]),
  )
  return changed ? {...snapshot, rows} : snapshot
}
function mapHistory<T extends AuthorityRecord>(
  record: T,
  convert: (snapshot: Snapshot) => Snapshot,
): T {
  const histories = Object.fromEntries(
    Object.entries(record.histories).map(([author, history]) => {
      function stack(steps: History['undo']) {
        return steps.map((step) => {
          if (!step.snapshot) return step
          const snapshot = convert(step.snapshot)
          return snapshot === step.snapshot ? step : {...step, snapshot}
        })
      }
      return [
        author,
        {...history, undo: stack(history.undo), redo: stack(history.redo)},
      ]
    }),
  )
  return {...record, histories}
}
function keyOf(value: unknown) {
  if (!value || typeof value !== 'object' || !('historyDocumentId' in value))
    return
  const id = value.historyDocumentId
  if (
    typeof id !== 'string' ||
    !/^[a-f0-9]{64}$/.test(id) ||
    Object.keys(value).length !== 1
  )
    invalid()
  return id
}
export function resolveHistorySnapshot(
  snapshot: Snapshot,
  documents: Documents = {},
) {
  return mapRows(snapshot, (doc) => {
    const key = keyOf(doc)
    return key === undefined
      ? doc
      : documents[key]?.modelingDocument ?? invalid()
  })
}
// The archive codec already deduplicates geometry blocks and isolates damaged steps.
export function expandHistory<T extends AuthorityRecord>(record: T): T {
  const {historyDocuments, ...rest} = record
  for (const [id, entry] of Object.entries(historyDocuments ?? {})) {
    if (
      typeof entry?.modelingDocument !== 'string' ||
      digest(entry.modelingDocument) !== id
    )
      invalid()
  }
  return mapHistory(rest as T, (s) =>
    resolveHistorySnapshot(s, historyDocuments),
  )
}
export function compactHistory<T extends AuthorityRecord>(record: T): T {
  const documents: Documents = {}
  const ids = new Map<string, string>()
  const {historyDocuments, ...rest} = record
  const result = mapHistory(rest as T, (s) =>
    mapRows(s, (doc) => {
      const key = keyOf(doc)
      if (key) {
        documents[key] = historyDocuments?.[key] ?? invalid()
        return doc
      }
      if (typeof doc !== 'string' || !doc.includes('raw:')) return doc
      if (doc.length > maxSceneBytes) invalid()
      const id = ids.get(doc) ?? digest(doc)
      ids.set(doc, id)
      documents[id] = {modelingDocument: doc}
      return {historyDocumentId: id}
    }),
  )
  return Object.keys(documents).length
    ? {...result, historyDocuments: documents}
    : result
}

export function packHistoryDocuments<T extends AuthorityRecord>(
  record: T,
  store: (id: string, bytes: Uint8Array) => void,
) {
  const expanded = expandHistory(record)
  const packed = new Map<string, ReturnType<typeof packHistorySource>>()
  return mapHistory(expanded, (s) =>
    mapRows(s, (doc) => {
      if (typeof doc !== 'string' || !doc.includes('raw:')) return doc
      const reference = packed.get(doc) ?? packHistorySource(doc, store)
      packed.set(doc, reference)
      return reference
    }),
  )
}
