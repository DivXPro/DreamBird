import {anchorGlbFixture} from '../../../packages/workbench/src/scene/collaboration/anchorGlbFixture'
import {modelCommand} from '../../../packages/workbench/src/scene/collaboration/projectModels'
import {bindEdit} from '../../../packages/workbench/src/scene/agent/editCommands'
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
  readFileSync,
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

void test('quarantined shared texture permits independent commits and repair through the normal lease', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'damaged-texture-'))
  t.after(() => rmSync(dir, {recursive: true, force: true}))
  const state = exampleScene()
  const box = state.sheetsById.Scene.staticOverrides.byObject['Box A'] as {
    materialOverrides: {body_tbs0x9: {mapBlobId: string}}
  }
  box.materialOverrides.body_tbs0x9.mapBlobId = id
  const options = {
    state,
    now: Date.now,
    ttl: 5000,
    isolateAssets: true,
    registeredModels: new Set(['fixture']),
  }
  const source = createExampleHost({...options, state: exampleScene()})
  const archive = exportProjectArchive(
    {...source.authority.record(), state},
    () => new Uint8Array(data),
  )
  source.close()
  const file = join(dir, 'project')
  createExampleHost({
    ...options,
    file,
    importArchive: {bytes: archive, owner: 'alice'},
  }).close()
  const folder = readdirSync(dir).find((key) =>
    key.startsWith('project.textures-'),
  )!
  const path = join(dir, folder, id)
  writeFileSync(path, 'broken')
  let host = createExampleHost({...options, file})
  t.after(() => host.close())
  assert.throws(() => host.copyArchive('alice'), /damaged/)
  assert.throws(() => host.backup(), /damaged/)
  function commit(uid: string, source: string) {
    const {revision: base, incarnation} = host.authority.record()
    const actor = host.actors.get('alice')
    const request = {
      base,
      incarnation,
      intent: {kind: 'edit' as const, edits: [{uid, source}]},
    }
    const acquired = host.authority.handle(actor, {kind: 'acquire', ...request})
    assert.ok(acquired.ok && acquired.lease, JSON.stringify(acquired))
    const {id, fence} = acquired.lease
    const submit = () =>
      host.authority.handle(actor, {
        kind: 'commit',
        id,
        fence,
        requestId: 'check-' + base,
      })
    if (base === 1) {
      mkdirSync(file + '.next')
      const failed = submit()
      assert.ok(!failed.ok && failed.code === 'OFFLINE')
      assert.equal(readFileSync(path, 'utf8'), 'broken')
      assert.equal(host.authority.record().revision, 1)
      rmSync(file + '.next', {recursive: true})
    }
    const result = submit()
    assert.ok(result.ok, JSON.stringify(result))
  }
  commit('box-b', 'target | position(3,1,0)')
  host.close()
  host = createExampleHost({...options, file})
  assert.equal(host.authority.record().revision, 1)
  assert.throws(() => host.backup(), /damaged/)
  commit(
    'asset:' + id,
    'target | repair_asset(' +
      JSON.stringify(JSON.stringify({action: 'backup'})) +
      ')',
  )
  host.close()
  host = createExampleHost({...options, file})
  const textures = new Map<string, Uint8Array>()
  const result = importProjectArchive(host.backup(), textures)
  assert.equal(result.revision, 2)
  assert.deepEqual(textures.get(id), new Uint8Array(data))
})

void test('project GLB damage is visible and a repair restores the same verified payload', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'damaged-model-'))
  t.after(() => rmSync(dir, {recursive: true, force: true}))
  const cmd = modelCommand({
    name: 'Actor',
    rig: 'human',
    boneCount: 2,
    vertexCount: 3,
    glb: anchorGlbFixture(),
  })
  const registeredModels = new Set(['fixture'])
  const state = applySharedEdits(exampleScene(), [bindEdit(cmd.uid, cmd)], {
    models: registeredModels,
  }).state
  const file = join(dir, 'project')
  const options = {
    state,
    now: Date.now,
    ttl: 5000,
    isolateAssets: true,
    registeredModels,
    file,
  }
  createExampleHost(options).close()
  const block = join(file + '.geometry', readdirSync(file + '.geometry')[0])
  writeFileSync(block, 'broken')
  const host = createExampleHost(options)
  t.after(() => host.close())
  assert.throws(() => host.backup(), /damaged/)
  const {state: quarantined, incarnation} = host.authority.record()
  assert.deepEqual((quarantined as {assetFailures: unknown}).assetFailures, {
    [cmd.uid]: 'DIGEST_MISMATCH',
  })
  const source =
    'target | repair_asset(' +
    JSON.stringify(JSON.stringify({action: 'backup'})) +
    ')'
  const actor = host.actors.get('alice')
  const acquired = host.authority.handle(actor, {
    kind: 'acquire',
    incarnation,
    base: 0,
    intent: {kind: 'edit', edits: [{uid: 'asset:' + cmd.uid, source}]},
  })
  assert.ok(acquired.ok && acquired.lease, JSON.stringify(acquired))
  const {id, fence} = acquired.lease
  const submit = () =>
    host.authority.handle(actor, {
      kind: 'commit',
      id,
      fence,
      requestId: 'model-restore',
    })
  mkdirSync(file + '.next')
  const failed = submit()
  assert.ok(!failed.ok && failed.code === 'OFFLINE')
  assert.equal(readFileSync(block, 'utf8'), 'broken')
  assert.equal(host.authority.record().revision, 0)
  rmSync(file + '.next', {recursive: true})
  const result = submit()
  assert.ok(result.ok, JSON.stringify(result))
  const restored = importProjectArchive(host.backup())
  assert.deepEqual(
    (restored.state as {libraryAssets: unknown}).libraryAssets,
    (state as {libraryAssets: unknown}).libraryAssets,
  )
})

void test('a damaged history block is a boundary, earlier receipts and subsequent undo remain valid', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'damaged-history-'))
  t.after(() => rmSync(dir, {recursive: true, force: true}))
  const file = join(dir, 'project')
  const options = {
    state: exampleScene(),
    now: Date.now,
    ttl: 5000,
    isolateAssets: true,
    file,
  }
  let host = createExampleHost(options)
  t.after(() => host.close())
  function move(uid: string, spaces = 1) {
    const actor = host.actors.get('alice')
    const {incarnation, revision: base} = host.authority.record()
    const source = 'target |' + ' '.repeat(spaces) + 'position(2,1,0)'
    const result = host.authority.handle(actor, {
      kind: 'acquire',
      base,
      incarnation,
      intent: {kind: 'edit', edits: [{uid, source}]},
    })
    assert.ok(result.ok && result.lease, JSON.stringify(result))
    const {id, fence} = result.lease
    const save = host.authority.handle(actor, {
      kind: 'commit',
      id,
      fence,
      requestId: 'move-' + base,
    })
    assert.ok(save.ok, JSON.stringify(save))
  }
  function undo() {
    const {incarnation, revision: base} = host.authority.record()
    return host.authority.handle(host.actors.get('alice'), {
      kind: 'preflight',
      incarnation,
      base,
      intent: {kind: 'undo'},
    })
  }
  move('box-a', 640)
  const archive = host.backup()
  host.close()
  const hash = readdirSync(file + '.geometry')[0]
  const mirror = readdirSync(dir).find((name) =>
    name.startsWith('project.recovery-'),
  )!
  writeFileSync(join(file + '.geometry', hash), 'broken')
  writeFileSync(join(dir, mirror, hash), 'broken as well')
  host = createExampleHost(options)
  assert.throws(() => host.backup(), /damaged history/)
  const blocked = undo()
  assert.ok(!blocked.ok && blocked.code === 'BOUNDARY', JSON.stringify(blocked))
  move('box-b')
  host.close()
  host = createExampleHost(options)
  assert.ok(undo().ok)
  assert.equal(host.authority.record().revision, 2)
  assert.throws(() => host.backup(), /damaged history/)
  host.close()
  host = createExampleHost({...options, recoveryArchive: archive})
  assert.equal(importProjectArchive(host.backup()).revision, 2)
  assert.ok(undo().ok)
})
