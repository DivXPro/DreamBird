import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {once} from 'node:events'
import type {AddressInfo} from 'node:net'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {
  mkdtempSync,
  mkdirSync,
  rmSync,
  readdirSync,
  writeFileSync,
  existsSync,
} from 'node:fs'
import {createExampleHost, exampleScene} from './sharedHost'
import {
  exportProjectArchive,
  projectTextureIds,
  importProjectArchive,
} from '../../../packages/workbench/src/scene/collaboration/geometryArchive'
import {identifyTexture, textureAssets, fileMime} from '../src/textureAssets'
import {applySharedEdits} from '../../../packages/workbench/src/scene/collaboration/domain'

const data = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aX9sAAAAASUVORK5CYII=',
  'base64',
)
const {id} = identifyTexture(new Uint8Array(data))

void test('placement and keyframed texture bindings survive archive restore and collection', () => {
  const dir = mkdtempSync(join(tmpdir(), 'texture-roots-'))
  const source = createExampleHost({
    state: exampleScene(),
    ttl: 5000,
    now: Date.now,
  })
  try {
    for (const kind of ['placement', 'keyframe']) {
      const state = exampleScene()
      const scene = state.sheetsById.Scene
      const registry = scene.staticOverrides.byObject.Placements as {
        list: string
      }
      const entries = JSON.parse(registry.list)
      entries[0].textureId = kind === 'placement' ? id : 'library-id'
      entries[0].name = 'texture-' + '0'.repeat(64)
      registry.list = JSON.stringify(entries)
      if (kind === 'keyframe') {
        scene.sequence.tracksByObject = {
          'Box A': {
            trackIdByPropPath: {
              '["materialOverrides","body_tbs0x9","normalMapBlobId"]': 'track',
            },
            trackData: {
              track: {
                type: 'BasicKeyframedTrack',
                keyframes: {byId: {k: {id: 'k', value: id}}, allIds: {k: true}},
              },
            },
          },
        }
      }
      const record = {...source.authority.record(), state}
      assert.deepEqual([...projectTextureIds(record)], [id])
      assert.throws(() => exportProjectArchive(record))
      const bytes = exportProjectArchive(record, () => new Uint8Array(data))
      const options = {
        file: join(dir, kind),
        state: {},
        now: Date.now,
        ttl: 5000,
      }
      const restored = createExampleHost({
        ...options,
        importArchive: {bytes, owner: 'alice'},
      })
      restored.close()
      const reopened = createExampleHost({
        ...options,
        collectUnusedTextures: true,
      })
      try {
        const images = new Map<string, Uint8Array>()
        importProjectArchive(reopened.backup(), images)
        assert.deepEqual(images.get(id), new Uint8Array(data))
      } finally {
        reopened.close()
      }
      registry.list = '[broken'
      assert.throws(() => projectTextureIds(record))
    }
  } finally {
    source.close()
    rmSync(dir, {recursive: true, force: true})
  }
})

void test('project texture registration is authenticated, immutable and scoped to one durable authority', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dreambird-texture-'))
  const open = (file: string, recoveryArchive?: Uint8Array) =>
    createExampleHost({
      recoveryArchive,
      collectUnusedTextures: !!recoveryArchive,
      state: exampleScene(),
      ttl: 5000,
      now: Date.now,
      file: join(dir, file),
    })
  let host = open('scene')
  const server = createServer((req, res) => void host.handle(req, res))
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const url =
    'http://127.0.0.1:' +
    (server.address() as AddressInfo).port +
    '/collaboration/texture/' +
    id
  const request = (token: string, body?: Buffer) =>
    fetch(url, {
      method: body ? 'POST' : 'GET',
      headers: {Authorization: 'Bearer ' + token},
      body,
    })
  try {
    assert.equal((await request('alice')).status, 404)
    assert.equal((await request('agent-a', data)).status, 403)
    assert.equal(
      (
        await request(
          'alice',
          Buffer.concat([new Uint8Array(data), new Uint8Array(data)]),
        )
      ).status,
      400,
    )
    assert.equal((await request('alice', data)).status, 200)
    const edit = {
      uid: 'box-a',
      source: 'target | texture("mapBlobId","' + id + '")',
    }
    assert.throws(() => applySharedEdits(exampleScene(), [edit]))
    const canApply = () =>
      host.authority.handle(host.actors.get('alice'), {
        kind: 'preflight',
        incarnation: host.authority.record().incarnation,
        base: 0,
        intent: {kind: 'edit', edits: [edit]},
      }).ok
    assert.ok(canApply())
    host.close()
    host = open('scene')
    assert.ok(canApply())
    assert.deepEqual(
      Buffer.from(await (await request('bob')).arrayBuffer()),
      data,
    )
    assert.throws(() => host.copyArchive('agent-a'), /denied/)
    assert.throws(() => host.copyArchive('unknown'), /denied/)
    const actor = host.actors.get('alice')
    const directory = join(
      dir,
      readdirSync(dir).find((name) => name.startsWith('scene.textures-'))!,
    )
    const bob = host.actors.get('bob')!
    bob.canEdit = false
    assert.throws(() => host.copyArchive('bob'), /denied/)
    assert.equal((await request('bob', data)).status, 403)
    bob.canEdit = true
    const staged = join(directory, id)
    for (const base of [0, 1]) {
      const acquired = host.authority.handle(actor, {
        kind: 'acquire',
        base,
        incarnation: host.authority.record().incarnation,
        intent: base === 0 ? {kind: 'edit', edits: [edit]} : {kind: 'undo'},
      })
      assert.ok(acquired.ok && acquired.lease)
      const {id, fence} = acquired.lease
      if (base === 0) {
        writeFileSync(staged, 'corrupt')
        const failure = host.authority.handle(actor, {
          kind: 'commit',
          id,
          fence,
          requestId: 'texture-0',
        })
        assert.ok(!failure.ok && failure.code === 'OFFLINE')
        assert.equal(host.authority.record().revision, 0)
        rmSync(staged)
        assert.equal((await request('alice', data)).status, 200)
      }
      assert.ok(
        host.authority.handle(actor, {
          kind: 'commit',
          id,
          fence,
          requestId: 'texture-' + base,
        }).ok,
      )
      if (base === 0) {
        const bytes = host.copyArchive('alice')
        const file = join(dir, 'clone')
        const options = {
          file,
          ttl: 5000,
          state: {},
          now: Date.now,
          importArchive: {bytes, owner: 'bob' as const},
        }
        mkdirSync(file + '.next')
        assert.throws(() => createExampleHost(options))
        for (const entry of readdirSync(dir).filter((name) =>
          name.startsWith('clone.textures-'),
        ))
          assert.deepEqual(readdirSync(join(dir, entry)), [])
        rmSync(file + '.next', {recursive: true})
        const clone = createExampleHost(options)
        try {
          const record = clone.authority.record()
          assert.deepEqual(record.state, host.authority.record().state)
          assert.notEqual(
            record.incarnation,
            host.authority.record().incarnation,
          )
          assert.deepEqual(record.histories, {})
          assert.equal(record.revision, 0)
          assert.deepEqual([...clone.actors.keys()], ['bob'])
          assert.throws(() => createExampleHost(options), /already exists/)
        } finally {
          clone.close()
        }
      }
    }
    const backup = host.backup()
    const restored = createExampleHost({
      file: join(dir, 'restored'),
      state: {},
      now: Date.now,
      ttl: 5000,
      importArchive: {bytes: backup, owner: 'alice'},
    })
    assert.deepEqual(
      restored.authority.record().histories,
      host.authority.record().histories,
    )
    restored.close()
    host.close()
    const unused = join(directory, 'texture-' + '0'.repeat(64))
    writeFileSync(unused, new Uint8Array(data))
    writeFileSync(join(directory, id), 'corrupt')
    assert.throws(() => open('scene'), /Invalid image/)
    host = open('clone')
    assert.equal((await request('alice')).status, 403)
    assert.deepEqual(
      Buffer.from(await (await request('bob')).arrayBuffer()),
      data,
    )
    host.close()
    host = open('scene', backup)
    assert.equal(existsSync(unused), false)
    assert.deepEqual(
      Buffer.from(await (await request('bob')).arrayBuffer()),
      data,
    )
    assert.ok(
      host.authority.handle(host.actors.get('alice'), {
        kind: 'preflight',
        incarnation: host.authority.record().incarnation,
        base: 2,
        intent: {kind: 'redo'},
      }).ok,
    )
    host.close()
    host = open('other')
    assert.throws(() => open('other', backup), /another project/)
    assert.equal((await request('bob')).status, 404)
    assert.equal(canApply(), false)
  } finally {
    host.close()
    server.close()
    rmSync(dir, {recursive: true, force: true})
  }
})

void test('file properties use authenticated opaque blocks isolated from textures', async () => {
  const local = new Map<string, Uint8Array>()
  const adapter = await textureAssets('local', local)
  const file = new File(['<script>alert(1)</script>'], 'unsafe.html', {
    type: 'text/html',
  })
  const key = await adapter.uploadFile(file)
  assert.match(key, /^file-[a-f0-9]{64}$/)
  assert.equal(adapter.ids.has(key), false)
  assert.equal((await adapter.read(key)).type, fileMime)
  assert.ok((await textureAssets('local', local)).files.has(key))
  await assert.rejects(adapter.uploadFile(new File([], 'empty')))
  const dir = mkdtempSync(join(tmpdir(), 'file-props-'))
  const state = exampleScene()
  Object.assign(state.sheetsById.Scene.staticOverrides.byObject, {
    Widget: {
      document: {type: 'file', id: ''},
      picture: {type: 'image', id: ''},
    },
  })
  const options = {state, file: join(dir, 'scene'), ttl: 5000, now: Date.now}
  let host = createExampleHost(options)
  const server = createServer((req, res) => void host.handle(req, res))
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const url =
    'http://127.0.0.1:' +
    (server.address() as AddressInfo).port +
    '/collaboration/texture/' +
    key
  const post = (token: string, type = fileMime, body: Blob = file) =>
    fetch(url, {
      method: 'POST',
      headers: {Authorization: 'Bearer ' + token, 'Content-Type': type},
      body,
    })
  try {
    assert.equal((await post('agent-a')).status, 403)
    host.actors.get('bob')!.canEdit = false
    assert.equal((await post('bob')).status, 403)
    assert.equal((await post('alice', 'text/html')).status, 415)
    assert.equal(
      (await post('alice', fileMime, new Blob(['wrong']))).status,
      400,
    )
    assert.equal((await post('alice')).status, 200)
    const acquire = (path: string) =>
      host.authority.handle(host.actors.get('alice'), {
        kind: 'acquire',
        base: 0,
        incarnation: host.authority.record().incarnation,
        intent: {
          kind: 'edit',
          edits: [
            {
              uid: 'property:Widget',
              source: 'target | property("set","' + path + '","' + key + '")',
            },
          ],
        },
      })
    assert.equal(acquire('picture').ok, false)
    const result = acquire('document')
    assert.ok(result.ok && result.lease, JSON.stringify(result))
    const {id, fence} = result.lease
    assert.ok(
      host.authority.handle(host.actors.get('alice'), {
        kind: 'commit',
        id,
        fence,
        requestId: 'file-commit',
      }).ok,
    )
    host.close()
    host = createExampleHost({...options, collectUnusedTextures: true})
    assert.equal((await fetch(url)).status, 403)
    const response = await fetch(url, {headers: {Authorization: 'Bearer bob'}})
    assert.equal(response.headers.get('content-type'), fileMime)
    assert.equal(response.headers.get('content-disposition'), 'attachment')
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff')
    assert.equal(await response.text(), await file.text())
    const blocks = new Map<string, Uint8Array>()
    importProjectArchive(host.backup(), blocks)
    assert.deepEqual(blocks.get(key), local.get(key))
  } finally {
    host.close()
    server.close()
    rmSync(dir, {recursive: true, force: true})
  }
})
