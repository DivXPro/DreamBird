import {identifyTexture, textureAssets} from '../src/textureAssets'
import {localGeometryStore} from '../src/localGeometryStore'
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {
  geometryCache,
  encodeGeometryReply,
} from '../../../packages/workbench/src/scene/collaboration/geometryTransport'
import {authorityStorage} from './authorityStorage'
import {
  exportProjectArchive,
  importProjectArchive,
} from '../../../packages/workbench/src/scene/collaboration/geometryArchive'
import type {AuthorityRecord} from '../../../packages/workbench/src/scene/collaboration/authority'

const modelingDocument = JSON.stringify({
  base: {kind: 'mesh', data: [[[1, 2, 3]], [], []]},
  modifiers: [],
})
function initial(): AuthorityRecord {
  return {
    scene: 'a',
    incarnation: 'original',
    state: [{modelingDocument}, {modelingDocument}],
    versions: {},
    histories: {},
    audit: [],
    requests: {},
    revision: 0,
    barrier: 0,
    reservedFence: 0,
  }
}

void test('project backup is self-contained, byte exact and checked before use', () => {
  const record = initial()
  const archive = exportProjectArchive(record)
  const length = new DataView(archive.buffer).getUint32(0)
  const manifest = JSON.parse(
    new TextDecoder().decode(archive.subarray(68, 68 + length)),
  )
  assert.equal(manifest.lengths.length, 1)
  assert.deepEqual(importProjectArchive(archive), record)
  for (const index of [0, 4, 68, archive.length - 1]) {
    const damaged = archive.slice()
    damaged[index] ^= 1
    assert.throws(() => importProjectArchive(damaged))
  }
  assert.throws(() => importProjectArchive(archive.subarray(0, -1)))
  assert.throws(() => importProjectArchive(new Uint8Array([...archive, 0])))
  const forged = {...record, state: manifest.record.state}
  assert.throws(() => exportProjectArchive(forged))
})

void test('repair keeps current fences and does not accept a different incarnation', (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'repair-'))
  t.after(() => rmSync(folder, {recursive: true, force: true}))
  const file = join(folder, 'record')
  const store = authorityStorage(file)
  const record = initial()
  const archive = exportProjectArchive(record)
  store.write({...record, reservedFence: 123})
  const blocks = file + '.geometry'
  const block = join(blocks, readdirSync(blocks)[0])
  unlinkSync(block)
  assert.throws(() => store.read(), /missing/)
  assert.throws(
    () => store.read(exportProjectArchive({...record, incarnation: 'new'})),
    /another project/,
  )
  assert.equal(store.read(archive)?.reservedFence, 123)
  writeFileSync(block, 'damaged')
  assert.throws(() => store.read(), /Corrupt/)
  assert.equal(store.read(archive)?.reservedFence, 123)
  assert.deepEqual(store.read(), {...record, reservedFence: 123})
  const manifest = JSON.parse(readFileSync(file, 'utf8'))
  manifest.record.reservedFence = 42
  writeFileSync(file, JSON.stringify(manifest))
  assert.throws(() => store.read(archive), /manifest/)
})

void test('failed legacy migration, stale writer and orphan cleanup preserve other projects', (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'migration-'))
  t.after(() => rmSync(folder, {recursive: true, force: true}))
  const file = join(folder, 'record')
  const record = initial()
  writeFileSync(file, JSON.stringify(record))
  const store = authorityStorage(file)
  assert.deepEqual(store.read(), record)
  mkdirSync(file + '.next')
  assert.throws(() => store.write(record))
  assert.deepEqual(readdirSync(file + '.geometry'), [])
  assert.deepEqual(readFileSync(file, 'utf8'), JSON.stringify(record))
  rmSync(file + '.next', {recursive: true})
  const stale = authorityStorage(file)
  stale.read()
  store.write(record)
  assert.throws(() => stale.write({...record, state: []}), /changed/)
  const copy = authorityStorage(join(folder, 'copy'))
  const cloned = {
    ...initial(),
    scene: 'copy',
    incarnation: 'copy',
    state: importProjectArchive(exportProjectArchive(record)).state,
  }
  copy.write(cloned)
  const blocks = file + '.geometry'
  const history = {
    revision: 0,
    undo: [],
    redo: [{revision: 0, edits: [], inverse: [], before: {modelingDocument}}],
  }
  store.write({...record, state: [], histories: {author: history}})
  assert.equal(readdirSync(blocks).length, 1)
  assert.deepEqual(store.read()?.histories.author, history)
  store.write({...record, state: []})
  assert.deepEqual(readdirSync(blocks), [])
  assert.deepEqual(copy.read(), cloned)
})

void test('a released transport cannot repopulate a new cache with a late response', () => {
  const response = {ok: true as const, snapshot: initial()}
  const frame = encodeGeometryReply(response, [])!
  const cache = geometryCache()
  cache().decode(frame.buffer)
  const pending = cache()
  assert.equal(pending.known.length, 1)
  const delta = encodeGeometryReply(response, pending.known)!
  assert.ok(delta.length < frame.length)
  cache.clear()
  assert.throws(() => pending.decode(delta.buffer), /Expired/)
  assert.deepEqual(cache().known, [])
  assert.deepEqual(cache().decode(frame.buffer), response)
})

void test('redo history shares raw upload chunks and remains readable after removal', () => {
  const record = initial()
  const data = 'raw:' + 'Ħ'.repeat(100000)
  const document = JSON.stringify({
    base: {kind: 'box'},
    modifiers: [{kind: 'recipe', asset: {format: 'stl', data}}],
  })
  const source = 'target | modeling(' + JSON.stringify(document) + ')'
  record.state = {modelingDocument: document}
  record.histories.author = {
    revision: 0,
    undo: [],
    redo: [{revision: 0, edits: [{uid: 'cube', source}], inverse: []}],
  }
  const archive = exportProjectArchive(record)
  assert.ok(archive.length < 105000)
  assert.deepEqual(importProjectArchive(archive), record)
  record.state = {}
  assert.deepEqual(importProjectArchive(exportProjectArchive(record)), record)
})

void test('offline migration and repair preserve the latest local record', async (t) => {
  const {IDBFactory} = await import('fake-indexeddb')
  const legacy = 'dreambird.playground.local-edit-bus'
  const storage = new Map([[legacy, '{bad']])
  const original = new Map(
    ['indexedDB', 'sessionStorage'].map((key) => [
      key,
      Object.getOwnPropertyDescriptor(globalThis, key),
    ]),
  )
  t.after(() => {
    for (const [key, value] of original) {
      if (value) Object.defineProperty(globalThis, key, value)
      else Reflect.deleteProperty(globalThis, key)
    }
  })
  Object.defineProperty(globalThis, 'indexedDB', {
    configurable: true,
    value: new IDBFactory(),
  })
  Object.defineProperty(globalThis, 'sessionStorage', {
    configurable: true,
    value: {
      getItem: storage.get.bind(storage),
      setItem: storage.set.bind(storage),
      removeItem: storage.delete.bind(storage),
    },
  })
  await assert.rejects(localGeometryStore())
  assert.equal(storage.get(legacy), '{bad')
  const record = initial()
  storage.set(legacy, JSON.stringify(record))
  const migrated = await localGeometryStore()
  assert.deepEqual(migrated.restore, record)
  assert.ok(!storage.has(legacy))
  await migrated.persistAsync({...record, reservedFence: 7})
  migrated.closeStorage()
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open('dreambird-local-edits')
    open.onsuccess = () => resolve(open.result)
    open.onerror = () => reject(open.error)
  })
  await new Promise<void>((resolve, reject) => {
    const write = db.transaction('geometry', 'readwrite')
    write.objectStore('geometry').clear()
    write.oncomplete = () => resolve()
    write.onabort = () => reject(write.error)
  })
  db.close()
  await assert.rejects(localGeometryStore(), /Missing/)
  await assert.rejects(
    localGeometryStore(exportProjectArchive({...record, scene: 'other'})),
    /another project/,
  )
  const repaired = await localGeometryStore(exportProjectArchive(record))
  repaired.closeStorage()
  const reopened = await localGeometryStore()
  assert.deepEqual(reopened.restore, {...record, reservedFence: 7})
  const image = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0])
  const {id} = identifyTexture(image)
  const textured = {...record, state: {mapBlobId: id, normalMapBlobId: id}}
  await assert.rejects(reopened.persistAsync(textured), /texture/)
  reopened.textures.set(id, image)
  await reopened.persistAsync(textured)
  const backup = reopened.backup()
  const corrupt = backup.slice()
  corrupt[corrupt.length - 1] ^= 1
  const output = new Map<string, Uint8Array>()
  assert.throws(() => importProjectArchive(corrupt, output))
  assert.equal(output.size, 0)
  assert.deepEqual(importProjectArchive(backup, output), textured)
  assert.equal(output.size, 1)
  reopened.closeStorage()
  const local = await localGeometryStore()
  const files = await textureAssets('local', local.textures)
  assert.deepEqual(
    new Uint8Array(await (await files.read(id)).arrayBuffer()),
    image,
  )
  const fileId = await files.uploadFile(new File(['sample'], 'sample.txt'))
  await local.persistAsync({
    ...record,
    state: {mapBlobId: id, attachment: {type: 'file', id: fileId}},
  })
  local.closeStorage()
  const reloaded = await localGeometryStore()
  const reloadedFiles = await textureAssets('local', reloaded.textures)
  assert.equal(await (await reloadedFiles.read(fileId)).text(), 'sample')
  assert.ok(reloadedFiles.files.has(fileId))
  assert.ok(!reloadedFiles.ids.has(fileId))
  await reloaded.persistAsync(textured)
  reloaded.closeStorage()
  assert.equal(local.textures.size, 0)
  assert.throws(() => local.backup(), /Missing local project/)
  await assert.rejects(files.read(id), /Missing texture/)
  const broken = await new Promise<IDBDatabase>((resolve) => {
    const request = indexedDB.open('dreambird-local-edits')
    request.onsuccess = () => resolve(request.result)
  })
  const clear = broken.transaction('geometry', 'readwrite')
  clear.objectStore('geometry').clear()
  await new Promise<void>((resolve) => {
    clear.oncomplete = () => resolve()
  })
  broken.close()
  await assert.rejects(localGeometryStore(), /texture/)
  const fixed = await localGeometryStore(backup)
  assert.deepEqual(fixed.textures.get(id), image)
  await fixed.persistAsync(record)
  fixed.closeStorage()
  const empty = await localGeometryStore()
  assert.equal(empty.textures.size, 0)
  assert.deepEqual(importProjectArchive(empty.backup()), record)
  const pending = empty.persistAsync({...record, reservedFence: 9})
  empty.closeStorage()
  await pending
  assert.throws(() => empty.backup(), /Missing local project/)
  await assert.rejects(empty.persistAsync(record), /closed/)
  const durable = await localGeometryStore()
  assert.deepEqual(importProjectArchive(durable.backup()), {
    ...record,
    reservedFence: 9,
  })
  durable.closeStorage()
})

void test('ENOSPC after a partial manifest write leaves the prior revision recoverable', async (t) => {
  const fs = (await import('node:fs')).default
  const {syncBuiltinESMExports} = await import('node:module')
  const folder = mkdtempSync(join(tmpdir(), 'quota-'))
  t.after(() => rmSync(folder, {recursive: true, force: true}))
  const file = join(folder, 'record')
  const store = authorityStorage(file)
  const prior = initial()
  store.write(prior)
  const next = {...prior, reservedFence: 1024}
  const original = fs.writeFileSync
  const failure = t.mock.method(
    fs,
    'writeFileSync',
    (fd: number, data: string) => {
      original(fd, data.slice(0, 32))
      throw Object.assign(new Error('Out of space'), {code: 'ENOSPC'})
    },
  )
  syncBuiltinESMExports()
  try {
    assert.throws(() => store.write(next), {code: 'ENOSPC'})
  } finally {
    failure.mock.restore()
    syncBuiltinESMExports()
  }
  assert.ok(!fs.existsSync(file + '.next'))
  assert.deepEqual(authorityStorage(file).read(), prior)
  writeFileSync(file + '.next', 'abandoned staging file')
  store.write(next)
  assert.deepEqual(authorityStorage(file).read(), next)
})

void test('archive retains every binding in a multi-call historical Pipe', () => {
  const record = initial()
  const image = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0])
  const {id} = identifyTexture(image)
  const source =
    'target | texture("mapBlobId","") | texture("normalMapBlobId","' + id + '")'
  record.histories.author = {
    revision: 0,
    undo: [{revision: 0, edits: [], inverse: [{uid: 'cube', source}]}],
    redo: [],
  }
  assert.throws(() => exportProjectArchive(record))
  const backup = exportProjectArchive(record, () => image)
  const textures = new Map<string, Uint8Array>()
  assert.deepEqual(importProjectArchive(backup, textures), record)
  assert.deepEqual(textures.get(id), image)
})
