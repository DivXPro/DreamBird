import type {AuthorityRecord} from './authority'
import {byteString} from '../modeling/importBytes'
import {
  geometryId,
  geometryIds,
  unpackGeometry,
  maxSceneBytes,
  packHistorySource,
} from './geometryAssets'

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

function readDocument(
  record: AuthorityRecord,
  id: string,
  store?: (key: string, bytes: Uint8Array) => void,
) {
  const reference = record.historyDocuments?.[id] ?? invalid()
  const verified = new Map<string, Uint8Array>()
  const {document} = unpackGeometry({document: reference as unknown}, (key) => {
    const text = record.historyBlocks?.[key]
    if (
      typeof text !== 'string' ||
      text.length > 5 + 3 * 65536 ||
      /[^\u0100-\u01ff]/.test(text)
    )
      invalid()
    const bytes = new Uint8Array(text.length)
    for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i) - 256
    if (store) verified.set(key, bytes)
    return bytes
  })
  if (
    typeof document !== 'string' ||
    document.length > maxSceneBytes ||
    digest(document) !== id
  )
    invalid()
  if (store) for (const [key, bytes] of verified) store(key, bytes)
  return document
}
export function resolveHistorySnapshot(
  snapshot: Snapshot,
  record: AuthorityRecord,
  cache = new Map<string, string>(),
) {
  return mapRows(snapshot, (doc) => {
    const key = keyOf(doc)
    if (!key) return doc
    const text = cache.get(key) ?? readDocument(record, key)
    cache.set(key, text)
    return text
  })
}
export function expandHistory<T extends AuthorityRecord>(record: T): T {
  const {historyDocuments, historyBlocks, ...rest} = record
  const cache = new Map<string, string>()
  const expanded = mapHistory(rest as T, (s) =>
    resolveHistorySnapshot(s, record, cache),
  )
  if (cache.size !== Object.keys(historyDocuments ?? {}).length) invalid()
  return expanded
}
export function compactHistory<T extends AuthorityRecord>(record: T): T {
  const documents: Documents = {}
  const blocks: Record<string, string> = {}
  const ids = new Map<string, string>()
  const {historyDocuments, historyBlocks, ...rest} = record
  const result = mapHistory(rest as T, (s) =>
    mapRows(s, (doc) => {
      const key = keyOf(doc)
      if (key) {
        if (!documents[key]) {
          const reference = historyDocuments?.[key] ?? invalid()
          documents[key] = reference
          for (const id of geometryIds({document: reference}))
            blocks[id] = historyBlocks?.[id] ?? invalid()
        }
        return doc
      }
      if (typeof doc !== 'string' || !doc.includes('raw:')) return doc
      if (doc.length > maxSceneBytes) invalid()
      const id = ids.get(doc) ?? digest(doc)
      ids.set(doc, id)
      documents[id] ??= packHistorySource(doc, (hash, bytes) => {
        blocks[hash] ??= byteString(bytes, 256)
      })
      return {historyDocumentId: id}
    }),
  )
  return Object.keys(documents).length
    ? {...result, historyDocuments: documents, historyBlocks: blocks}
    : result
}
export function packHistoryDocuments<T extends AuthorityRecord>(
  record: T,
  store: (id: string, bytes: Uint8Array) => void,
) {
  const {historyDocuments, historyBlocks, ...rest} = record
  const emitted = new Set<string>()
  const packed = new Map<string, ReturnType<typeof packHistorySource>>()
  return mapHistory(rest as T, (s) =>
    mapRows(s, (doc) => {
      const key = keyOf(doc)
      if (key) {
        if (!emitted.has(key)) {
          readDocument(record, key, store)
          emitted.add(key)
        }
        return historyDocuments?.[key] ?? invalid()
      }
      if (typeof doc !== 'string' || !doc.includes('raw:')) return doc
      const reference = packed.get(doc) ?? packHistorySource(doc, store)
      packed.set(doc, reference)
      return reference
    }),
  )
}
