import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {once} from 'node:events'
import type {AddressInfo} from 'node:net'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {
  mkdtempSync,
  rmSync,
  readdirSync,
  writeFileSync,
  existsSync,
} from 'node:fs'
import {createExampleHost, exampleScene} from './sharedHost'
import {identifyTexture} from '../src/textureAssets'
import {applySharedEdits} from '../../../packages/workbench/src/scene/collaboration/domain'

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
  const data = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aX9sAAAAASUVORK5CYII=',
    'base64',
  )
  const {id} = identifyTexture(new Uint8Array(data))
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
    const actor = host.actors.get('alice')
    for (const base of [0, 1]) {
      const acquired = host.authority.handle(actor, {
        kind: 'acquire',
        base,
        incarnation: host.authority.record().incarnation,
        intent: base === 0 ? {kind: 'edit', edits: [edit]} : {kind: 'undo'},
      })
      assert.ok(acquired.ok && acquired.lease)
      const {id, fence} = acquired.lease
      assert.ok(
        host.authority.handle(actor, {
          kind: 'commit',
          id,
          fence,
          requestId: 'texture-' + base,
        }).ok,
      )
    }
    const backup = host.backup()
    host.close()
    const directory = join(
      dir,
      readdirSync(dir).find((name) => name.startsWith('scene.textures-'))!,
    )
    const unused = join(directory, 'texture-' + '0'.repeat(64))
    writeFileSync(unused, new Uint8Array(data))
    writeFileSync(join(directory, id), 'corrupt')
    assert.throws(() => open('scene'), /Invalid image/)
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
