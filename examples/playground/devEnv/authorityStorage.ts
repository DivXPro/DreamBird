import {
  existsSync,
  mkdirSync,
  openSync,
  fsyncSync,
  closeSync,
  readFileSync,
  readdirSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import type {Recovery, Versions} from '../src/assetRecovery'
import {isTextureKey, isFileKey} from '../src/textureAssets'
import {resolve} from 'node:path'
import {createHash} from 'node:crypto'
import {
  geometryId,
  geometryIds,
} from '../../../packages/workbench/src/scene/collaboration/geometryAssets'
import {
  importProjectArchive,
  packAuthorityGeometry,
  restoreAuthorityGeometry,
} from '../../../packages/workbench/src/scene/collaboration/geometryArchive'
import type {AuthorityRecord} from '../../../packages/workbench/src/scene/collaboration/authority'

const digest = (text: string) => createHash('sha256').update(text).digest('hex')
const format = 'dreambird-authority-v1'
const blockName = /^[0-9a-f]{64}$/

// The manifest must never become visible before all referenced blocks are
// readable. Remove partial writes even when a quota error interrupts staging.
export function replace(path: string, value: string | Uint8Array) {
  const next = path + '.next'
  // Only one writer owns this directory. A prior process may have exited
  // after flushing the staging file but before renaming it.
  try {
    unlinkSync(next)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
  const fd = openSync(next, 'wx', 0o600)
  try {
    try {
      writeFileSync(fd, value)
      fsyncSync(fd)
    } finally {
      closeSync(fd)
    }
    renameSync(next, path)
  } catch (error) {
    try {
      unlinkSync(next)
    } catch {
      // Preserve the original storage error.
    }
    throw error
  }
}

// One synchronous authority per file. Each project owns a separate block
// directory. A staged edit or delta only holds expanded values in memory.
export function authorityStorage<T extends AuthorityRecord>(
  file: string,
  recovery?: Recovery,
) {
  let mirror = ''
  function connect(incarnation: string, versions?: Versions) {
    mirror = file + '.recovery-' + digest(incarnation)
    function block(folder: string, id: string) {
      if (!blockName.test(id) && !isTextureKey(id) && !isFileKey(id)) return
      const path = resolve(folder, id)
      if (existsSync(path)) return new Uint8Array(readFileSync(path))
    }
    recovery?.connect(
      (id) =>
        block(
          blockName.test(id)
            ? directory
            : file + '.textures-' + digest(incarnation),
          id,
        ),
      (id) => block(mirror, id),
      versions,
    )
  }
  const directory = file + '.geometry'
  let expected: string | undefined
  function store(
    id: string,
    bytes: Uint8Array,
    folder = directory,
    replaced?: Map<string, Uint8Array>,
  ) {
    const path = resolve(folder, id)
    if (existsSync(path)) {
      const previous = readFileSync(path)
      if (previous.equals(bytes)) return
      replaced?.set(path, new Uint8Array(previous))
    }
    mkdirSync(folder, {recursive: true, mode: 0o700})
    replace(path, bytes)
  }

  function read(
    backup?: Uint8Array,
    textures?: Map<string, Uint8Array>,
  ): T | undefined {
    if (!existsSync(file)) return
    const text = readFileSync(file, 'utf8')
    const saved = JSON.parse(text)
    let packed: T = saved
    if (Object.hasOwn(saved, 'format')) {
      if (
        saved.format !== format ||
        digest(JSON.stringify(saved.record)) !== saved.checksum
      )
        throw new Error('Invalid authority manifest')
      if (
        saved.assetVersions &&
        digest(JSON.stringify(saved.assetVersions)) !== saved.assetChecksum
      )
        throw new Error('Invalid asset recovery manifest')
      packed = saved.record
    }
    // Repair only blocks referenced by the current manifest. Never roll back
    // newer receipts, permissions or fencing state to the backup's revision.
    const recovered = new Map<string, Uint8Array>()
    const backupTextures = new Map<string, Uint8Array>()
    if (backup) {
      const original = importProjectArchive(backup, backupTextures)
      if (
        original.scene !== packed.scene ||
        original.incarnation !== packed.incarnation
      )
        throw new Error('Backup belongs to another project')
      packAuthorityGeometry(original, (id, bytes) => recovered.set(id, bytes))
    }
    const repairs = new Map<string, Uint8Array>()
    if (recovery) {
      connect(packed.incarnation, saved.assetVersions)
      const bad = new Map<string, 'MISSING' | 'DIGEST_MISMATCH'>()
      for (const id of geometryIds(packed)) {
        const path = resolve(directory, id)
        if (
          !existsSync(path) ||
          geometryId(new Uint8Array(readFileSync(path))) !== id
        ) {
          const bytes = recovered.get(id)
          if (bytes) repairs.set(id, bytes)
          else bad.set(id, existsSync(path) ? 'DIGEST_MISMATCH' : 'MISSING')
        }
      }
      recovery.isolate(packed, bad)
      const missing = new Set<string>()
      for (const id of geometryIds(packed.histories)) {
        if (!bad.has(id)) continue
        const path = resolve(mirror, id)
        if (
          !existsSync(path) ||
          geometryId(new Uint8Array(readFileSync(path))) !== id
        )
          missing.add(id)
      }
      recovery.isolateHistory(packed, missing)
    }
    const record = restoreAuthorityGeometry(packed, (id) => {
      const path = resolve(directory, id)
      if (existsSync(path)) {
        const data = readFileSync(path)
        const bytes = new Uint8Array(data.buffer, data.byteOffset, data.length)
        if (geometryId(bytes) === id) return bytes
      }
      const bytes = recovered.get(id)
      if (!bytes && recovery && existsSync(resolve(mirror, id)))
        return new Uint8Array(readFileSync(resolve(mirror, id)))
      if (!bytes)
        throw new Error('Corrupt geometry block or missing file: ' + id)
      repairs.set(id, bytes)
      return bytes
    })
    for (const [id, bytes] of repairs) store(id, bytes)
    for (const [id, bytes] of backupTextures) textures?.set(id, bytes)
    recovery?.opened(record.state)
    expected = digest(text)
    return record
  }

  function write(
    record: T,
    textures = new Map<string, Uint8Array>(),
    textureIds: Iterable<string> = textures.keys(),
  ) {
    if (
      (existsSync(file) ? digest(readFileSync(file, 'utf8')) : undefined) !==
      expected
    )
      throw new Error('Authority manifest changed on disk')
    const live = new Set<string>()
    const created: string[] = []
    const replaced = new Map<string, Uint8Array>()
    if (recovery && !mirror) connect(record.incarnation)
    const blocks = new Map(textures)
    let retained: Set<string> | undefined
    try {
      const encoded = packAuthorityGeometry(record, (id, bytes) => {
        if (recovery) blocks.set(id, bytes)
        const path = resolve(directory, id)
        const existed = existsSync(path)
        store(id, bytes, directory, replaced)
        if (!existed) created.push(path)
        live.add(id)
      })
      const packed = recovery ? structuredClone(encoded) : encoded
      const staged = recovery?.prepare(packed, textureIds, record.state)
      if (staged) {
        for (const id of staged.pinned) live.add(id)
        retained = staged.keys
        for (const id of retained) {
          const bytes = blocks.get(id)
          if (!bytes) continue
          const path = resolve(mirror, id)
          const existed = existsSync(path)
          store(id, bytes, mirror, replaced)
          if (!existed) created.push(path)
        }
      }
      if (geometryIds(packed).some((id) => !live.has(id)))
        throw new Error('Unresolved geometry reference')
      const checksum = digest(JSON.stringify(packed))
      const text = JSON.stringify({
        format,
        checksum,
        record: packed,
        ...(staged && {
          assetVersions: staged.versions,
          assetChecksum: digest(JSON.stringify(staged.versions)),
        }),
      })
      const next = digest(text)
      replace(file, text)
      expected = next
      staged?.commit(blocks)
    } catch (error) {
      for (const [path, bytes] of replaced) {
        try {
          replace(path, bytes)
        } catch (failure) {
          console.warn('Geometry repair rollback failed', failure)
        }
      }
      for (const path of created) {
        try {
          unlinkSync(path)
        } catch (cleanupError) {
          console.warn(
            'Geometry rollback deferred until next save',
            cleanupError,
          )
        }
      }
      throw error
    }
    // The rename is the commit point. Orphan cleanup is retryable and must
    // never cause an acknowledged disk commit to look like a failed request.
    try {
      if (retained && existsSync(mirror))
        for (const id of readdirSync(mirror))
          if (
            (blockName.test(id) || isFileKey(id) || isTextureKey(id)) &&
            !retained.has(id)
          )
            unlinkSync(resolve(mirror, id))
      if (existsSync(directory))
        for (const id of readdirSync(directory))
          if (blockName.test(id) && !live.has(id))
            unlinkSync(resolve(directory, id))
    } catch (error) {
      console.warn('Geometry cleanup deferred until next save', error)
    }
  }

  return {read, write}
}
