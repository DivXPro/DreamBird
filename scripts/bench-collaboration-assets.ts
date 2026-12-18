import assert from 'node:assert/strict'
import {once} from 'node:events'
import {createServer} from 'node:http'
import {mkdtempSync, readFileSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {decode} from '../packages/workbench/src/scene/modeling/document'
import {maxDocumentUnits} from '../packages/workbench/src/scene/modeling/limits'
import {readScene} from '../packages/workbench/src/scene/collaboration/domainScene'
import {largeMeshScene} from '../examples/playground/devEnv/gridFixture'
import {
  createExampleHost,
  exampleScene,
} from '../examples/playground/devEnv/sharedHost'
import {geometryCache} from '../packages/workbench/src/scene/collaboration/geometryTransport'
import {bindEdit} from '../packages/workbench/src/scene/agent/editCommands'
import {importCommand} from '../packages/workbench/src/scene/collaboration/importTransport'
import {configureSharedModeling} from '../packages/workbench/src/scene/collaboration/domain'
import {createSharedEditBus} from '../packages/workbench/src/scene/collaboration/editBus'
import {
  createHeadlessSession,
  sharedHttp,
} from '../packages/workbench/src/scene/collaboration/protocol'

const rounds = Number(process.env.BENCH_ROUNDS ?? 20)
const warmup = Number(process.env.BENCH_WARMUP ?? 3)
assert(
  Number.isInteger(rounds) &&
    rounds > 0 &&
    Number.isInteger(warmup) &&
    warmup >= 0,
)
assert(global.gc, 'Run with --expose-gc')
const series = new Map<string, number[]>()
let sample = 0
function record(name: string, value: number) {
  if (sample < warmup) return
  const values = series.get(name) ?? []
  values.push(value)
  series.set(name, values)
}
async function timed<T>(name: string, fn: () => Promise<T>): Promise<T> {
  const start = performance.now()
  const result = await fn()
  record(name, performance.now() - start)
  return result
}
function report(name: string) {
  const metrics = Object.fromEntries(
    [...series].map(([key, values]) => {
      values.sort((a, b) => a - b)
      const mid = Math.floor(values.length / 2)
      return [
        key,
        {
          median:
            values.length % 2
              ? values[mid]
              : (values[mid - 1] + values[mid]) / 2,
          p95: values[Math.ceil(values.length * 0.95) - 1],
        },
      ]
    }),
  )
  console.log(
    JSON.stringify({
      name,
      rounds,
      warmup,
      metrics,
      cumulativePeakRssKiB: process.resourceUsage().maxRSS,
    }),
  )
  series.clear()
}
function memory() {
  global.gc!()
  const usage = process.memoryUsage()
  record('heapMiB', usage.heapUsed / 1048576)
  record('rssMiB', usage.rss / 1048576)
}
async function serve(state: unknown, file?: string) {
  const host = createExampleHost({state, file, now: Date.now, ttl: 30000})
  let inbound = 0,
    outbound = 0
  const totals = new WeakMap<object, {read: number; written: number}>()
  const server = createServer((req, res) => {
    const socket = req.socket
    res.on('finish', () => {
      const previous = totals.get(socket) ?? {read: 0, written: 0}
      inbound += socket.bytesRead - previous.read
      outbound += socket.bytesWritten - previous.written
      totals.set(socket, {read: socket.bytesRead, written: socket.bytesWritten})
    })
    void host.handle(req, res)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert(address && typeof address !== 'string')
  return {
    url: `http://127.0.0.1:${address.port}/collaboration`,
    traffic: () => ({inbound, outbound}),
    close: async () => {
      host.close()
      server.closeAllConnections()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    },
  }
}
async function snapshots(name: string, state: unknown) {
  const host = await serve(state)
  try {
    for (sample = 0; sample < rounds + warmup; sample++) {
      const cache = geometryCache()
      const post = async (known: string[]) => {
        const response = await fetch(host.url, {
          method: 'POST',
          headers: {
            Authorization: 'Bearer alice',
            'X-Scene-Client': crypto.randomUUID(),
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            protocol: 4,
            request: {kind: 'snapshot'},
            geometry: known,
          }),
        })
        assert.equal(response.status, 200)
        return response.arrayBuffer()
      }
      const cold = cache()
      let before = host.traffic()
      const first = await timed('coldMs', () => post(cold.known))
      const initial = await timed('coldDecodeMs', async () =>
        cold.decode(first),
      )
      assert(initial.ok && initial.snapshot)
      assert.deepEqual(initial.snapshot.state, state)
      let after = host.traffic()
      record('coldRequestWireBytes', after.inbound - before.inbound)
      record('coldResponseWireBytes', after.outbound - before.outbound)
      const hot = cache()
      assert(hot.known.length > 0)
      before = host.traffic()
      const repeat = await timed('hotMs', () => post(hot.known))
      // Include the first legacy string read, which can assemble lazy blocks.
      // Keep the original decode-only measurement for historical comparisons.
      const start = performance.now()
      const repeated = await timed('hotDecodeMs', async () =>
        hot.decode(repeat),
      )
      assert(repeated.ok && repeated.snapshot)
      const scene = repeated.snapshot.state as ReturnType<typeof largeMeshScene>
      let units = 0
      for (const item of Object.values(
        scene.sheetsById.Scene.staticOverrides.byObject,
      )) {
        if (
          'modelingDocument' in item &&
          typeof item.modelingDocument === 'string'
        )
          units += item.modelingDocument.length
      }
      assert(units > 0)
      record('hotDecodeAndReadMs', performance.now() - start)
      assert.deepEqual(repeated, initial)
      const manifestBytes = new DataView(repeat).getUint32(0)
      const manifest = JSON.parse(
        new TextDecoder().decode(new Uint8Array(repeat, 4, manifestBytes)),
      )
      assert.equal(manifest.chunks.length, 0)
      record('reusedBlocks', hot.known.length)
      after = host.traffic()
      record('hotRequestWireBytes', after.inbound - before.inbound)
      record('hotResponseWireBytes', after.outbound - before.outbound)
      memory()
    }
    report(name)
  } finally {
    await host.close()
  }
}
async function imports() {
  const input = Buffer.alloc(4 * 1024 * 1024, 'x')
  input.write(
    'v 0 0 0\nv 1 0 0\nv 0 1 0\nv 0 0 1\nf 1 3 2\nf 1 2 4\nf 2 3 4\nf 3 1 4\n#',
  )
  const edit = bindEdit('box-a', importCommand('op1', 'obj', input))
  for (sample = 0; sample < rounds + warmup; sample++) {
    const directory = mkdtempSync(join(tmpdir(), 'assets-bench-'))
    const file = join(directory, 'scene')
    const host = await serve(exampleScene(), file)
    let closed = false
    const client = createHeadlessSession({
      transport: sharedHttp(host.url, 'alice'),
      pollMs: 60000,
    })
    try {
      assert((await client.join()).ok)
      const bus = createSharedEditBus(client)
      const before = host.traffic()
      const result = await timed('importMs', () => bus.submit([edit], 0))
      assert(result.ok, JSON.stringify(result))
      const after = host.traffic()
      record('importRequestWireBytes', after.inbound - before.inbound)
      record('importResponseWireBytes', after.outbound - before.outbound)
      memory()
      await client.close()
      await host.close()
      closed = true
      const start = performance.now()
      const reopened = createExampleHost({
        state: exampleScene(),
        file,
        now: Date.now,
        ttl: 30000,
      })
      record('reopenMs', performance.now() - start)
      assert.equal(reopened.authority.record().revision, 1)
      reopened.close()
    } finally {
      if (!closed) {
        await client.close()
        await host.close()
      }
      rmSync(directory, {recursive: true, force: true})
    }
  }
  report('4MiBImport')
}
async function main() {
  const wasm = readFileSync('packages/workbench/src/scene/modeling/kernel.wasm')
  configureSharedModeling(
    new WebAssembly.Instance(new WebAssembly.Module(wasm)),
  )
  await imports()
  const grid = largeMeshScene(71)
  await snapshots('grid71', grid)
  const nearLimit = largeMeshScene(162)
  const doc = String(
    nearLimit.sheetsById.Scene.staticOverrides.byObject.Box.modelingDocument,
  )
  assert(doc.length > 0.98 * maxDocumentUnits && doc.length <= maxDocumentUnits)
  assert.equal(decode(doc)?.editable?.faces.length, 162 * 162)
  console.log(
    JSON.stringify({
      name: 'nearLimitInput',
      units: doc.length,
      maxDocumentUnits,
      triangles: 162 * 162 * 2,
    }),
  )
  await snapshots('nearLimit', nearLimit)
  const multi = structuredClone(grid)
  multi.sheetsById.Scene.staticOverrides.byObject.Lamp.modelingDocument =
    multi.sheetsById.Scene.staticOverrides.byObject.Box.modelingDocument
  const placements = multi.sheetsById.Scene.staticOverrides.byObject.Placements
  const entries = JSON.parse(String(placements.list))
  for (const entry of entries)
    if (['Box', 'Lamp'].includes(entry.key))
      entry.procedural.resourceId = 'same-grid'
  placements.list = JSON.stringify(entries)
  const scene = readScene(multi)
  assert.equal(scene.items.get('box')?.mesh, 'same-grid')
  assert.equal(scene.items.get('lamp')?.mesh, 'same-grid')
  await snapshots('sharedGridObjects', multi)
}
void main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
