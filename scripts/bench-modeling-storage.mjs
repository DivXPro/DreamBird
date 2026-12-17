// Local M31-A benchmark. Run with node --import tsx, one process per case.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {once} from 'node:events'
import {mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises'
import {createServer} from 'node:http'
import {createRequire} from 'node:module'
import {join} from 'node:path'
import {gridTopology} from '../examples/playground/devEnv/modeling-bench/m31-grid.mjs'

const require = createRequire(import.meta.url)
const {
  encode,
  decode,
} = require('../packages/workbench/src/scene/modeling/document.ts')
const {
  HttpPatchAdapter,
  HttpSnapshotAdapter,
  loadSceneSyncState,
} = require('../packages/workbench/src/scene/sceneSync.ts')
const {
  createSceneStateServer,
} = require('../examples/playground/devEnv/sceneStateServer.ts')
const {
  sceneStatePath,
} = require('../examples/playground/src/sceneRevisionProtocol.ts')

const [sample, storage, method] = process.argv.slice(2)
assert(['prism', 'grid'].includes(sample))
assert(['embedded', 'split'].includes(storage))
assert(['PUT', 'PATCH'].includes(method))

const project = require('../docs/verification/samples/m31/prism.json')
const objects = project.sheetsById.Scene.staticOverrides.byObject
const shape = decode(objects['Editable mesh'].modelingDocument)
if (sample === 'grid') shape.editable = gridTopology()
const placements = JSON.parse(objects.Placements.list)
const sha = (body) => createHash('sha256').update(body).digest('hex')

// The experimental sidecar is an immutable copy of the same UTF-8 document.
// Count the extra upload and verify its digest on both write and reopen.
async function upload(req, res, dir) {
  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  const bytes = Buffer.concat(chunks)
  const key = sha(bytes)
  assert.equal(req.url, '/' + key)
  await writeFile(join(dir, key), bytes, {flag: 'wx'})
  res.writeHead(204).end()
}

async function run(dir, origin) {
  let bytes = 0
  let sent
  const request = (url, init) => {
    if (init.body) bytes += Buffer.byteLength(init.body)
    if (url === origin + sceneStatePath) sent = init.method
    return fetch(url, init)
  }
  const Adapter = method === 'PATCH' ? HttpPatchAdapter : HttpSnapshotAdapter
  const adapter = new Adapter(origin + sceneStatePath, request)
  const sync = await loadSceneSyncState(adapter)
  let previous
  async function commit(doc) {
    bytes = 0
    sent = undefined
    const start = performance.now()
    let document = doc
    if (storage === 'split') {
      if (doc !== previous) {
        const key = sha(doc)
        const reply = await request(origin + '/' + key, {
          method: 'PUT',
          body: doc,
        })
        assert.equal(reply.status, 204)
        document = 'sha256:' + key
      } else {
        document = objects['Editable mesh'].modelingDocument
      }
    }
    objects['Editable mesh'].modelingDocument = document
    await sync.onStateChange(project)
    const ms = performance.now() - start
    assert.equal(sent, previous ? method : 'PUT')
    previous = doc
    assert(bytes > 0)
    return {ms, bytes}
  }

  async function verify(doc) {
    const loaded = await adapter.load()
    assert.deepEqual(loaded.content, project)
    let text =
      loaded.content.sheetsById.Scene.staticOverrides.byObject['Editable mesh']
        .modelingDocument
    if (storage === 'split') {
      const key = text.slice('sha256:'.length)
      text = await readFile(join(dir, key), 'utf8')
      assert.equal(sha(text), key)
    }
    assert.equal(text, doc)
    // Synthetic stress payload only, never a loadable Workbench document.
    assert.equal(!!decode(text), sample === 'prism')
  }

  let doc = encode(shape)
  const units = doc.length
  const initial = await commit(doc)
  await verify(doc)
  const edits = []
  const moves = []
  const vertices = shape.editable.vertices
  for (let i = 0; i < 35; i++) {
    const dx = i % 2 ? 1 : -1
    if (sample === 'prism') {
      for (const vertex of vertices) vertex.position[0] -= dx * 0.5
    } else {
      vertices[0].position[0] += dx * 0.01
    }
    shape.editable.generation++
    doc = encode(shape)
    const edit = await commit(doc)
    placements[0].position.x -= dx
    objects.Placements.list = JSON.stringify(placements)
    const move = await commit(doc)
    if (i >= 5) {
      edits.push(edit)
      moves.push(move)
    }
  }
  await verify(doc)
  function stats(values) {
    const bytes = values.map((v) => v.bytes)
    const sorted = values.map((v) => v.ms).sort((a, b) => a - b)
    return {
      minBytes: Math.min(...bytes),
      maxBytes: Math.max(...bytes),
      p95Ms: +sorted[Math.ceil(sorted.length * 0.95) - 1].toFixed(3),
    }
  }
  console.log(
    JSON.stringify({
      sample,
      storage,
      method,
      units,
      initialBytes: initial.bytes,
      edit: stats(edits),
      move: stats(moves),
      peakKiB: process.resourceUsage().maxRSS,
    }),
  )
}

await mkdir('.tmp', {recursive: true})
const dir = await mkdtemp('.tmp/m31-')
const {middleware} = createSceneStateServer(join(dir, 'state.json'))
const server = createServer((req, res) => {
  if (req.method === 'PUT' && /^\/[0-9a-f]{64}$/.test(req.url)) {
    upload(req, res, dir).catch((error) => {
      console.error(error)
      res.writeHead(500).end()
    })
  } else {
    middleware(req, res, () => res.writeHead(404).end())
  }
})
try {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  await run(dir, 'http://127.0.0.1:' + server.address().port)
} finally {
  server.close()
  await rm(dir, {recursive: true, force: true})
}
