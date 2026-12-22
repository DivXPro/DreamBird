import {
  compactHistory,
  expandHistory,
  resolveHistorySnapshot,
} from './historyDocuments'
import {canonical} from './transactions'
import {scanAssetHealth} from './assetHealth'
import {runtimeForward} from './runtimeExtensions'
import {checkImport, resolveImport} from './importTransport'
import {readScene} from './domainScene'
import {
  type packHistorySource,
  createGeometryRetention,
  geometryId,
  copyGeometrySnapshot,
} from './geometryAssets'
import {encodeGeometryReply, fitsSnapshot} from './geometryTransport'
import {createSnapshotDeltaCache, validCursor} from './snapshotDelta'
import {ModelEditError} from './modelReplacement'
import {StaleTopologyError} from './domainModeling'
import {matchesTransformEdit} from './domainPipe'
import {
  maxTransactionEdits,
  maxTransactionSourceUnits,
  maxTransactionUploadBytes,
} from './transactionLimits'
import {
  applySharedEdits,
  reversibleSharedChange,
  supportsObjectSnapshot,
  sharedOperation,
  hasProjectAnimations,
  sharedRuntimeCapabilities,
  type SharedDomainContext,
} from './domain'
import type {
  ResourceScope,
  SharedActor,
  SharedChange,
  SharedCursor,
  SharedCode,
  SharedEdit,
  SharedIntent,
  SpatialIntent,
  SharedLease,
  SharedPresence,
  SharedReceipt,
  SharedRequest,
  SharedResult,
  SharedSnapshot,
} from './shared'

type Step = {
  revision: number
  edits: SharedEdit[]
  inverse: SharedEdit[]
  digest?: string
  // Trusted storage can replace an unreadable step with a non-executable
  // boundary. The original packed step stays private to that storage adapter.
  quarantined?: true
  retainedBlocks?: string[]
  snapshot?: ObjectSnapshot
}

type ObjectRow = Record<string, unknown>
type PlacementRow = {id: string; index: number; entry: ObjectRow}
type ObjectSnapshot = {
  rows: Record<string, {before: ObjectRow | null; after: ObjectRow | null}>
  placements: {before: PlacementRow[]; after: PlacementRow[]}
  tracks?: Record<string, {before: ObjectRow | null; after: ObjectRow | null}>
  created: string[]
  removed: string[]
}

// Verify the two directions together. The checksum detects torn history
// payloads, not authorship. Authorization and current scope are rechecked
// independently for every undo and redo.
function historyDigest({revision, edits, inverse, snapshot}: Step) {
  const rows = (items: SharedEdit[]) =>
    items.map(({uid, source}) => [uid, source])
  return geometryId(
    new TextEncoder().encode(
      JSON.stringify(
        snapshot
          ? [revision, rows(edits), rows(inverse), snapshot]
          : [revision, rows(edits), rows(inverse)],
      ),
    ),
  )
}
type History = {revision: number; undo: Step[]; redo: Step[]}
type Session = Pick<SharedActor, 'id' | 'type' | 'scene' | 'session'> & {
  from?: string
  delegation?: SharedActor['delegation']
}
type Reservation = {
  owner: Session
  lease: SharedLease
  intent: SharedIntent
  spatialBase?: number
  spatialRevision?: string
  operations: string[]
  linked?: number
}
type Commit = Extract<SharedRequest, {kind: 'commit'}>

export type AuthorityRecord = SharedSnapshot & {
  audit: SharedReceipt[]
  barrier: number
  historyBarrier?: number
  reservedFence: number
  requests: Record<string, {revision: number; signature: string}>
  historyDocuments?: Record<string, ReturnType<typeof packHistorySource>>
  historyBlocks?: Record<string, string>
  histories: Record<string, History>
}

type Options = {
  spatialRevision?: () => string
  scene: string
  state: unknown
  now: () => number
  ttl: number
  domainContext?: SharedDomainContext
  restore?: AuthorityRecord
  persist?: (record: AuthorityRecord) => void
  notify?: (receipt: SharedReceipt) => void
}

function copy<T>(value: T): T {
  return JSON.parse(JSON.stringify(value))
}

// Only state contains modeling documents. Keep the growing receipt and
// command history on the native JSON fast path, without a per-field replacer.
function copyRecord(
  record: AuthorityRecord,
  retention?: ReturnType<typeof createGeometryRetention>,
): AuthorityRecord {
  const result = copy({...record, state: null as unknown})
  result.state = copyGeometrySnapshot(record.state, retention)
  return result
}

class Refusal extends Error {
  constructor(
    readonly code: SharedCode,
    message: string,
    readonly details?: Record<string, unknown>,
    readonly nextAction?: string,
  ) {
    super(message)
  }
}

function check(
  condition: unknown,
  code: SharedCode,
  message: string,
  details?: Record<string, unknown>,
  nextAction?: string,
): asserts condition {
  if (!condition) throw new Refusal(code, message, details, nextAction)
}

function valid(value: unknown): value is string {
  return (
    typeof value === 'string' && value.trim().length > 0 && value.length <= 256
  )
}

function author({type, id, delegation, from}: Session) {
  return JSON.stringify(
    type === 'agent' ? [type, id, delegation?.from ?? from] : [type, id],
  )
}

function session(actor: Session) {
  return JSON.stringify([author(actor), actor.session])
}

function historyAuthor(actor: Session) {
  return actor.type === 'agent' && actor.delegation?.issuerHistory
    ? JSON.stringify(['human', actor.delegation.from])
    : author(actor)
}

function receiptAuthor({actor, from, issuerHistory}: SharedReceipt) {
  return issuerHistory
    ? JSON.stringify(['human', from])
    : author({...actor, from})
}

function identity({type, id, scene, session}: SharedActor): Session {
  return {type, id, scene, session}
}

function edits(input: SharedEdit[]): SharedEdit[] {
  check(
    Array.isArray(input) && input.length && input.length <= maxTransactionEdits,
    'INVALID',
    `Supply 1 to ${maxTransactionEdits} edits.`,
  )
  let sourceUnits = 0
  let uploadBytes = 0
  const result = input.map((edit) => {
    check(
      valid(edit?.uid) && typeof edit.source === 'string',
      'INVALID',
      'Supply a target UID and Pipe source.',
    )
    const {uid, source, upload, blobId} = edit
    check(
      blobId === undefined ||
        (typeof blobId === 'string' && /^[a-f0-9]{64}$/.test(blobId)),
      'INVALID',
      'Invalid external asset reference.',
    )
    sourceUnits += source.length
    check(
      sourceUnits <= maxTransactionSourceUnits,
      'INVALID',
      'Transaction exceeds the source budget.',
    )
    if (upload === undefined) return {...(blobId ? {blobId} : {}), uid, source}
    check(upload instanceof Uint8Array, 'INVALID', 'Invalid upload.')
    uploadBytes += upload.byteLength
    check(
      uploadBytes <= maxTransactionUploadBytes,
      'INVALID',
      'Transaction exceeds the upload budget.',
    )
    return {...(blobId ? {blobId} : {}), uid, source, upload}
  })
  return result
}

function validateIntent(input: SharedIntent): SharedIntent {
  check(
    input?.kind === 'edit' || input?.kind === 'undo' || input?.kind === 'redo',
    'INVALID',
    'Supply an edit, undo or redo intent.',
  )
  return input.kind === 'edit'
    ? {kind: 'edit', edits: edits(input.edits)}
    : {kind: input.kind}
}

function conflicts(a: ResourceScope, b: ResourceScope) {
  return (
    a.exclusive ||
    b.exclusive ||
    a.writes.some((key) => b.writes.includes(key) || b.reads.includes(key)) ||
    b.writes.some((key) => a.reads.includes(key))
  )
}

function sameScope(a: ResourceScope, b: ResourceScope) {
  return (
    a.exclusive === b.exclusive &&
    a.writes.length === b.writes.length &&
    a.writes.every((key) => b.writes.includes(key)) &&
    a.reads.length === b.reads.length &&
    a.reads.every((key) => b.reads.includes(key))
  )
}

function authorize(
  actor: SharedActor,
  operations: string[],
  scope: ResourceScope,
) {
  const grant = actor.delegation
  if (!grant) return
  check(
    operations.length <= grant.maxEdits &&
      operations.every(
        (name) =>
          grant.operations.includes('*') || grant.operations.includes(name),
      ),
    'DENIED',
    'Request a grant covering these operations.',
  )
  check(
    grant.resources.includes('*') ||
      (!scope.exclusive &&
        [...scope.reads, ...scope.writes].every((key) =>
          grant.resources.includes(key),
        )),
    'DENIED',
    'Request a grant covering the affected resources.',
  )
}

const clipHistoryOperations = new Set([
  'add_bone_track',
  'remove_bone_track',
  'insert_strip',
  'move_strip',
  'remove_strip',
  'pack_transform',
  'unpack_transform',
])

function isReversibleAnimation(receipt: SharedReceipt | undefined) {
  return (
    receipt?.reversible === true &&
    ((receipt.operations.length === 1 &&
      receipt.operations[0] === 'bake_animation') ||
      (receipt.operations.length > 0 &&
        receipt.operations.every((op) => clipHistoryOperations.has(op))))
  )
}

function changedHistory(
  history: History,
  kind: SharedIntent['kind'],
  revision: number,
  forward: SharedEdit[],
  change: SharedChange,
  snapshot?: ObjectSnapshot,
): History {
  const {undo, redo} = history
  if (kind === 'undo')
    return {
      revision,
      undo: undo.slice(0, -1),
      redo: [...redo, undo[undo.length - 1]],
    }
  if (kind === 'redo')
    return {
      revision,
      undo: [...undo, redo[redo.length - 1]],
      redo: redo.slice(0, -1),
    }
  const inverse = snapshot ? [...forward].reverse() : change.inverse
  if (!inverse || !reversibleSharedChange(change))
    return {revision, undo: [], redo: []}
  const step: Step = snapshot
    ? {revision, edits: forward, inverse, snapshot}
    : {revision, edits: forward, inverse}
  step.digest = historyDigest(step)
  return {
    revision,
    undo: [...undo, step],
    redo: [],
  }
}

// A partial restore can acknowledge a different transaction or allow a stale
// base to overwrite a more recent change. Rebuild indices from the audit first.
function validateRecord(data: AuthorityRecord) {
  function requireValid(ok: unknown): asserts ok {
    if (!ok) throw new Error('Inconsistent authority record.')
  }
  const natural = (n: number) => Number.isSafeInteger(n) && n >= 0
  requireValid(
    natural(data.revision) &&
      natural(data.reservedFence) &&
      natural(data.barrier) &&
      data.barrier <= data.revision &&
      Array.isArray(data.audit) &&
      data.audit.length === data.revision &&
      Object.keys(data.requests).length === data.revision,
  )
  requireValid(
    data.historyBarrier === undefined ||
      (natural(data.historyBarrier) &&
        data.historyBarrier < data.barrier &&
        isReversibleAnimation(data.audit[data.barrier - 1])),
  )
  let lastExclusive: number | undefined
  let lastBoundary: number | undefined
  const writes = new Map<string, number>()
  const authors = new Map<
    string,
    {revision: number; undo: number[]; redo: number[]; legacy: boolean}
  >()
  for (const [index, receipt] of data.audit.entries()) {
    const {actor, from, requestId, revision, base, linkedRevision} = receipt
    const owner = {...actor, from}
    const key = JSON.stringify([session(owner), requestId])
    const request = data.requests[key]
    requireValid(
      revision === index + 1 &&
        natural(base) &&
        base < revision &&
        actor.scene === data.scene &&
        valid(actor.id) &&
        valid(actor.session) &&
        valid(requestId) &&
        receipt.result === 'COMMITTED' &&
        request?.revision === revision &&
        typeof request.signature === 'string' &&
        request.signature.length > 0 &&
        Array.isArray(receipt.writes),
    )
    requireValid(
      receipt.issuerHistory === undefined ||
        (receipt.issuerHistory === true &&
          actor.type === 'agent' &&
          valid(from) &&
          linkedRevision === undefined),
    )
    if (receipt.previousBarrier !== undefined) {
      const previous = receipt.previousBarrier
      requireValid(
        natural(previous) &&
          previous < revision &&
          (lastExclusive === undefined || previous === lastExclusive),
      )
      lastBoundary = isReversibleAnimation(receipt)
        ? lastBoundary ?? previous
        : revision
      lastExclusive = revision
    }
    const historyKey = receiptAuthor(receipt)
    const stack = authors.get(historyKey) ?? {
      revision: 0,
      undo: [],
      redo: [],
      legacy: false,
    }
    stack.revision = revision
    const op = receipt.operations[0]
    requireValid(
      (op === 'undo' || op === 'redo') === (linkedRevision !== undefined),
    )
    if (linkedRevision !== undefined) {
      const original = data.audit[linkedRevision - 1]
      requireValid(
        natural(linkedRevision) &&
          linkedRevision <= base &&
          original &&
          original.requestId === receipt.linked &&
          receiptAuthor(original) === historyKey,
      )
      requireValid(op === 'undo' || op === 'redo')
      requireValid(stack[op].pop() === linkedRevision)
      stack[op === 'undo' ? 'redo' : 'undo'].push(linkedRevision)
    } else {
      stack.redo.length = 0
      if (receipt.reversible === false) {
        stack.undo.length = 0
        stack.legacy = false
      } else {
        if (receipt.reversible === undefined) stack.legacy = true
        stack.undo.push(revision)
      }
    }
    authors.set(historyKey, stack)
    for (const resource of receipt.writes) writes.set(resource, revision)
  }
  if (lastExclusive === undefined)
    requireValid(data.historyBarrier === undefined)
  else {
    requireValid(lastExclusive === data.barrier)
    requireValid((data.historyBarrier ?? data.barrier) === lastBoundary)
  }
  requireValid(Object.keys(data.versions).length === writes.size)
  for (const [key, revision] of writes) {
    const version = data.versions[key]
    requireValid(
      version?.revision === revision &&
        natural(version.generation) &&
        version.generation > 0,
    )
  }
  requireValid(Object.keys(data.histories).length === authors.size)
  for (const [key, stack] of authors) {
    const history = data.histories[key]
    requireValid(
      history?.revision === stack.revision &&
        Array.isArray(history.undo) &&
        Array.isArray(history.redo),
    )
    // Earlier receipts lack the flag that identifies a history boundary.
    for (const side of ['undo', 'redo'] as const) {
      const offset =
        side === 'undo' && stack.legacy
          ? stack.undo.length - history.undo.length
          : 0
      requireValid(
        offset >= 0 &&
          history[side].length + offset === stack[side].length &&
          history[side].every(
            (step, i) => step.revision === stack[side][i + offset],
          ),
      )
    }
    const seen = new Set<number>()
    for (const step of [...history.undo, ...history.redo]) {
      const original = data.audit[step.revision - 1]
      requireValid(
        original &&
          original.reversible !== false &&
          original.linkedRevision === undefined &&
          receiptAuthor(original) === key &&
          !seen.has(step.revision) &&
          Array.isArray(step.edits) &&
          Array.isArray(step.inverse),
      )
      if (step.quarantined === true) {
        requireValid(!step.edits.length && !step.inverse.length)
        seen.add(step.revision)
        continue
      }
      requireValid(step.edits.length && step.inverse.length)
      // Older records have no digest. Validate their command and target
      // correspondence as well, without resolving assets during recovery.
      requireValid(
        step.edits.length === original.operations.length &&
          step.inverse.length === step.edits.length &&
          step.edits.every((edit, i) => {
            const back = step.inverse[step.inverse.length - 1 - i]
            return (
              back &&
              !edit.upload &&
              !back.upload &&
              edit.uid === back.uid &&
              sharedOperation(edit) === original.operations[i] &&
              inverseOperationCompatible(
                original.operations[i]!,
                sharedOperation(back),
              )
            )
          }) &&
          (step.digest === undefined || step.digest === historyDigest(step)) &&
          (step.snapshot === undefined ||
            validObjectSnapshot(step.snapshot, original.operations)),
      )
      seen.add(step.revision)
    }
  }
}

function inverseOperationCompatible(forward: string, backward: string) {
  if (forward === backward) return true
  if (forward === 'mirror_pose' && backward === 'pose_preset') return true
  if ((forward === 'fk' || forward === 'ik') && backward === 'pose_preset')
    return true
  if (forward === 'action_key' && backward === 'action_delete') return true
  if (forward === 'action_delete' && backward === 'action_key') return true
  return false
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function cloneValue<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function entryIdentity(entry: unknown) {
  if (!isRecord(entry)) return 'invalid'
  const procedural = isRecord(entry.procedural) ? entry.procedural : undefined
  const uid =
    typeof entry.uid === 'string' && entry.uid
      ? entry.uid
      : typeof procedural?.uid === 'string' && procedural.uid
        ? procedural.uid
        : undefined
  return uid ? 'u:' + uid : 'k:' + String(entry.key)
}

function objectSnapshot(
  beforeState: unknown,
  afterState: unknown,
  created: string[],
  removed: string[],
): ObjectSnapshot {
  const sequenceTracks = (state: unknown) => {
    const scene = (
      state as {
        sheetsById?: {Scene?: {sequence?: {tracksByObject?: unknown}}}
      }
    )?.sheetsById?.Scene
    return scene?.sequence && isRecord(scene.sequence.tracksByObject)
      ? scene.sequence.tracksByObject
      : undefined
  }
  const before = (
    beforeState as {
      sheetsById?: {Scene?: {staticOverrides?: {byObject?: unknown}}}
    }
  )?.sheetsById?.Scene?.staticOverrides?.byObject
  const after = (
    afterState as {
      sheetsById?: {Scene?: {staticOverrides?: {byObject?: unknown}}}
    }
  )?.sheetsById?.Scene?.staticOverrides?.byObject
  if (!isRecord(before) || !isRecord(after))
    throw new Error('Missing scene object rows.')
  const rows: ObjectSnapshot['rows'] = {}
  const keys = new Set([...Object.keys(before), ...Object.keys(after)])
  keys.delete('Placements')
  for (const key of keys) {
    const previous = before[key]
    const next = after[key]
    if (JSON.stringify(previous ?? null) === JSON.stringify(next ?? null))
      continue
    rows[key] = {
      before: previous === undefined ? null : cloneValue(previous as ObjectRow),
      after: next === undefined ? null : cloneValue(next as ObjectRow),
    }
  }
  const list = (rowsValue: unknown) => {
    if (!isRecord(rowsValue) || typeof rowsValue.list !== 'string')
      throw new Error('Missing object registry.')
    const entries: unknown = JSON.parse(rowsValue.list)
    if (!Array.isArray(entries) || entries.some((entry) => !isRecord(entry)))
      throw new Error('Invalid object registry.')
    return entries as ObjectRow[]
  }
  const beforeEntries = list(before.Placements)
  const afterEntries = list(after.Placements)
  const index = (entries: ObjectRow[]) => {
    const result = new Map<string, PlacementRow>()
    entries.forEach((entry, position) => {
      const id = entryIdentity(entry)
      if (result.has(id)) throw new Error('Duplicate object identity.')
      result.set(id, {id, index: position, entry: cloneValue(entry)})
    })
    return result
  }
  const beforeMap = index(beforeEntries),
    afterMap = index(afterEntries)
  const placementRows: ObjectSnapshot['placements'] = {before: [], after: []}
  const ids = new Set([...beforeMap.keys(), ...afterMap.keys()])
  for (const id of ids) {
    const previous = beforeMap.get(id),
      next = afterMap.get(id)
    if (
      JSON.stringify(previous?.entry ?? null) ===
      JSON.stringify(next?.entry ?? null)
    )
      continue
    if (previous) placementRows.before.push(previous)
    if (next) placementRows.after.push(next)
  }
  const beforeTracks = sequenceTracks(beforeState) ?? {}
  const afterTracks = sequenceTracks(afterState) ?? {}
  const tracks: NonNullable<ObjectSnapshot['tracks']> = {}
  for (const key of new Set([
    ...Object.keys(beforeTracks),
    ...Object.keys(afterTracks),
  ])) {
    if (key === 'Placements') continue
    const previous = beforeTracks[key]
    const next = afterTracks[key]
    if (JSON.stringify(previous ?? null) === JSON.stringify(next ?? null))
      continue
    tracks[key] = {
      before: previous === undefined ? null : cloneValue(previous as ObjectRow),
      after: next === undefined ? null : cloneValue(next as ObjectRow),
    }
  }
  return {
    rows,
    placements: placementRows,
    ...(Object.keys(tracks).length ? {tracks} : {}),
    created: [...created],
    removed: [...removed],
  }
}

function validObjectSnapshot(
  value: unknown,
  operations: string[],
): value is ObjectSnapshot {
  if (!supportsObjectSnapshot(operations)) return false
  if (!isRecord(value) || !isRecord(value.rows) || !isRecord(value.placements))
    return false
  if (Object.keys(value.rows).some((key) => !key || key === 'Placements'))
    return false
  for (const change of Object.values(value.rows)) {
    if (
      !isRecord(change) ||
      Object.keys(change).some((key) => key !== 'before' && key !== 'after') ||
      !('before' in change) ||
      !('after' in change) ||
      (change.before !== null && !isRecord(change.before)) ||
      (change.after !== null && !isRecord(change.after))
    )
      return false
  }
  const placements = value.placements
  if (!Array.isArray(placements.before) || !Array.isArray(placements.after))
    return false
  for (const row of [...placements.before, ...placements.after]) {
    if (
      !isRecord(row) ||
      Object.keys(row).some((key) => !['id', 'index', 'entry'].includes(key)) ||
      typeof row.id !== 'string' ||
      !row.id ||
      !Number.isSafeInteger(row.index) ||
      (row.index as number) < 0 ||
      !isRecord(row.entry)
    )
      return false
  }
  if (value.tracks !== undefined) {
    if (!isRecord(value.tracks)) return false
    for (const [key, change] of Object.entries(value.tracks)) {
      if (
        !key ||
        key === 'Placements' ||
        !isRecord(change) ||
        Object.keys(change).some(
          (field) => field !== 'before' && field !== 'after',
        ) ||
        !('before' in change) ||
        !('after' in change) ||
        (change.before !== null && !isRecord(change.before)) ||
        (change.after !== null && !isRecord(change.after))
      )
        return false
    }
  }
  return (['created', 'removed'] as const).every((key) => {
    const items = (value as Record<string, unknown>)[key]
    return (
      Array.isArray(items) && items.every((item) => typeof item === 'string')
    )
  })
}

function sameAnimationTracks(a: unknown, b: unknown) {
  if (a === b) return true
  if (typeof a !== 'string' || typeof b !== 'string') return false
  return canonical(JSON.parse(a)) === canonical(JSON.parse(b))
}

function applyObjectSnapshot(
  state: unknown,
  snapshot: ObjectSnapshot,
  side: 'before' | 'after',
  original: {reads: string[]; writes: string[]},
  otherAuthorEdited: boolean,
): SharedChange {
  const project = state as {
    sheetsById?: Record<
      string,
      {
        staticOverrides?: {byObject?: Record<string, unknown>}
        sequence?: Record<string, unknown>
      }
    >
  }
  const scene = project?.sheetsById?.Scene
  const byObject = scene?.staticOverrides?.byObject
  if (!scene || !isRecord(byObject))
    throw new Error('Missing scene object rows.')
  const rows = {...byObject}
  for (const [key, change] of Object.entries(snapshot.rows)) {
    const value = change[side]
    const previous = change[side === 'before' ? 'after' : 'before']
    const current = rows[key]
    if (otherAuthorEdited && (!previous || !value))
      check(
        canonical(current ?? null) === canonical(previous),
        'CONFLICT',
        'Object properties changed since this history entry.',
        {resources: [...original.reads, ...original.writes]},
      )
    // Disjoint track leases can still modify the same serialized document.
    if (
      otherAuthorEdited &&
      previous &&
      previous.animationTracks !== value?.animationTracks
    )
      check(
        isRecord(current) &&
          sameAnimationTracks(
            current.animationTracks,
            previous.animationTracks,
          ),
        'CONFLICT',
        'Animation tracks changed since this history entry.',
        {resources: [...original.reads, ...original.writes]},
      )
    // Mesh and material leases can cover different properties of one row.
    if (previous && value && isRecord(current)) {
      const restored = {...current}
      for (const field of new Set([
        ...Object.keys(previous),
        ...Object.keys(value),
      ])) {
        if (JSON.stringify(previous[field]) === JSON.stringify(value[field]))
          continue
        if (!Object.hasOwn(value, field)) delete restored[field]
        else restored[field] = cloneValue(value[field])
      }
      rows[key] = restored
      continue
    }
    if (value === null) delete rows[key]
    else rows[key] = cloneValue(value)
  }
  if (!isRecord(rows.Placements) || typeof rows.Placements.list !== 'string')
    throw new Error('Missing object registry.')
  const entries: unknown = JSON.parse(rows.Placements.list)
  if (!Array.isArray(entries) || entries.some((entry) => !isRecord(entry)))
    throw new Error('Invalid object registry.')
  const affected = new Set(
    [...snapshot.placements.before, ...snapshot.placements.after].map(
      (row) => row.id,
    ),
  )
  const next = entries.filter((entry) => !affected.has(entryIdentity(entry)))
  const placementRows = [...snapshot.placements[side]].sort(
    (left, right) => left.index - right.index,
  )
  for (const row of placementRows) {
    const index = Math.max(0, Math.min(next.length, row.index))
    next.splice(index, 0, cloneValue(row.entry))
  }
  rows.Placements = {...rows.Placements, list: JSON.stringify(next)}
  let nextScene: Record<string, unknown> = scene as Record<string, unknown>
  if (snapshot.tracks) {
    const sequence = scene.sequence
    if (!isRecord(sequence) || !isRecord(sequence.tracksByObject))
      throw new Error('Missing scene sequence tracks.')
    const tracks = {...sequence.tracksByObject}
    for (const [key, change] of Object.entries(snapshot.tracks)) {
      const value = change[side]
      const previous = change[side === 'before' ? 'after' : 'before']
      if (otherAuthorEdited)
        check(
          canonical(tracks[key] ?? null) === canonical(previous),
          'CONFLICT',
          'Sequence tracks changed since this history entry.',
          {resources: [...original.reads, ...original.writes]},
        )
      if (value === null) delete tracks[key]
      else tracks[key] = cloneValue(value)
    }
    nextScene = {...nextScene, sequence: {...sequence, tracksByObject: tracks}}
  }
  const nextState = {
    ...project,
    sheetsById: {
      ...project.sheetsById,
      Scene: {
        ...nextScene,
        staticOverrides: {
          ...scene.staticOverrides,
          byObject: rows,
        },
      },
    },
  }
  readScene(nextState)
  const created = side === 'before' ? snapshot.removed : snapshot.created
  const removed = side === 'before' ? snapshot.created : snapshot.removed
  return {
    state: nextState,
    reads: [...original.reads],
    writes: [...original.writes],
    exclusive: false,
    created: [...created],
    removed: [...removed],
  }
}

type PendingSave = {
  record: AuthorityRecord
  publish: () => SharedResult
}

function createAuthority(
  {
    scene,
    state,
    now,
    ttl,
    domainContext,
    restore,
    persist,
    notify,
    spatialRevision,
  }: Options,
  persistAsync?: AsyncSharedAuthorityOptions['persist'],
) {
  if (
    !valid(scene) ||
    !Number.isFinite(ttl) ||
    ttl <= 0 ||
    (restore && (restore.scene !== scene || !valid(restore.incarnation)))
  )
    throw new Error('Invalid scene, TTL or authority record.')
  const geometry = createGeometryRetention()
  let data: AuthorityRecord = restore
    ? copyRecord(restore, geometry)
    : {
        scene,
        incarnation: crypto.randomUUID(),
        state: copyGeometrySnapshot(state, geometry),
        revision: 0,
        versions: {},
        audit: [],
        barrier: 0,
        reservedFence: 0,
        requests: {},
        histories: {},
      }
  if (restore) {
    validateRecord(expandHistory(data))
    data = compactHistory(data)
  }
  if (!fitsSnapshot(snapshot(), geometry))
    throw new Error('Scene exceeds the 128 MiB snapshot limit.')
  geometry.release()
  const deltas = createSnapshotDeltaCache()
  let fence = data.reservedFence
  let busy = false
  const leases = new Map<number, Reservation>()
  const peers = new Map<string, {value: SharedPresence; expires: number}>()
  const departed = new Map<string, number>()

  // A damaged project can open and save unrelated work. Reject any edit
  // introducing a new failure, including a new reference to a bad asset.
  let quarantine = scanAssetHealth(data.state)
  let pendingSave: PendingSave | undefined
  function save(
    next: AuthorityRecord,
    finish: () => SharedResult,
  ): SharedResult {
    const issues =
      next.state === data.state ? quarantine : scanAssetHealth(next.state)
    if (issues !== quarantine && issues.length) {
      const prior = new Map(quarantine.map((issue) => [issue.id, issue]))
      for (const issue of issues) {
        const known = prior.get(issue.id)
        const refs = new Set(known?.references)
        check(
          known?.code === issue.code &&
            issue.references.every((id) => refs.has(id)),
          'INVALID',
          issue.message,
          {assetId: issue.id, code: issue.code},
        )
      }
    }
    const publish = () => {
      data = next
      quarantine = issues
      return finish()
    }
    // The async dispatcher consumes the continuation before returning a reply.
    // Nothing reachable from record(), the delta cache or leases changes yet.
    if (persistAsync) {
      pendingSave = {record: copyRecord(next), publish}
      return {ok: true}
    }
    try {
      persist?.(copyRecord(next))
    } catch {
      throw new Refusal(
        'OFFLINE',
        'Persistence failed. Check the receipt before retrying.',
      )
    }
    return publish()
  }

  function revoke(actor: SharedActor) {
    if (actor.scene !== scene) return
    const key = session(actor)
    peers.delete(key)
    for (const [token, {owner}] of leases) {
      if (session(owner) === key) leases.delete(token)
    }
  }

  function expiry(actor: SharedActor, time: number) {
    const grant = actor.delegation
    if (!grant) return time + ttl
    if (grant.expires <= time) {
      revoke(actor)
      throw new Refusal('DENIED', 'Delegation expired. Obtain a new grant.')
    }
    return Math.min(time + ttl, grant.expires)
  }

  function status(actor: SharedActor) {
    const grant = actor.delegation
    const active = new Map<string, string>()
    for (const {owner, operations, intent} of leases.values())
      active.set(
        session(owner),
        intent.kind === 'edit'
          ? [...new Set(operations)].join(', ')
          : intent.kind,
      )
    return {
      self: actor.session,
      canEdit: actor.canEdit !== false,
      access: {
        ...sharedRuntimeCapabilities(domainContext, grant),
        ...(domainContext?.textures && {textures: true}),
        ...(domainContext?.models?.size && {models: true}),
        ...(hasProjectAnimations(data.state, domainContext) && {
          animations: true,
        }),
        ...(grant && {
          grant: {
            operations: grant.operations,
            resources: grant.resources,
            expires: grant.expires,
            maxEdits: grant.maxEdits,
          },
        }),
      },
      incarnation: data.incarnation,
      revision: data.revision,
      leases: Array.from(leases.values(), ({lease}) => lease),
      peers: Array.from(peers, ([key, {value}]) => ({
        ...value,
        action: active.get(key) ?? value.action,
      })),
    }
  }

  function prepare(actor: SharedActor, intent: SharedIntent, base: number) {
    check(
      Number.isSafeInteger(base) &&
        base >= 0 &&
        base <= data.revision &&
        base >= data.barrier,
      'CONFLICT',
      'Scene changed. Observe the latest revision.',
      {
        ...(Number.isSafeInteger(base) && {base}),
        targets: intent.kind === 'edit' ? intent.edits.map(({uid}) => uid) : [],
      },
    )
    check(
      !actor.delegation?.issuerHistory || intent.kind === 'edit',
      'DENIED',
      'Only the issuer can undo or redo delegated edits.',
    )
    const history = data.histories[historyAuthor(actor)] ?? {
      revision: 0,
      undo: [],
      redo: [],
    }
    let step: Step | undefined
    let forward: SharedEdit[]
    if (intent.kind === 'edit') {
      forward = intent.edits
    } else {
      check(
        history.revision <= base,
        'CONFLICT',
        'Personal history changed. Refresh before retrying.',
        {base, historyRevision: history.revision},
      )
      const stack = history[intent.kind]
      step = stack[stack.length - 1]
      check(step, 'BOUNDARY', 'No reversible transaction in this direction.')
      check(
        !step.quarantined,
        'BOUNDARY',
        'This history entry is damaged. Restore its blocks from a project backup.',
        {revision: step.revision},
      )
      const original = data.audit[step.revision - 1]
      authorize(actor, original.operations, {
        ...original,
        exclusive:
          original.previousBarrier !== undefined ||
          original.operations.includes('bake_animation'),
      })
      check(
        step.revision >= (data.historyBarrier ?? data.barrier),
        'BOUNDARY',
        'An exclusive operation changed the scene.',
      )
      let otherAuthorEdited = false
      for (let i = step.revision; i < data.audit.length; i++) {
        const later = data.audit[i]
        if (receiptAuthor(later) === historyAuthor(actor)) continue
        otherAuthorEdited = true
        check(
          !conflicts(
            {...original, exclusive: false},
            {...later, exclusive: false},
          ),
          'CONFLICT',
          'Another participant changed a related resource. Review the latest scene.',
          {base, resources: [...original.reads, ...original.writes]},
        )
      }
      if (step.snapshot) {
        const operations = original.operations
        if (actor.delegation) {
          check(
            operations.length <= actor.delegation.maxEdits,
            'DENIED',
            'Reduce transaction size.',
          )
        }
        let change: SharedChange
        try {
          change = applyObjectSnapshot(
            data.state,
            resolveHistorySnapshot(step.snapshot, data),
            intent.kind === 'undo' ? 'before' : 'after',
            original,
            otherAuthorEdited,
          )
        } catch (error) {
          if (error instanceof Refusal) throw error
          throw new Refusal(
            'INVALID',
            'Cannot restore the recorded object snapshot.',
            {base},
          )
        }
        authorize(actor, operations, change)
        check(
          sameScope(change, {...original, exclusive: false}),
          'CONFLICT',
          'History dependencies changed.',
          {base, resources: [...change.reads, ...change.writes]},
        )
        const keys = [...new Set([...change.reads, ...change.writes])]
        if (base !== data.revision) {
          const resources = keys.filter(
            (key) => (data.versions[key]?.revision ?? 0) > base,
          )
          check(
            !resources.length,
            'CONFLICT',
            'A target or dependency changed. Observe the latest scene.',
            {base, resources, targets: []},
          )
        }
        return {change, history, step, forward: [], operations}
      }
      forward = intent.kind === 'undo' ? step.inverse : step.edits
    }
    if (actor.delegation) {
      check(
        forward.length <= actor.delegation.maxEdits,
        'DENIED',
        'Reduce transaction size.',
      )
    }
    const operations = forward.map(sharedOperation)
    authorize(actor, operations, {
      reads: [],
      writes: [],
      exclusive: operations.some(
        (op) => op === 'repair_asset' || op === 'map_bones',
      ),
    })
    let change: SharedChange
    try {
      change = applySharedEdits(
        data.state,
        forward,
        operations.includes('runtime_extension')
          ? {...domainContext, runtimePhase: step ? 'history' : 'preview'}
          : domainContext,
      )
    } catch (error) {
      if (error instanceof ModelEditError && base === data.revision && !step)
        throw error
      if (error instanceof StaleTopologyError)
        throw new Refusal('CONFLICT', error.message, {base})
      throw new Refusal(
        base < data.revision || step ? 'CONFLICT' : 'INVALID',
        'Cannot apply this transaction. Inspect targets and dependencies.',
        {base, targets: forward.map(({uid}) => uid)},
      )
    }
    authorize(actor, operations, change)
    if (step) {
      const original = data.audit[step.revision - 1]
      check(
        sameScope(change, {...original, exclusive: false}),
        'CONFLICT',
        'History dependencies changed.',
        {base, resources: [...change.reads, ...change.writes]},
      )
    }
    const keys = [...new Set([...change.reads, ...change.writes])]
    if (base !== data.revision) {
      const resources = change.exclusive
        ? keys
        : keys.filter((key) => (data.versions[key]?.revision ?? 0) > base)
      check(
        !change.exclusive && !resources.length,
        'CONFLICT',
        'A target or dependency changed. Observe the latest scene.',
        {base, resources, targets: forward.map(({uid}) => uid)},
      )
    }
    return {change, history, step, forward, operations}
  }

  function verifySpatialRevision(expected?: string) {
    if (!spatialRevision && expected === undefined) return
    let actual
    try {
      actual = spatialRevision?.()
    } catch {
      throw new Refusal('CONFLICT', 'Spatial resources unavailable.')
    }
    check(
      valid(expected) && actual === expected,
      'CONFLICT',
      'Spatial resource revision expired.',
    )
  }
  function reserve(
    actor: SharedActor,
    base: number,
    input: SharedIntent | SpatialIntent,
    preview: boolean,
  ): SharedResult {
    const guarded = input?.kind === 'spatial'
    if (guarded) verifySpatialRevision(input.spatialRevision)
    if (guarded)
      check(
        input.cursor?.scene === scene &&
          input.cursor.incarnation === data.incarnation &&
          input.cursor.revision === base &&
          base === data.revision,
        'CONFLICT',
        'Spatial snapshot expired. Recompute.',
      )
    const intent = validateIntent(
      guarded ? {kind: 'edit', edits: input.edits} : input,
    )
    const {change, operations, step} = prepare(actor, intent, base)
    if (guarded)
      check(
        operations.every(
          (op) => op === 'position' || op === 'rotate' || op === 'scale',
        ),
        'INVALID',
        'Expected spatial transforms.',
      )
    for (const pending of leases.values()) {
      if (!conflicts(change, pending.lease)) continue
      const {targets, reads, writes, expires} = pending.lease
      throw new Refusal(
        'LOCKED',
        'Resource busy. Inspect leases before retrying.',
        {
          base,
          targets,
          resources: [...new Set([...reads, ...writes])],
          expires,
        },
      )
    }
    const {reads, writes, exclusive} = change
    const reversible = reversibleSharedChange(change)
    if (preview)
      return {ok: true, scope: {reads, writes, exclusive}, reversible}
    // Reserve a range durably so crashes cannot reuse a token issued before restart.
    if (fence === data.reservedFence) {
      check(
        Number.isSafeInteger(fence + 1024),
        'DISABLED',
        'Fencing token limit reached.',
      )
      return save({...data, reservedFence: fence + 1024}, issue)
    }
    return issue()

    function issue(): SharedResult {
      const lease = {
        id: crypto.randomUUID(),
        targets: [
          ...new Set(
            [...reads, ...writes]
              .filter((key) => key.startsWith('object:'))
              .map((key) => key.slice(7)),
          ),
        ],
        session: actor.session,
        fence: ++fence,
        expires: expiry(actor, now()),
        base,
        reads,
        writes,
        exclusive,
      }
      // The caller may reuse its buffer after acquire. Keep only the exact
      // upload range, never a view retaining the entire network frame.
      if (intent.kind === 'edit')
        for (const edit of intent.edits)
          if (edit.upload) edit.upload = new Uint8Array(edit.upload)
      leases.set(fence, {
        owner: {...identity(actor), from: actor.delegation?.from},
        lease,
        intent,
        operations,
        ...(guarded && {
          spatialBase: base,
          spatialRevision: input.spatialRevision,
        }),
        linked: step?.revision,
      })
      return {ok: true, lease, reversible}
    }
  }

  function owned(actor: SharedActor, request: {id: string; fence: number}) {
    const pending = leases.get(request.fence)
    check(
      pending,
      'EXPIRED',
      'Lease lost. Inspect the scene and acquire a new lease.',
    )
    check(
      request.id === pending.lease.id &&
        session(pending.owner) === session(actor),
      'DENIED',
      'Lease belongs to a different session.',
    )
    return pending
  }

  function commit(
    actor: SharedActor,
    request: Commit,
    key: string,
  ): SharedResult {
    const {requestId, id, fence} = request
    const override =
      request.edits === undefined ? undefined : edits(request.edits)
    check(
      !override?.some((edit) => edit.upload !== undefined),
      'INVALID',
      'Only transforms can override a reservation.',
    )
    const source = JSON.stringify([id, fence, override])
    const signature =
      source.length > 32768
        ? 'sha256:' + geometryId(new TextEncoder().encode(source))
        : source
    const previous = data.requests[key]
    if (previous) {
      check(
        previous.signature === signature || previous.signature === source,
        'INVALID',
        'Request ID already used for another transaction.',
      )
      return {ok: true, receipt: data.audit[previous.revision - 1]}
    }
    const pending = owned(actor, request)
    const {lease, intent} = pending
    if (pending.spatialBase !== undefined) {
      verifySpatialRevision(pending.spatialRevision)
      check(!override, 'INVALID', 'Spatial proposals cannot be replaced.')
      check(
        pending.spatialBase === data.revision,
        'CONFLICT',
        'Spatial snapshot expired. Recompute.',
      )
    }
    if (override) {
      check(
        intent.kind === 'edit' &&
          override.length === intent.edits.length &&
          override.every((edit, index) =>
            matchesTransformEdit(
              edit,
              intent.edits[index],
              pending.operations[index],
            ),
          ),
        'INVALID',
        'Keep the reserved target and transform operation.',
      )
    }
    const prepared = prepare(
      actor,
      override ? {kind: 'edit', edits: override} : intent,
      lease.base,
    )
    const {change, step} = prepared
    check(
      step?.revision === pending.linked && sameScope(lease, change),
      'CONFLICT',
      'The reserved dependencies changed. Acquire a new lease.',
      {
        base: lease.base,
        targets: lease.targets,
        resources: [...change.reads, ...change.writes],
      },
    )
    const time = now()
    expiry(actor, time)
    check(
      lease.expires > time,
      'EXPIRED',
      'Lease expired before commit. Recheck the scene.',
      {base: lease.base, targets: lease.targets},
    )
    return confirm(
      actor,
      intent,
      lease.base,
      requestId,
      key,
      signature,
      prepared,
      time,
      fence,
    )
  }

  function confirm(
    actor: SharedActor,
    intent: SharedIntent,
    base: number,
    requestId: string,
    key: string,
    signature: string,
    {change, history, step, forward, operations}: ReturnType<typeof prepare>,
    time: number,
    fence: number | undefined,
  ) {
    // Acquisition and preflight must not call host adapters. Only evaluate
    // after lease, base, expiry and complete resource authorization checks.
    if (!step && operations.includes('runtime_extension')) {
      let result: SharedChange
      try {
        result = applySharedEdits(data.state, forward, {
          ...domainContext,
          runtimePhase: 'commit',
        })
        forward = forward.map((edit) => runtimeForward(result.state, edit))
      } catch {
        throw new Refusal(
          'INVALID',
          'Extension execution failed. No changes committed.',
        )
      }
      check(
        sameScope(change, result),
        'CONFLICT',
        'Extension dependencies changed.',
      )
      authorize(actor, operations, result)
      if (fence !== undefined) {
        const finished = now()
        expiry(actor, finished)
        check(
          (leases.get(fence)?.lease.expires ?? 0) > finished,
          'EXPIRED',
          'Extension lease expired before publication.',
        )
      }
      change = result
    }
    const revision = data.revision + 1
    const versions = {...data.versions}
    const lifecycle = new Map<string, number>()
    for (const key of [...(change.removed ?? []), ...(change.created ?? [])]) {
      lifecycle.set(key, (lifecycle.get(key) ?? 0) + 1)
    }
    for (const resource of change.writes) {
      const generation =
        versions[resource]?.generation ??
        (change.created?.includes(resource) &&
        !change.removed?.includes(resource)
          ? 0
          : 1)
      versions[resource] = {
        generation: generation + (lifecycle.get(resource) ?? 0),
        revision,
      }
    }
    check(
      fitsSnapshot(
        {
          scene,
          incarnation: data.incarnation,
          revision,
          state: change.state,
          versions,
        },
        geometry,
      ),
      'INVALID',
      'Scene exceeds the 128 MiB snapshot limit.',
    )
    const receipt: SharedReceipt = {
      ...(change.exclusive && {previousBarrier: data.barrier}),
      reversible: reversibleSharedChange(change),
      requestId,
      revision,
      base,
      actor: identity(actor),
      time,
      ...(actor.delegation && {from: actor.delegation.from}),
      ...(actor.delegation?.issuerHistory && {issuerHistory: true as const}),
      operations: step ? [intent.kind, ...operations] : operations,
      reads: change.reads,
      writes: change.writes,
      result: 'COMMITTED',
      ...(step && {
        linked: data.audit[step.revision - 1].requestId,
        linkedRevision: step.revision,
      }),
    }
    const storedForward = forward.map((edit) => {
      if (edit.upload === undefined) return edit
      if (!edit.blobId && !change.reversibleObjects) return edit
      const {upload: _upload, ...reference} = edit
      return reference
    })
    const snapshot =
      intent.kind === 'edit' && change.reversibleObjects === true
        ? objectSnapshot(
            data.state,
            change.state,
            change.created ?? [],
            change.removed ?? [],
          )
        : undefined
    const next = changedHistory(
      history,
      intent.kind,
      revision,
      storedForward,
      change,
      snapshot,
    )
    const historyBarrier = change.exclusive
      ? isReversibleAnimation(receipt)
        ? data.historyBarrier ?? data.barrier
        : undefined
      : data.historyBarrier
    const before = data
    const candidate: AuthorityRecord = {
      ...data,
      revision,
      state: change.state,
      versions,
      barrier: change.exclusive ? revision : data.barrier,
      historyBarrier,
      histories: {...data.histories, [historyAuthor(actor)]: next},
      audit: [...data.audit, receipt],
      requests: {...data.requests, [key]: {revision, signature}},
    }
    // Undo and redo move the same step. They never change the retained document set.
    const changedDocuments =
      intent.kind === 'edit' &&
      (snapshot ||
        history.redo.length ||
        next.undo.length < history.undo.length)
    return save(
      changedDocuments ? compactHistory(candidate) : candidate,
      () => {
        if (fence !== undefined) leases.delete(fence)
        try {
          deltas.append(before, data, change.writes)
        } catch {
          deltas.clear()
        }
        try {
          notify?.(copy(receipt))
        } catch {
          // Subscribers recover missed notifications by comparing revisions.
        }
        return {ok: true, receipt}
      },
    )
  }

  function dispatch(
    actor: SharedActor | undefined,
    request: SharedRequest,
  ): SharedResult {
    const time = now()
    for (const [token, entry] of leases)
      if (entry.lease.expires <= time) leases.delete(token)
    for (const [key, peer] of peers) if (peer.expires <= time) peers.delete(key)
    for (const [key, expires] of departed)
      if (expires <= time) departed.delete(key)
    check(
      actor &&
        actor.scene === scene &&
        valid(actor.id) &&
        valid(actor.session) &&
        (actor.type === 'human' || actor.type === 'agent'),
      'DENIED',
      'Sign in to this scene.',
    )
    const grant = actor.delegation
    check(
      (actor.type === 'human' && !grant) ||
        (grant &&
          valid(grant.from) &&
          Number.isFinite(grant.expires) &&
          Number.isSafeInteger(grant.maxEdits) &&
          Array.isArray(grant.operations) &&
          Array.isArray(grant.resources)),
      'DENIED',
      'Obtain a valid delegation.',
    )
    const expires = expiry(actor, time)
    const key = session(actor)
    if (request?.kind === 'presence' || request?.kind === 'acquire')
      check(
        !departed.has(key),
        'EXPIRED',
        'Session ended. Open a new session.',
        undefined,
        'join',
      )
    if (actor.canEdit === false) {
      for (const [fence, entry] of leases)
        if (session(entry.owner) === key) leases.delete(fence)
      check(
        ['snapshot', 'inspect', 'presence', 'receipt', 'leave'].includes(
          request?.kind,
        ),
        'DENIED',
        'Read-only session. Request edit permission.',
      )
    }
    switch (request?.kind) {
      case 'snapshot': {
        const {revision, state, versions, incarnation} = data
        const snapshot = {scene, incarnation, revision, state, versions}
        if (request.since !== undefined) {
          check(
            validCursor(request.since),
            'INVALID',
            'Invalid snapshot cursor.',
          )
          const delta = deltas.read(
            request.since,
            snapshot,
            request.binary === true,
          )
          if (delta) return {ok: true, delta}
        }
        return {ok: true, snapshot}
      }
      case 'inspect':
        return {ok: true, status: status(actor)}
      case 'presence': {
        const {selection, action} = request
        check(
          Array.isArray(selection) &&
            selection.length <= 256 &&
            selection.every(valid) &&
            typeof action === 'string' &&
            action.length <= 256,
          'INVALID',
          'Invalid selection or action.',
        )
        const {id, type, session: client} = actor
        peers.set(session(actor), {
          value: {id, type, session: client, selection: [...selection], action},
          expires,
        })
        return {ok: true, status: status(actor)}
      }
      case 'leave':
        revoke(actor)
        // Late presence and acquisition requests can outlive the HTTP leave request.
        departed.set(key, time + Math.max(ttl, 10000))
        return {ok: true}
      case 'preflight':
      case 'acquire':
        check(
          request.incarnation === data.incarnation,
          'CONFLICT',
          'Scene replaced. Start a new session and observe again.',
          undefined,
          'join',
        )
        return reserve(
          actor,
          request.base,
          request.intent,
          request.kind === 'preflight',
        )
      case 'release':
        owned(actor, request)
        leases.delete(request.fence)
        return {ok: true}
      case 'renew': {
        const {lease, operations} = owned(actor, request)
        authorize(actor, operations, lease)
        lease.expires = expires
        return {ok: true, lease}
      }
      case 'commit':
      case 'receipt': {
        check(valid(request.requestId), 'INVALID', 'Supply a request ID.')
        const key = JSON.stringify([session(actor), request.requestId])
        if (request.kind === 'commit') return commit(actor, request, key)
        const previous = data.requests[key]
        check(
          previous,
          'UNKNOWN',
          'No committed receipt for this session and request.',
        )
        return {ok: true, receipt: data.audit[previous.revision - 1]}
      }
      default:
        throw new Refusal('INVALID', 'Unknown collaboration request.')
    }
  }

  function handle(action: () => SharedResult): SharedResult {
    if (busy)
      return {
        ok: false,
        code: 'LOCKED',
        message: 'Authority is processing a transaction.',
      }
    busy = true
    try {
      const result = action()
      return result.ok && (result.snapshot || result.delta)
        ? copyGeometrySnapshot(result)
        : copy(result)
    } catch (error) {
      if (error instanceof ModelEditError)
        return {
          ok: false,
          code: 'INVALID',
          message: error.message,
          details: {reason: error.reason},
        }
      if (error instanceof Refusal) {
        const actions = {
          CONFLICT: 'observe',
          LOCKED: 'inspect',
          EXPIRED: 'acquire',
        } as const
        const {code, message, details, nextAction} = error
        if (code === 'CONFLICT' || code === 'LOCKED' || code === 'EXPIRED')
          return copy({
            ok: false,
            code,
            message,
            details: {
              revision: data.revision,
              incarnation: data.incarnation,
              ...details,
            },
            nextAction: nextAction ?? actions[code],
          })
        return {ok: false, code, message}
      }
      return {
        ok: false,
        code: 'INVALID',
        message: 'Check the request and Pipe syntax.',
      }
    } finally {
      geometry.release()
      busy = false
    }
  }

  async function handleAsync(
    actor: SharedActor | undefined,
    request: SharedRequest,
  ): Promise<SharedResult> {
    const result = handle(() => dispatch(actor, request))
    const pending = pendingSave
    pendingSave = undefined
    if (!pending || !persistAsync || !result.ok) return result
    try {
      await persistAsync(pending.record)
    } catch {
      return {
        ok: false,
        code: 'OFFLINE',
        message: 'Persistence failed. Check the receipt before retrying.',
      }
    }
    return handle(pending.publish)
  }

  function revokeAuthor(actor: SharedActor) {
    if (actor.scene !== scene) return
    for (const [key, peer] of peers)
      if (peer.value.type === actor.type && peer.value.id === actor.id)
        peers.delete(key)
    for (const [token, {owner}] of leases)
      if (owner.type === actor.type && owner.id === actor.id)
        leases.delete(token)
  }

  function snapshot(): SharedSnapshot {
    const {incarnation, revision, state, versions} = data
    return {scene, incarnation, revision, state, versions}
  }

  function executeLocal(
    actor: SharedActor,
    input: SharedIntent,
    base: number,
    requestId: string,
  ) {
    return handle(() => {
      check(valid(requestId), 'INVALID', 'Supply a request ID.')
      const intent = validateIntent(input)
      const binary =
        intent.kind === 'edit' &&
        intent.edits.some((e) => e.upload !== undefined)
      const compact =
        binary && intent.kind === 'edit'
          ? {
              kind: intent.kind,
              edits: intent.edits.map(({uid, source, upload, blobId}) =>
                upload === undefined
                  ? {...(blobId ? {blobId} : {}), uid, source}
                  : {...(blobId ? {blobId} : {}), uid, source, binary: true},
              ),
            }
          : intent
      const source = JSON.stringify([base, compact])
      const signature = binary
        ? 'import-v1:' + geometryId(new TextEncoder().encode(source))
        : source.length > 32768 ||
            (intent.kind === 'edit' &&
              intent.edits.some((e) => /\bmodeling\s*\(/.test(e.source)))
          ? 'sha256:' + geometryId(new TextEncoder().encode(source))
          : source
      const key = JSON.stringify([session(actor), requestId])
      const previous = data.requests[key]
      if (previous) {
        let matches =
          previous.signature === signature || previous.signature === source
        if (binary && intent.kind === 'edit') {
          // Replay skips evaluation, so validate the supplied digest here too.
          if (previous.signature.startsWith('import-v1:')) {
            for (const edit of intent.edits)
              if (edit.upload !== undefined) checkImport(edit)
          } else {
            const legacy = JSON.stringify([
              base,
              {
                kind: intent.kind,
                edits: intent.edits.map(resolveImport),
              },
            ])
            matches =
              previous.signature === legacy ||
              previous.signature ===
                'sha256:' + geometryId(new TextEncoder().encode(legacy))
          }
        }
        check(
          matches,
          'INVALID',
          'Request ID already used for another transaction.',
        )
        return {
          ok: true,
          receipt: data.audit[previous.revision - 1],
          snapshot: snapshot(),
        }
      }
      const prepared = prepare(actor, intent, base)
      const result = confirm(
        actor,
        intent,
        base,
        requestId,
        key,
        signature,
        prepared,
        now(),
        undefined,
      )
      return result.ok
        ? {ok: true, receipt: result.receipt, snapshot: snapshot()}
        : result
    })
  }

  // Encode while the authenticated, read-only transaction owns the state.
  // Only a new byte frame or the usual detached JSON copy may leave it.
  function snapshotReply(
    actor: SharedActor | undefined,
    since: SharedCursor | undefined,
    known: unknown,
  ): SharedResult | Uint8Array {
    let frame: Uint8Array | undefined
    let transportError: unknown
    const reply = handle(() => {
      const result = dispatch(actor, {kind: 'snapshot', since, binary: true})
      if (!result.ok) return result
      try {
        frame = encodeGeometryReply(result, known)
      } catch (error) {
        // Preserve the host's transport-level rejection for malformed cache
        // advertisements, separate from domain and authorization refusals.
        transportError = error
        return {ok: true}
      }
      return frame ? {ok: true} : result
    })
    if (transportError instanceof Error) throw transportError
    if (transportError) throw new Error(String(transportError))
    return frame ?? reply
  }

  function exportCopy<T>(read: () => T) {
    try {
      return read()
    } finally {
      if (!busy) geometry.release()
    }
  }

  return {
    handle: (actor: SharedActor | undefined, request: SharedRequest) =>
      handle(() => dispatch(actor, request)),
    executeLocal,
    handleAsync,
    snapshotReply,
    snapshot: () => exportCopy(() => copyGeometrySnapshot(snapshot())),
    record: () => exportCopy(() => copyRecord(data)),
    revoke,
    revokeAuthor,
  }
}

export function createSharedAuthority(options: Options) {
  const {handle, snapshotReply, record, revoke, revokeAuthor} =
    createAuthority(options)
  return {handle, snapshotReply, record, revoke, revokeAuthor}
}

export type AsyncSharedAuthorityOptions = Omit<Options, 'persist'> & {
  /** Resolve after durable storage. Rejection must leave the prior record intact. */
  persist: (record: AuthorityRecord) => Promise<void>
}

/** One FIFO per scene. Direct reads always return the last published state. */
export function createAsyncSharedAuthority({
  persist,
  ...options
}: AsyncSharedAuthorityOptions) {
  if (typeof persist !== 'function')
    throw new TypeError('Missing persistence adapter.')
  const authority = createAuthority(options, persist)
  let tail = Promise.resolve()
  function enqueue<T>(work: () => T | Promise<T>) {
    const result = tail.then(work)
    tail = result.then(
      () => undefined,
      () => undefined,
    )
    return result
  }
  return {
    record: authority.record,
    snapshot: authority.snapshot,
    handle(
      actor: SharedActor | undefined,
      request: SharedRequest,
    ): Promise<SharedResult> {
      // A queued caller may reuse the wire buffer or change its grant.
      try {
        const input = structuredClone({actor, request})
        return enqueue(() => authority.handleAsync(input.actor, input.request))
      } catch {
        return Promise.resolve({
          ok: false,
          code: 'INVALID',
          message: 'Invalid request.',
        })
      }
    },
    snapshotReply(...args: Parameters<typeof authority.snapshotReply>) {
      const input = structuredClone(args)
      return enqueue(() => authority.snapshotReply(...input))
    },
    revoke(actor: SharedActor) {
      const input = structuredClone(actor)
      return enqueue(() => authority.revoke(input))
    },
    revokeAuthor(actor: SharedActor) {
      const input = structuredClone(actor)
      return enqueue(() => authority.revokeAuthor(input))
    },
  }
}

export type LocalEditAuthorityOptions = Omit<
  Options,
  'ttl' | 'now' | 'notify'
> & {
  actorId: string
  persistAsync?: (record: AuthorityRecord) => Promise<void>
  now?: () => number
}

export function createLocalEditAuthority({
  actorId,
  now = Date.now,
  ...options
}: LocalEditAuthorityOptions) {
  if (!valid(actorId)) throw new Error('Invalid local actor ID.')
  const actor: SharedActor = {
    scene: options.scene,
    type: 'human',
    id: actorId,
    session: 'local',
  }
  const authority = createAuthority({...options, now, ttl: 1})
  const incarnation = authority.snapshot().incarnation
  return {
    snapshot: authority.snapshot,
    record: authority.record,
    receipt: (requestId: string) =>
      authority.handle(actor, {kind: 'receipt', requestId}),
    preview: (edits: SharedEdit[], base: number) =>
      authority.handle(actor, {
        kind: 'preflight',
        intent: {kind: 'edit', edits},
        base,
        incarnation,
      }),
    execute: (intent: SharedIntent, base: number, requestId: string) =>
      authority.executeLocal(actor, intent, base, requestId),
  }
}
