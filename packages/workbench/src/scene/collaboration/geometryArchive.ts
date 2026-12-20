import {compactHistory, packHistoryDocuments} from './historyDocuments'
import {scanAssetHealth} from './assetHealth'
import {maxScriptLength, parseScenePipe} from '../agent/pipe/parser'
import type {AuthorityRecord} from './authority'
import {
  geometryId,
  geometryIds,
  maxSceneBytes,
  packGeometry,
  packHistorySource,
  createGeometryDecoder,
  verifyGeometryBlock,
  type VerifiedBlock,
} from './geometryAssets'
import {validSnapshot} from './snapshotDelta'

const utf8 = new TextEncoder()
const version = 'dreambird-project-v1'
const headerSize = 68 // uint32 BE manifest length and 64 ASCII hex digits of SHA-256

function check(condition: unknown): asserts condition {
  if (!condition) throw new Error('Invalid DreamBird project archive')
}

// Keep history encoding out of the network and the public Pipe grammar.
// The document wrapper lets geometryIds traverse the same reference format.
export function packAuthorityGeometry<T extends AuthorityRecord>(
  record: T,
  put: (id: string, bytes: Uint8Array) => void,
): T {
  const seen = new Set<string>()
  const store = (id: string, bytes: Uint8Array) => {
    if (seen.has(id)) return
    put(id, bytes)
    seen.add(id)
  }
  const result = packGeometry(packHistoryDocuments(record, store), store)
  const histories = Object.entries(result.histories).map(([id, history]) => {
    const steps = (stack: typeof history.undo) =>
      stack.map((step) => {
        const edits = (commands: typeof step.edits) =>
          commands.map((command) => {
            if (command.source.length <= 512) return command
            return {
              ...command,
              source: {document: packHistorySource(command.source, store)},
            }
          })
        return {...step, edits: edits(step.edits), inverse: edits(step.inverse)}
      })
    return [
      id,
      {...history, undo: steps(history.undo), redo: steps(history.redo)},
    ]
  })
  return {...result, histories: Object.fromEntries(histories)}
}

// Trusted persistence only. History is not part of the 128 MiB network snapshot.
// Decode steps separately so accumulating undo entries cannot make a valid scene
// impossible to reopen. The normal network decoder retains its aggregate limit.
export function restoreAuthorityGeometry<T extends AuthorityRecord>(
  packed: T,
  get: (id: string) => Uint8Array,
): T {
  const {histories, ...current} = packed
  // Undo and redo often share almost all blocks with the live document.
  // Keep verification local to this restore, never across project opens.
  const decoder = createGeometryDecoder()
  const verified = new Map<string, VerifiedBlock>()
  let bytes = 0
  function read(id: string) {
    const previous = verified.get(id)
    if (previous) return previous
    const block = verifyGeometryBlock(id, get(id))
    if (verified.size < 1024 && bytes + block.length <= maxSceneBytes) {
      verified.set(id, block)
      bytes += block.length
    }
    return block
  }
  const record = decoder.decode(current, read)
  check(validSnapshot(record))
  check(Array.isArray(record.audit) && record.audit.length === record.revision)
  check(record.audit.every((item, i) => item.revision === i + 1))
  check(record.requests && typeof record.requests === 'object')
  for (const request of Object.values(record.requests)) {
    check(
      Number.isSafeInteger(request.revision) &&
        request.revision > 0 &&
        request.revision <= record.revision &&
        typeof request.signature === 'string',
    )
  }
  check(histories && typeof histories === 'object' && !Array.isArray(histories))
  const restored = Object.entries(histories).map(([id, history]) => {
    const steps = (stack: typeof history.undo) =>
      stack.map((entry) => {
        const step = decoder.decode(entry, read)
        const edits = (commands: typeof step.edits) =>
          commands.map((command) => {
            const source: unknown = command.source
            if (typeof source === 'string') return command
            check(
              source &&
                typeof source === 'object' &&
                'document' in source &&
                typeof source.document === 'string',
            )
            return {...command, source: source.document}
          })
        return {...step, edits: edits(step.edits), inverse: edits(step.inverse)}
      })
    return [
      id,
      {...history, undo: steps(history.undo), redo: steps(history.redo)},
    ]
  })
  return compactHistory({
    ...record,
    histories: Object.fromEntries(restored),
  } as T)
}

// Only content-addressed textures and file properties have archive blocks. Other host-defined
// material IDs remain external. Receipts and version keys are not live bindings.
export function projectTextureIds(record: AuthorityRecord) {
  const ids = new Set<string>()
  function add(value: unknown, file = false) {
    if (file && typeof value === 'string' && /^file-[0-9a-f]{64}$/.test(value))
      ids.add(value)
    if (typeof value === 'string' && /^texture-[0-9a-f]{64}$/.test(value))
      ids.add(value)
  }
  const textureField = (key: string) =>
    key === 'textureId' || key.endsWith('MapBlobId') || key === 'mapBlobId'
  const pending = [record.state]
  while (pending.length) {
    const value = pending.pop()
    if (!value || typeof value !== 'object') continue
    if ('type' in value && value.type === 'image' && 'id' in value)
      add(value.id)
    if ('type' in value && value.type === 'file' && 'id' in value)
      add(value.id, true)
    for (const key of Object.keys(value)) {
      const child = (value as Record<string, unknown>)[key]
      if (typeof child === 'string' && textureField(key)) add(child)
      else if (child && typeof child === 'object') pending.push(child)
    }
  }
  for (const history of Object.values(record.histories)) {
    for (const step of [...history.undo, ...history.redo]) {
      if (step.quarantined) {
        for (const id of step.retainedBlocks ?? []) add(id, true)
        continue
      }
      for (const {source} of [...step.edits, ...step.inverse]) {
        // Parse escaped Pipe literals as the editor does.
        if (
          source.length <= maxScriptLength &&
          (source.includes('texture') || source.includes('property'))
        ) {
          for (const call of parseScenePipe(source)) {
            if (call.text === 'texture') add(call.args[1])
            if (call.text === 'property') {
              const [action] = call.args
              if (action === 'set' || action === 'make_static')
                add(call.args[2], true)
              else if (action === 'key') add(call.args[3], true)
              else if (action === 'add_key' || action === 'paste_key')
                add(call.args[4], true)
            }
          }
        }
      }
    }
  }
  // Placements.list is serialized JSON, while native texture keyframes
  // store their property name in the track index, separate from the values.
  // Inspect only these schemas, never arbitrary strings or object labels.
  type Tracks = {
    trackIdByPropPath?: Record<string, string>
    trackData?: Record<
      string,
      {keyframes?: {byId?: Record<string, {value?: unknown}>}}
    >
  }
  type Sheet = {
    staticOverrides?: {byObject?: {Placements?: {list?: unknown}}}
    sequence?: {tracksByObject?: Record<string, Tracks>}
  }
  const project = record.state as {sheetsById?: Record<string, Sheet>}
  for (const sheet of Object.values(project?.sheetsById ?? {})) {
    const list = sheet?.staticOverrides?.byObject?.Placements?.list
    if (typeof list === 'string' && list) {
      const entries: unknown = JSON.parse(list)
      check(Array.isArray(entries))
      for (const entry of entries) add(entry?.textureId)
    }
    for (const tracks of Object.values(sheet?.sequence?.tracksByObject ?? {})) {
      for (const [path, id] of Object.entries(
        tracks?.trackIdByPropPath ?? {},
      )) {
        const keys: unknown = JSON.parse(path)
        check(Array.isArray(keys))
        const field: unknown = keys[keys.length - 1]
        if (typeof field !== 'string' || !textureField(field)) continue
        const frames = tracks.trackData?.[id]?.keyframes?.byId
        check(frames && typeof frames === 'object')
        for (const frame of Object.values(frames)) add(frame?.value)
      }
    }
  }
  return ids
}

/** Back up one complete, authorized, expanded JSON authority record. */
export function exportProjectArchive(
  record: AuthorityRecord,
  readTexture?: (id: string) => Uint8Array,
): Uint8Array {
  check(validSnapshot(record))
  for (const history of Object.values(record.histories))
    if ([...history.undo, ...history.redo].some((step) => step.quarantined))
      throw new Error('Cannot export damaged history')
  const issues = scanAssetHealth(record.state)
  if (issues.length)
    throw new Error(
      'Cannot export damaged assets: ' +
        issues.map((issue) => issue.id).join(', '),
    )
  const blocks = new Map<string, Uint8Array>()
  const packed = packAuthorityGeometry(record, (id, bytes) =>
    blocks.set(id, bytes),
  )
  const ids = geometryIds(packed)
  // A digest supplied by the caller is never an authorization to read a block.
  check(ids.length === blocks.size && ids.every((id) => blocks.has(id)))
  const textures = [...projectTextureIds(record)]
  for (const id of textures) {
    const bytes = readTexture?.(id)
    check(
      bytes &&
        bytes.length <= 4 * 1024 * 1024 &&
        bytes.length > 0 &&
        geometryId(bytes) === id.slice(-64),
    )
    blocks.set(id, bytes)
  }
  ids.push(...textures)
  const manifest = utf8.encode(
    JSON.stringify({
      format: textures.length ? 'dreambird-project-v2' : version,
      ...(textures.length && {textures}),
      record: packed,
      lengths: ids.map((id) => blocks.get(id)!.length),
    }),
  )
  check(manifest.length <= maxSceneBytes)
  let offset = headerSize + manifest.length
  const total = ids.reduce(
    (length, id) => length + blocks.get(id)!.length,
    offset,
  )
  const output = new Uint8Array(total)
  new DataView(output.buffer).setUint32(0, manifest.length)
  output.set(utf8.encode(geometryId(manifest)), 4)
  output.set(manifest, headerSize)
  for (const id of ids) {
    const block = blocks.get(id)!
    output.set(block, offset)
    offset += block.length
  }
  return output
}

/** Restore a trusted backup, never a user-provided grant or a shared edit. */
export function importProjectArchive(
  bytes: Uint8Array,
  texturesOut?: Map<string, Uint8Array>,
): AuthorityRecord {
  check(bytes.length >= headerSize)
  const length = new DataView(bytes.buffer, bytes.byteOffset, 4).getUint32(0)
  let offset = headerSize + length
  check(length <= maxSceneBytes && offset <= bytes.length)
  const manifest = bytes.subarray(headerSize, offset)
  const decoder = new TextDecoder('utf-8', {fatal: true})
  check(geometryId(manifest) === decoder.decode(bytes.subarray(4, headerSize)))
  const {
    format,
    record,
    lengths,
    textures = [],
  } = JSON.parse(decoder.decode(manifest))
  check(Array.isArray(lengths) && Array.isArray(textures))
  check(
    format === 'dreambird-project-v2' ||
      (format === version && textures.length === 0),
  )
  const ids = geometryIds(record)
  ids.push(...textures)
  check(ids.length === lengths.length)
  const blocks = new Map<string, Uint8Array>()
  for (const [index, id] of ids.entries()) {
    const size = lengths[index]
    check(
      Number.isSafeInteger(size) && size > 0 && offset + size <= bytes.length,
    )
    blocks.set(id, bytes.subarray(offset, offset + size))
    offset += size
  }
  check(offset === bytes.length)
  const restored = restoreAuthorityGeometry(record, (id) => blocks.get(id)!)
  // Legacy v1 archives contained external references only. A restoring
  // store still has to resolve them in its own authorized project.
  if (format === version) return restored
  const live = [...projectTextureIds(restored)]
  check(live.length === textures.length)
  for (const [index, id] of live.entries()) {
    const block = blocks.get(id)
    check(
      textures[index] === id &&
        block &&
        block.length <= 4 * 1024 * 1024 &&
        geometryId(block) === id.slice(-64),
    )
  }
  // Copy just the retained blocks, without pinning the whole input archive.
  for (const id of live) texturesOut?.set(id, new Uint8Array(blocks.get(id)!))
  return restored
}
