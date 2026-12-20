import {strict as assert} from 'node:assert'
import {spawnSync} from 'node:child_process'
import {cpus} from 'node:os'
import {BoxGeometry, Mesh, PlaneGeometry, Ray, Vector3} from 'three'
import {createNodeSpatialPool} from '../node'
import {
  assertFresh,
  dependencies,
  createSpatialSnapshot,
  createGeometryCache,
  createSpatialQuery,
} from '../index'

function portable(revision = 'v1') {
  return createSpatialSnapshot(new Mesh(new BoxGeometry()), {
    sceneVersion: 'snapshot-7',
    id: () => 'prop',
    authority: {
      sceneId: 'set',
      resource: () => ({
        id: 'chair',
        geometryRevision: revision,
        materialRevision: 'fabric',
      }),
    },
  })
}
function validateProcess() {
  const result = spawnSync(
    process.execPath,
    [...process.execArgv, process.argv[1], '--child'],
    {encoding: 'utf8', timeout: 30000},
  )
  assert.equal(result.status, 0, result.stderr)
  const ref = JSON.parse(result.stdout)
  assertFresh(ref, portable())
  assert.throws(() => assertFresh(ref, portable('v2')), {
    code: 'STALE_SNAPSHOT',
  })
}
function measure(repeats: number, fn: (i: number) => void) {
  const times = Array.from({length: repeats}, (_, i) => {
    const t = performance.now()
    fn(i)
    return performance.now() - t
  }).sort((a, b) => a - b)
  return {
    repeats,
    p50: times[Math.ceil(repeats * 0.5) - 1],
    p95: times[Math.ceil(repeats * 0.95) - 1],
  }
}
function updates(triangles: number) {
  const g = new PlaneGeometry(10, 10, 100, triangles / 200)
  assert.equal(g.index!.count, triangles * 3)
  const cache = createGeometryCache()
  const capture = () => createSpatialSnapshot(g, {cache}).objects[0].bvh
  const first = capture()
  const refit = measure(5, (i) => {
    g.attributes.position.setZ(0, i + 1)
    g.attributes.position.needsUpdate = true
    const tree = capture()
    assert.equal(tree.geometry.attributes.position.getZ(0), i + 1)
  })
  assert.equal(cache.stats().refits, 5)
  assert.equal(first.geometry.attributes.position.getZ(0), 0)
  const rebuild = measure(5, (i) => {
    g.attributes.position.setZ(0, i + 6)
    g.attributes.position.needsUpdate = true
    cache.invalidate(g)
    assert.equal(capture().geometry.attributes.position.getZ(0), i + 6)
  })
  const bytes = cache.stats().bytes
  cache.dispose()
  assert.equal(cache.stats().bytes, 0)
  return {triangles, refit, rebuild, bytes}
}
function churn() {
  const cache = createGeometryCache(16, 65536)
  const cycle = measure(1000, () => {
    void createSpatialSnapshot(new PlaneGeometry(5, 5, 10, 10), {cache})
      .objects[0].bvh
    assert(cache.stats().bytes <= 65536)
  })
  const stats = cache.stats()
  assert(stats.evictions > 0)
  cache.dispose()
  assert.equal(cache.stats().bytes, 0)
  return {cycle, stats, released: cache.stats().bytes}
}
async function threads() {
  const pool = createNodeSpatialPool(1, 4)
  const times: number[] = []
  try {
    for (let i = 0; i < 11; i++) {
      const snapshot = createSpatialSnapshot(new PlaneGeometry(4, 4, 100, 50))
      const started = performance.now()
      const index = await pool.buildIndex(snapshot)
      times.push(performance.now() - started)
      const hit = createSpatialQuery(index).raycast(
        new Ray(new Vector3(0.05, 0.05, 2), new Vector3(0, 0, -1)),
      )
      assert.equal(hit?.distance, 2)
      index.dispose()
    }
    assert.equal(pool.stats().started, 1)
    const g = new PlaneGeometry(4, 4, 1000, 500)
    assert.equal(g.index!.count / 3, 1000000)
    const controller = new AbortController()
    const pending = pool.buildIndex(createSpatialSnapshot(g), {
      signal: controller.signal,
    })
    assert.equal(pool.stats().running, 1)
    await new Promise((resolve) => setTimeout(resolve, 1))
    assert.equal(pool.stats().running, 1)
    const t = performance.now()
    controller.abort()
    await assert.rejects(pending, {code: 'ABORTED'})
    const rejectionMs = performance.now() - t
    await pool.dispose()
    const stoppedMs = performance.now() - t
    const stats = pool.stats()
    assert.equal(
      stats.stopping + stats.running + stats.queued + stats.workers,
      0,
    )
    const coldMs = times.shift()
    times.sort((a, b) => a - b)
    return {
      coldMs,
      warm: {repeats: times.length, p50: times[4], p95: times[9]},
      rejectionMs,
      stoppedMs,
      stats,
    }
  } finally {
    await pool.dispose()
  }
}
async function main() {
  if (process.argv.includes('--child')) {
    console.log(JSON.stringify(dependencies(portable())))
    return
  }
  validateProcess()
  const updatesBySize = [10000, 100000, 1000000].map(updates)
  const lru = churn(),
    worker = await threads()
  console.log(
    JSON.stringify(
      {
        node: process.version,
        cpu: cpus()[0].model,
        crossProcess: true,
        updatesBySize,
        lru,
        worker,
        peakKiB: process.resourceUsage().maxRSS,
      },
      null,
      2,
    ),
  )
}
void main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
