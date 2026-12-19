import type {AuthorityRecord} from '@dreamerbird/workbench/collaboration'
import {projectId} from '../../../packages/workbench/src/scene/collaboration/assetValidation'
import {scanAssetHealth} from '../../../packages/workbench/src/scene/collaboration/assetHealth'
import {boxDocument} from '../../../packages/workbench/src/scene/modeling/document'
import {
  geometryId,
  geometryIds,
  unpackGeometry,
} from '../../../packages/workbench/src/scene/collaboration/geometryAssets'
import {identifyBlock, isTextureKey, isFileKey} from './textureAssets'

type Failure = 'MISSING' | 'DIGEST_MISMATCH' | 'INVALID_BYTES'
type Asset = {entry: {id: string}; modelBytes?: unknown}
type Props = {modelingDocument?: unknown; list?: string}
type Scene = {
  sheetsById?: {Scene?: {staticOverrides?: {byObject?: Record<string, Props>}}}
  libraryAssets?: Asset[]
  assetFailures?: Record<string, Failure>
  assetRepairs?: Record<
    string,
    {action: string; attempt: number; revision?: number}
  >
}
type Source = {modelingDocument: unknown} | Asset | string
type Version = {revision: number; source: Source}
export type Versions = Record<string, Version[]>
type Read = (hash: string) => Uint8Array | undefined

// Index by stable UID, never by an editable object name. Versions contain
// packed references only, and never enter a network snapshot or a project copy.
function bindings(state: Scene) {
  const result = new Map<string, {source: Source; set(value: unknown): void}>()
  const objects = state?.sheetsById?.Scene?.staticOverrides?.byObject
  const entries: {key: string; procedural?: {uid?: string}}[] = JSON.parse(
    objects?.Placements?.list || '[]',
  )
  for (const {key, procedural} of entries) {
    const props = objects?.[key]
    if (!procedural?.uid || !props?.modelingDocument) continue
    result.set('geometry-' + procedural.uid, {
      source: {modelingDocument: props.modelingDocument},
      set(value) {
        props.modelingDocument = value
      },
    })
  }
  for (const asset of Array.isArray(state?.libraryAssets)
    ? state.libraryAssets
    : []) {
    if (!projectId.test(asset?.entry?.id)) continue
    result.set(asset.entry.id, {
      source: asset,
      set(value) {
        asset.modelBytes = value
      },
    })
  }
  return result
}

function failed(hash: string, bytes?: Uint8Array): Failure | undefined {
  if (bytes == null) return 'MISSING'
  if (!(bytes instanceof Uint8Array)) return 'INVALID_BYTES'
  if (geometryId(bytes) !== hash.slice(-64)) return 'DIGEST_MISMATCH'
  if (isTextureKey(hash) || isFileKey(hash)) {
    try {
      if (identifyBlock(hash, bytes).id !== hash) return 'INVALID_BYTES'
    } catch {
      return 'INVALID_BYTES'
    }
  }
}

export function recoveryKeys(versions: Versions) {
  const keys = new Set(geometryIds(versions))
  for (const id of Object.keys(versions))
    if (isTextureKey(id) || isFileKey(id)) keys.add(id)
  return keys
}

export function assetRecovery() {
  let versions: Versions = {}
  const isolated = new Map<string, Source>()
  type Step = AuthorityRecord['histories'][string]['undo'][number]
  const history = new Map<number, Step>()
  let primary: Read = () => undefined
  let mirror: Read = () => undefined
  const cache = new Map<string, Uint8Array>()
  let issues = new Set<string>()
  const check = (state: unknown) =>
    new Set(scanAssetHealth(state).map((issue) => issue.id))
  let repairs: Scene['assetRepairs']
  function read(id: string, action: string) {
    const bytes =
      action === 'retry'
        ? primary(id)
        : action === 'cache'
          ? cache.get(id)
          : action === 'backup' || action === 'history'
            ? mirror(id)
            : undefined
    return failed(id, bytes) ? undefined : bytes
  }
  function recover(id: string, action: string, revision?: number) {
    if (!Object.hasOwn(versions, id)) return
    const rows = versions[id]
    const version =
      action === 'history' && revision !== undefined
        ? rows.find((row) => row.revision === revision)
        : rows[action === 'history' && rows.length > 1 ? 1 : 0]
    if (!version) return
    const {source} = version
    if (typeof source === 'string')
      return source === id && read(id, action) ? id : undefined
    try {
      const restored = unpackGeometry(source, (hash) => {
        const bytes = read(hash, action)
        if (!bytes) throw new Error('Asset source unavailable')
        return bytes
      })
      return 'modelingDocument' in restored
        ? restored.modelingDocument
        : restored
    } catch {
      return
    }
  }
  return {
    recover,
    assertExportable() {
      if (history.size) throw new Error('Cannot export damaged history')
      if (issues.size)
        throw new Error(
          'Cannot export damaged assets: ' + [...issues].join(', '),
        )
    },
    opened(state: unknown) {
      issues = check(state)
    },
    connect(get: Read, backup: Read, saved?: Versions) {
      primary = get
      mirror = backup
      versions = saved ?? {}
    },
    // Only replace the affected field in a private, transient view. The
    // original reference and every surviving block remain pinned on disk.
    isolate(record: AuthorityRecord, bad: Map<string, Failure>) {
      const scene = record.state as Scene
      repairs = scene?.assetRepairs
      if (!bad.size) return
      for (const [id, binding] of bindings(scene)) {
        const hash = geometryIds(binding.source).find((hash) => bad.has(hash))
        if (!hash) continue
        const source = structuredClone(binding.source)
        isolated.set(id, source)
        if (!Object.hasOwn(versions, id))
          versions[id] = [{revision: record.revision, source}]
        ;(scene.assetFailures ??= {})[id] = bad.get(hash)!
        binding.set(id.startsWith('geometry-') ? boxDocument : '')
      }
    },
    isolateHistory(
      record: AuthorityRecord,
      bad: ReadonlySet<string>,
      textureBlocks: string[] = Object.keys(versions).filter(
        (id) => isFileKey(id) || isTextureKey(id),
      ),
    ) {
      if (!bad.size) return
      for (const stacks of Object.values(record.histories)) {
        for (const stack of [stacks.undo, stacks.redo]) {
          stack.forEach((step, i) => {
            if (!geometryIds(step).some((hash) => bad.has(hash))) return
            if (history.has(step.revision))
              throw new Error('Duplicate history revision')
            history.set(step.revision, step)
            stack[i] = {
              revision: step.revision,
              edits: [],
              inverse: [],
              quarantined: true,
              retainedBlocks: textureBlocks,
            }
          })
        }
      }
    },
    unavailable(record: AuthorityRecord, hash: string, bytes?: Uint8Array) {
      const scene = record.state as Scene
      if (!Object.hasOwn(versions, hash))
        versions[hash] = [{revision: record.revision, source: hash}]
      ;(scene.assetFailures ??= {})[hash] =
        failed(hash, bytes) ?? 'INVALID_BYTES'
    },
    // Re-read at commit. A preflight, failed edit or stale lease cannot
    // publish a repaired registration.
    texture(record: AuthorityRecord, id: string) {
      const state = record.state as Scene
      const repair = state?.assetRepairs?.[id]
      if (!repair || repair.attempt === repairs?.[id]?.attempt) return
      if (recover(id, repair.action, repair.revision) === id)
        return read(id, repair.action)
    },
    prepare(
      packed: AuthorityRecord,
      textures: Iterable<string>,
      expanded: unknown,
    ) {
      const observed = check(expanded)
      for (const id of observed)
        if (!issues.has(id)) throw new Error('Newly damaged asset: ' + id)
      const scene = packed.state as Scene
      const live = bindings(scene)
      const pinned = new Set<string>()
      const pending = new Map<string, Source>()
      const retained = new Set<number>()
      for (const stacks of Object.values(packed.histories)) {
        for (const stack of [stacks.undo, stacks.redo]) {
          stack.forEach((step, i) => {
            if (!step.quarantined) return
            const original = history.get(step.revision)
            if (!original) throw new Error('Unrecognized history boundary')
            stack[i] = original
            retained.add(step.revision)
            for (const hash of geometryIds(original)) pinned.add(hash)
          })
        }
      }
      for (const [id, original] of isolated) {
        if (typeof original === 'string') continue
        if (!scene.assetFailures?.[id]) {
          // A missing marker alone is never proof of repair. Geometry may
          // legitimately recover to the same box only via an explicit attempt.
          if (
            id.startsWith('geometry-') &&
            !scene.assetRepairs?.[id] &&
            live.get(id)?.source &&
            JSON.stringify(live.get(id)?.source) ===
              JSON.stringify({modelingDocument: boxDocument})
          )
            throw new Error('Cannot save a placeholder as repaired geometry')
          continue
        }
        const binding = live.get(id)
        if (!binding) throw new Error('Cannot discard quarantined asset')
        const document = 'modelingDocument' in original
        const source = binding.source
        if (
          typeof source === 'string' ||
          ('modelingDocument' in source
            ? source.modelingDocument !== boxDocument
            : source.modelBytes !== '')
        )
          throw new Error('Repair asset before changing its contents')
        binding.set(document ? original.modelingDocument : original.modelBytes)
        binding.source = original
        pending.set(id, original)
        for (const hash of geometryIds(original)) pinned.add(hash)
      }
      // Failure signals describe this open, never the durable project.
      if (scene?.assetFailures) delete scene.assetFailures
      const next: Versions = Object.create(null)
      function remember(id: string, source: Source) {
        const rows = Object.hasOwn(versions, id) ? versions[id] : []
        next[id] =
          rows.length &&
          JSON.stringify(rows[0].source) === JSON.stringify(source)
            ? rows
            : [{revision: packed.revision, source}, ...rows.slice(0, 7)]
      }
      for (const [id, {source}] of live) {
        // Never advance the last good version with a placeholder or damaged payload.
        if (observed.has(id)) {
          if (Object.hasOwn(versions, id)) next[id] = versions[id]
          continue
        }
        remember(id, source)
      }
      for (const id of textures) remember(id, id)
      const keys = recoveryKeys(next)
      for (const id of geometryIds(packed.histories)) keys.add(id)
      return {
        pinned,
        keys,
        versions: next,
        commit(blocks: Map<string, Uint8Array>) {
          for (const revision of history.keys())
            if (!retained.has(revision)) history.delete(revision)
          issues = observed
          versions = next
          repairs = scene?.assetRepairs
          isolated.clear()
          for (const pair of pending) isolated.set(...pair)
          for (const key of cache.keys()) if (!keys.has(key)) cache.delete(key)
          for (const [hash, bytes] of blocks)
            if (keys.has(hash)) cache.set(hash, bytes)
        },
      }
    },
    close() {
      cache.clear()
      issues.clear()
      history.clear()
      isolated.clear()
      versions = {}
      primary = mirror = () => undefined
    },
  }
}
export type Recovery = ReturnType<typeof assetRecovery>
