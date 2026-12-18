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
export function authorityStorage<T extends AuthorityRecord>(file: string) {
  const directory = file + '.geometry'
  let expected: string | undefined
  function store(id: string, bytes: Uint8Array) {
    const path = resolve(directory, id)
    if (existsSync(path) && readFileSync(path).equals(bytes)) return
    mkdirSync(directory, {recursive: true, mode: 0o700})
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
    const record = restoreAuthorityGeometry(packed, (id) => {
      const path = resolve(directory, id)
      if (existsSync(path)) {
        const data = readFileSync(path)
        const bytes = new Uint8Array(data.buffer, data.byteOffset, data.length)
        if (geometryId(bytes) === id) return bytes
      }
      const bytes = recovered.get(id)
      if (!bytes)
        throw new Error('Corrupt geometry block or missing file: ' + id)
      repairs.set(id, bytes)
      return bytes
    })
    for (const [id, bytes] of repairs) store(id, bytes)
    for (const [id, bytes] of backupTextures) textures?.set(id, bytes)
    expected = digest(text)
    return record
  }

  function write(record: T) {
    if (
      (existsSync(file) ? digest(readFileSync(file, 'utf8')) : undefined) !==
      expected
    )
      throw new Error('Authority manifest changed on disk')
    const live = new Set<string>()
    const created: string[] = []
    try {
      const packed = packAuthorityGeometry(record, (id, bytes) => {
        const path = resolve(directory, id)
        const existed = existsSync(path)
        store(id, bytes)
        if (!existed) created.push(path)
        live.add(id)
      })
      if (geometryIds(packed).some((id) => !live.has(id)))
        throw new Error('Unresolved geometry reference')
      const checksum = digest(JSON.stringify(packed))
      const text = JSON.stringify({format, checksum, record: packed})
      const next = digest(text)
      replace(file, text)
      expected = next
    } catch (error) {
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
