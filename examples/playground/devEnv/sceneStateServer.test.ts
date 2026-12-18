import {strict as assert} from 'node:assert'
import {once} from 'node:events'
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises'
import {createServer, request} from 'node:http'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {test} from 'node:test'
import WebSocket from 'ws'
import {createSceneStateServer} from './sceneStateServer'
import {
  HttpPatchAdapter,
  loadSceneSyncState,
} from '../../../packages/workbench/src/scene/sceneSync'
import {
  geometryIds,
  maxSceneBytes,
  packGeometry,
} from '../../../packages/workbench/src/scene/collaboration/geometryAssets'
import {
  sceneClientIdHeader,
  sceneGeometryHeader,
  sceneGeometryPath,
  sceneGeometryVersion,
  sceneRevisionPath,
  sceneStatePath,
} from '../src/sceneRevisionProtocol'

type TestCleanup = {after(cleanup: () => void | Promise<void>): void}

async function startSceneServer(context: TestCleanup, file: string) {
  const {middleware, attach} = createSceneStateServer(file)
  const server = createServer((req, res) =>
    middleware(req, res, () => res.writeHead(404).end()),
  )
  attach(server)
  context.after(() => {
    server.close()
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert(address && typeof address === 'object')
  return `http://127.0.0.1:${address.port}${sceneStatePath}`
}

async function sceneFile(context: TestCleanup) {
  const directory = await mkdtemp(join(tmpdir(), 'studio-host-scene-test-'))
  context.after(() => rm(directory, {recursive: true, force: true}))
  return join(directory, 'scene.json')
}

function scene(cameraName: string) {
  return {
    definitionVersion: '0.4.0',
    revisionHistory: [],
    sheetsById: {Scene: {cameraName}},
  }
}

function put(
  url: string,
  commitId: string,
  base: string | null,
  content: ReturnType<typeof scene>,
  clientId?: string,
) {
  return fetch(url, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      'Idempotency-Key': commitId,
      ...(base === null ? {'If-None-Match': '*'} : {'If-Match': base}),
      ...(clientId ? {[sceneClientIdHeader]: clientId} : {}),
    },
    body: JSON.stringify(content),
  })
}

test('accepts only one of two updates using the same ETag', async (context) => {
  const url = await startSceneServer(context, await sceneFile(context))
  assert.equal((await fetch(url)).status, 404)
  const seed = await put(url, 'seed', null, scene('Seed'))
  assert.equal(seed.status, 204)
  const base = seed.headers.get('etag')
  assert.match(base ?? '', /^".+"$/)
  assert.equal(
    (await put(url, 'late-create', null, scene('Other'))).status,
    412,
  )

  const names = ['Camera A', 'Camera B']
  const responses = await Promise.all(
    names.map((name, index) => put(url, `edit-${index}`, base, scene(name))),
  )
  assert.deepEqual(
    responses.map((response) => response.status).sort(),
    [204, 412],
  )
  const winner = responses.findIndex((response) => response.status === 204)
  const revision = responses[winner]!.headers.get('etag')
  assert.notEqual(revision, base)
  assert.equal(responses[1 - winner]!.headers.get('etag'), revision)
  const stored = await fetch(url)
  assert.equal(stored.headers.get('etag'), revision)
  assert.deepEqual(await stored.json(), scene(names[winner]!))
})

test('replays the original result after reopening the store and rejects reuse with a different request', async (context) => {
  const file = await sceneFile(context)
  const initialUrl = await startSceneServer(context, file)
  const original = await put(initialUrl, 'original', null, scene('First'))
  assert.equal(original.status, 204)
  const originalRevision = original.headers.get('etag')
  assert.ok(originalRevision)
  const latest = await put(
    initialUrl,
    'latest',
    originalRevision,
    scene('Latest'),
  )
  assert.equal(latest.status, 204)

  const reopenedUrl = await startSceneServer(context, file)
  const replay = await put(reopenedUrl, 'original', null, scene('First'))
  assert.equal(replay.status, 204)
  assert.equal(replay.headers.get('etag'), originalRevision)
  assert.equal(
    (await put(reopenedUrl, 'original', null, scene('Different'))).status,
    409,
  )
  assert.equal(
    (await put(reopenedUrl, 'original', originalRevision, scene('First')))
      .status,
    409,
  )
  const stored = await fetch(reopenedUrl)
  assert.equal(stored.headers.get('etag'), latest.headers.get('etag'))
  assert.deepEqual(await stored.json(), scene('Latest'))
})

test('requires a version precondition before saving', async (context) => {
  const url = await startSceneServer(context, await sceneFile(context))
  const response = await fetch(url, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      'Idempotency-Key': 'unconditional',
    },
    body: JSON.stringify(scene('Missing version')),
  })
  assert.equal(response.status, 428)
  assert.equal((await fetch(url)).status, 404)
})

test(
  'saves incremental edits, broadcasts the persisted version and preserves conflicting edits in the other session',
  {timeout: 5000},
  async (context) => {
    const file = await sceneFile(context)
    const url = await startSceneServer(context, file)
    const first = await loadSceneSyncState(new HttpPatchAdapter(url))
    assert.equal(first.initialState, undefined)
    await first.onStateChange(scene('Seed'))
    const second = await loadSceneSyncState(new HttpPatchAdapter(url))
    assert.deepEqual(second.initialState, scene('Seed'))

    const socket = openRevisionFeed(context, url)
    const initialNotice = await nextRevision(socket)
    const changed = nextRevision(socket)
    await first.onStateChange(scene('Remote camera'))
    const {revision} = await changed
    assert.notEqual(revision, initialNotice.revision)

    await assert.rejects(second.onStateChange(scene('Local camera')), {
      name: 'SceneRevisionConflictError',
      currentRevision: revision,
    })
    assert.equal(second.hasUnsavedChanges(), true)

    const reopened = await startSceneServer(context, file)
    const latest = await loadSceneSyncState(new HttpPatchAdapter(reopened))
    assert.deepEqual(latest.initialState, scene('Remote camera'))
  },
)

test('enforces patch preconditions, applies changes atomically and replays successful patch requests', async (context) => {
  const url = await startSceneServer(context, await sceneFile(context))
  const seed = await put(url, 'seed', null, scene('Seed'))
  const base = seed.headers.get('etag')!
  const edit = {
    op: 'replace',
    path: '/sheetsById/Scene/cameraName',
    value: 'Edited',
  }
  const patch = (commitId: string, operations: unknown[]) =>
    fetch(url, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json-patch+json',
        'Idempotency-Key': commitId,
        'If-Match': base,
      },
      body: JSON.stringify(operations),
    })

  const invalid = await patch('invalid', [
    edit,
    {op: 'remove', path: '/missing'},
  ])
  assert.equal(invalid.status, 400)
  const unchanged = await fetch(url)
  assert.equal(unchanged.headers.get('etag'), base)
  assert.deepEqual(await unchanged.json(), scene('Seed'))

  const saved = await patch('edit', [edit])
  assert.equal(saved.status, 204)
  const retried = await patch('edit', [edit])
  assert.equal(retried.status, 204)
  assert.equal(retried.headers.get('etag'), saved.headers.get('etag'))
  assert.equal(
    (await patch('edit', [{...edit, value: 'Different'}])).status,
    409,
  )
  assert.equal((await patch('stale', [edit])).status, 412)
  assert.deepEqual(await (await fetch(url)).json(), scene('Edited'))
})

test('reopens legacy saves and persists geometry separately before publishing a revision', async (context) => {
  const file = await sceneFile(context)
  const document = (offset: number) =>
    JSON.stringify({
      base: {
        kind: 'mesh',
        data: [
          Array.from({length: 1024}, (_, i) => [
            i + offset,
            0,
            0,
            0,
            0,
            1,
            0,
            0,
          ]),
          [[0, 1, 2, 0]],
          [['tag']],
        ],
      },
      modifiers: [],
    })
  const project = (cameraName: string, modelingDocument: string) => ({
    ...scene(cameraName),
    sheetsById: {
      Scene: {
        cameraName,
        staticOverrides: {byObject: {Mesh: {modelingDocument}}},
      },
    },
  })
  const original = project('Original', document(0))
  const oldRevision = '"legacy"'
  await writeFile(
    file,
    JSON.stringify({
      revision: oldRevision,
      commits: {},
      body: JSON.stringify(original),
    }),
  )
  const url = await startSceneServer(context, file)
  const compact = {[sceneGeometryHeader]: sceneGeometryVersion}
  assert.deepEqual(
    await (await fetch(url, {headers: compact})).json(),
    original,
  )

  const updated = project('Edited', document(1))
  const assets = new Map<string, Uint8Array>()
  const packed = packGeometry(updated, (id, bytes) => assets.set(id, bytes))
  assert(assets.size > 0)
  const id = assets.keys().next().value!
  const assetUrl = new URL(sceneGeometryPath + id, url)
  const commit = (base: string, commitId: string, operations: object[]) =>
    fetch(url, {
      method: 'PATCH',
      headers: {
        ...compact,
        'Content-Type': 'application/json-patch+json',
        'If-Match': base,
        'Idempotency-Key': commitId,
      },
      body: JSON.stringify(operations),
    })
  const edits = [
    {op: 'replace', path: '/sheetsById/Scene/cameraName', value: 'Edited'},
    {
      op: 'replace',
      path: '/sheetsById/Scene/staticOverrides/byObject/Mesh/modelingDocument',
      value:
        packed.sheetsById.Scene.staticOverrides.byObject.Mesh.modelingDocument,
    },
  ]
  assert.equal((await commit(oldRevision, 'edit', edits)).status, 400)
  assert.equal((await fetch(url)).headers.get('ETag'), oldRevision)
  assert.equal((await fetch(assetUrl, {method: 'HEAD'})).status, 404)
  const putAsset = (id: string, body: Uint8Array) =>
    fetch(new URL(sceneGeometryPath + id, url), {
      method: 'PUT',
      headers: {'Content-Type': 'application/octet-stream'},
      body: new Uint8Array(body),
    })
  assert.equal((await putAsset(id, new Uint8Array([1, 2, 3]))).status, 400)
  for (const [id, bytes] of assets)
    assert.equal((await putAsset(id, bytes)).status, 204)
  const saved = await commit(oldRevision, 'edit', edits)
  assert.equal(saved.status, 204)
  const revision = saved.headers.get('ETag')!
  assert.equal(
    (await commit(oldRevision, 'edit', edits)).headers.get('ETag'),
    revision,
  )

  const reopened = await startSceneServer(context, file)
  assert.deepEqual(await (await fetch(reopened)).json(), updated)
  const state = await fetch(reopened, {headers: compact})
  assert.equal(state.headers.get('ETag'), revision)
  assert.deepEqual(await state.json(), packed)
  const fileBody = JSON.parse(await readFile(file, 'utf8')).body
  const ids = [...assets.keys()].sort()
  assert.deepEqual(geometryIds(JSON.parse(fileBody)).sort(), ids)
  assert(fileBody.length < 1024)
  assert.deepEqual(
    new Uint8Array(
      await (
        await fetch(new URL(sceneGeometryPath + id, reopened))
      ).arrayBuffer(),
    ),
    assets.get(id),
  )

  const duplicate = packed.sheetsById.Scene.staticOverrides.byObject.Mesh
  const inline = updated.sheetsById.Scene.staticOverrides.byObject.Mesh
  const copies =
    Math.floor(maxSceneBytes / (JSON.stringify(inline).length + 1)) + 1
  assert.equal(
    (
      await commit(revision, 'too-many-instances', [
        {op: 'add', path: '/duplicates', value: Array(copies).fill(duplicate)},
      ])
    ).status,
    413,
  )

  const alteredReference = {
    op: 'replace',
    path: `${edits[1]!.path}/units`,
    value: 1024,
  }
  assert.equal(
    (await commit(revision, 'tampered', [alteredReference])).status,
    400,
  )
  const move = [{...edits[0], value: 'Moved'}]
  const bytes = assets.get(id)!
  await writeFile(join(`${file}.geometry`, id), new Uint8Array(bytes.length))
  assert.equal((await commit(revision, 'move', move)).status, 400)
  assert.equal(
    (await fetch(url, {headers: compact})).headers.get('ETag'),
    revision,
  )
  assert.equal((await putAsset(id, bytes)).status, 204)
  const moved = await commit(revision, 'move', move)
  assert.equal(moved.status, 204)
  const movedScene = await (await fetch(reopened, {headers: compact})).json()
  assert.deepEqual(geometryIds(movedScene).sort(), ids)
})

test('accepts requests above 8 MiB and rejects requests declared above 128 MiB', async (context) => {
  const url = await startSceneServer(context, await sceneFile(context))
  assert.equal(
    (await put(url, 'large', null, scene('x'.repeat(8 * 1024 * 1024)))).status,
    204,
  )
  const retry = await new Promise<number | undefined>((resolve, reject) => {
    const pending = request(
      url,
      {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': maxSceneBytes + 1,
          'Idempotency-Key': 'oversize',
          'If-None-Match': '*',
        },
      },
      (response) => {
        response.resume()
        resolve(response.statusCode)
      },
    )
    pending.on('error', reject)
    pending.end()
  })
  assert.equal(retry, 413)
})

function openRevisionFeed(context: TestCleanup, sceneUrl: string) {
  const url = new URL(sceneRevisionPath, sceneUrl)
  url.protocol = 'ws:'
  const socket = new WebSocket(url)
  context.after(() => socket.terminate())
  return socket
}

async function nextRevision(socket: WebSocket) {
  const [message] = await once(socket, 'message')
  return JSON.parse(String(message))
}

test(
  'publishes only new persisted revisions and sends the latest revision on reconnect',
  {timeout: 5000},
  async (context) => {
    const url = await startSceneServer(context, await sceneFile(context))
    const socket = openRevisionFeed(context, url)
    await once(socket, 'open')

    const firstNotice = nextRevision(socket)
    const seeded = await put(
      url,
      'seed',
      null,
      scene('Initial camera'),
      'first-tab',
    )
    const firstTag = seeded.headers.get('etag')
    assert.ok(firstTag)
    assert.deepEqual(await firstNotice, {
      revision: firstTag,
      clientId: 'first-tab',
    })
    const stored = await fetch(url)
    assert.equal(stored.headers.get('etag'), firstTag)
    assert.deepEqual(await stored.json(), scene('Initial camera'))

    const nextNotice = nextRevision(socket)
    assert.equal(
      (await put(url, 'seed', null, scene('Initial camera'), 'first-tab'))
        .status,
      204,
    )
    assert.equal(
      (await put(url, 'stale', null, scene('Stale camera'))).status,
      412,
    )
    const updated = await put(
      url,
      'update',
      firstTag,
      scene('New camera'),
      'second-tab',
    )
    const latestTag = updated.headers.get('etag')
    assert.ok(latestTag)
    assert.deepEqual(await nextNotice, {
      revision: latestTag,
      clientId: 'second-tab',
    })

    socket.close()
    const reconnected = openRevisionFeed(context, url)
    assert.deepEqual(await nextRevision(reconnected), {
      revision: latestTag,
      clientId: 'second-tab',
    })
  },
)
