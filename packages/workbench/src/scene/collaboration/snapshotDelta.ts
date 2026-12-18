import {packGeometry, expandedSceneBytes} from './geometryAssets'
import type {
  ResourceStamp,
  SharedCursor,
  SharedDelta,
  SharedSnapshot,
} from './shared'

const maxRevisions = 128
const maxIndexBytes = 4 * 1024 * 1024
const maxDeltaBytes = 1024 * 1024
const encoder = new TextEncoder()

type Fields = Record<string, unknown>
type Objects = SharedDelta['put']
type Entry = {objects: string[]; resources: string[]; bytes: number}

function record(value: unknown): Fields | undefined {
  if (value === null || typeof value !== 'object') return
  const proto = Object.getPrototypeOf(value)
  if (proto !== Object.prototype && proto !== null) return
  return value as Fields
}

function validKey(key: unknown): key is string {
  return (
    typeof key === 'string' &&
    key.length > 0 &&
    !['__proto__', 'constructor', 'prototype'].includes(key)
  )
}

export function validRevision(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

export function validCursor(value: unknown): value is SharedCursor {
  const cursor = record(value)
  return !!(
    cursor &&
    [cursor.scene, cursor.incarnation].every(
      (name) => typeof name === 'string' && name.trim() && name.length <= 256,
    ) &&
    validRevision(cursor.revision)
  )
}

function validStamp(
  value: unknown,
  revision: number,
  base: number,
): value is ResourceStamp {
  const stamp = record(value)
  return !!(
    stamp &&
    validRevision(stamp.generation) &&
    stamp.generation > 0 &&
    validRevision(stamp.revision) &&
    stamp.revision > base &&
    stamp.revision <= revision
  )
}

export function validSnapshot(value: unknown): value is SharedSnapshot {
  if (!validCursor(value) || !Object.hasOwn(value, 'state')) return false
  const stamps = record((value as SharedSnapshot).versions)
  return (
    !!stamps &&
    Object.entries(stamps).every(
      ([key, stamp]) => validKey(key) && validStamp(stamp, value.revision, -1),
    )
  )
}

function path(state: unknown) {
  const root = record(state)
  const sheets = record(root?.sheetsById)
  const scene = record(sheets?.Scene)
  const overrides = record(scene?.staticOverrides)
  const objects = record(overrides?.byObject)
  return root && sheets && scene && overrides && objects
    ? {root, sheets, scene, overrides, objects}
    : undefined
}

function equalOtherFields(a: Fields, b: Fields, except: string) {
  if (a === b) return true
  return (
    Object.keys(a).length === Object.keys(b).length &&
    Object.keys(a).every(
      (key) => key === except || (Object.hasOwn(b, key) && a[key] === b[key]),
    )
  )
}

function bytes(value: unknown) {
  return encoder.encode(JSON.stringify(value)).byteLength
}

function deltaChecksum({put, remove, versions}: SharedDelta) {
  const stamps = Object.keys(versions)
    .sort()
    .map((key) => {
      const {generation, revision} = versions[key]
      return [key, generation, revision]
    })
  const manifest = JSON.stringify([
    Object.keys(put).sort(),
    [...remove].sort(),
    stamps,
  ])
  let hash = 0x811c9dc5
  for (const byte of encoder.encode(manifest))
    hash = Math.imul(hash ^ byte, 0x01000193)
  return (hash >>> 0).toString(16).padStart(8, '0')
}

export function createSnapshotDeltaCache() {
  const entries = new Map<number, Entry>()
  let indexBytes = 0
  function clear() {
    entries.clear()
    indexBytes = 0
  }

  return {
    clear,
    append(before: SharedSnapshot, after: SharedSnapshot, resources: string[]) {
      const oldPath = path(before.state)
      const newPath = path(after.state)
      if (
        !oldPath ||
        !newPath ||
        !equalOtherFields(oldPath.root, newPath.root, 'sheetsById') ||
        !equalOtherFields(oldPath.sheets, newPath.sheets, 'Scene') ||
        !equalOtherFields(oldPath.scene, newPath.scene, 'staticOverrides') ||
        !equalOtherFields(oldPath.overrides, newPath.overrides, 'byObject')
      ) {
        clear()
        return
      }
      const {objects: previous} = oldPath
      const {objects: next} = newPath
      const objects = Object.keys(next).filter(
        (key) => !Object.hasOwn(previous, key) || next[key] !== previous[key],
      )
      for (const key of Object.keys(previous)) {
        if (!Object.hasOwn(next, key)) objects.push(key)
      }
      const size = bytes([objects, resources])
      if (size > maxIndexBytes) {
        clear()
        return
      }
      entries.set(after.revision, {
        objects,
        resources: [...resources],
        bytes: size,
      })
      indexBytes += size
      while (entries.size > maxRevisions || indexBytes > maxIndexBytes) {
        const oldest = entries.keys().next().value!
        indexBytes -= entries.get(oldest)!.bytes
        entries.delete(oldest)
      }
    },

    read(
      since: SharedCursor,
      snapshot: SharedSnapshot,
      binary = false,
    ): SharedDelta | undefined {
      const {scene, incarnation, revision} = snapshot
      const base = since.revision
      if (
        since.scene !== scene ||
        since.incarnation !== incarnation ||
        base > revision ||
        revision - base > maxRevisions
      )
        return
      const objectKeys = new Set<string>()
      const resources = new Set<string>()
      let size = 0
      for (let step = base + 1; step <= revision; step++) {
        const entry = entries.get(step)
        if (!entry) return
        size += entry.bytes
        if (size > maxDeltaBytes) return
        for (const key of entry.objects) objectKeys.add(key)
        for (const key of entry.resources) resources.add(key)
      }
      const objects = path(snapshot.state)?.objects
      if (objectKeys.size && !objects) return
      const put: Objects = Object.create(null)
      const remove: string[] = []
      const versions: SharedDelta['versions'] = Object.create(null)
      for (const key of objectKeys) {
        if (!validKey(key)) return
        if (objects && Object.hasOwn(objects, key)) {
          const value = record(objects[key])
          if (!value) return
          if (!binary) size += expandedSceneBytes(value)
          if (size > maxDeltaBytes) return
          put[key] = value
        } else remove.push(key)
      }
      for (const key of resources) {
        if (!validKey(key) || !Object.hasOwn(snapshot.versions, key)) return
        versions[key] = snapshot.versions[key]
      }
      const delta: SharedDelta = {
        scene,
        incarnation,
        base,
        revision,
        put,
        remove,
        versions,
      }
      if (base !== revision) {
        if ((!Object.keys(put).length && !remove.length) || !resources.size)
          return
        delta.checksum = deltaChecksum(delta)
      }
      const reply = {ok: true, delta}
      // Check the negotiated manifest before touching legacy document
      // getters. A small inline reply can still fit when references do not.
      if (
        binary &&
        bytes(
          packGeometry(
            reply,
            () => {},
            () => true,
          ),
        ) <= maxDeltaBytes
      )
        return delta
      if (expandedSceneBytes(reply) <= maxDeltaBytes) return delta
      return undefined
    },
  }
}

export function applySnapshotDelta(
  snapshot: SharedSnapshot,
  value: unknown,
): SharedSnapshot | undefined {
  if (!validCursor(value)) return
  const delta = value as SharedDelta
  const {scene, incarnation, revision, base, put, remove, versions, checksum} =
    delta
  const changes = record(put)
  const stamps = record(versions)
  if (
    scene !== snapshot.scene ||
    incarnation !== snapshot.incarnation ||
    base !== snapshot.revision ||
    revision < base ||
    !changes ||
    !stamps ||
    !Array.isArray(remove)
  )
    return
  const puts = Object.entries(changes)
  const writes = Object.entries(stamps)
  const removals = new Set(remove)
  if (removals.size !== remove.length) return
  if (
    !puts.every(
      ([key, fields]) => validKey(key) && record(fields) && !removals.has(key),
    ) ||
    !remove.every(validKey)
  )
    return
  if (revision === base)
    return puts.length || remove.length || writes.length ? undefined : snapshot
  if ((!puts.length && !remove.length) || !writes.length) return
  let latest = base
  for (const [key, value] of writes) {
    if (
      !validKey(key) ||
      !validStamp(value, revision, base) ||
      value.generation < (snapshot.versions[key]?.generation ?? 1)
    )
      return
    latest = Math.max(latest, value.revision)
  }
  if (latest !== revision || !checksum || checksum !== deltaChecksum(delta))
    return
  const next = {
    ...snapshot,
    revision,
    versions: {...snapshot.versions, ...versions},
  }
  const state = path(snapshot.state)
  if (!state) return
  const objects = {...state.objects, ...put}
  for (const key of remove) delete objects[key]
  return {
    ...next,
    state: {
      ...state.root,
      sheetsById: {
        ...state.sheets,
        Scene: {
          ...state.scene,
          staticOverrides: {...state.overrides, byObject: objects},
        },
      },
    },
  }
}
