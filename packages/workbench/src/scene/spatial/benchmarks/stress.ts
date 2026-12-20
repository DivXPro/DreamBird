import {strict as assert} from 'node:assert'
import {Mesh, PlaneGeometry, Ray, Vector3} from 'three'
import {
  createSpatialIndex,
  createSpatialQuery,
  createGeometryCache,
  createSpatialSnapshot,
} from '../index'

const ray = new Ray(new Vector3(0, 0, 5), new Vector3(0, 0, -1))
function cycle(i: number) {
  const cache = createGeometryCache(1)
  const mesh = new Mesh(new PlaneGeometry(8, 8, 32, 32))
  const capture = () => createSpatialSnapshot(mesh, {cache})
  const index = createSpatialIndex(capture())
  try {
    const query = createSpatialQuery(index)
    assert.equal(query.raycast(ray)?.distance, 5)
    mesh.position.z = 1
    mesh.geometry.attributes.position.setZ(0, 0.5)
    mesh.geometry.attributes.position.needsUpdate = true
    index.update(capture())
    assert.equal(query.raycast(ray)?.distance, 4)
    assert.equal(cache.stats().refits, 1)
    if (i % 2 === 0)
      assert.throws(() => query.raycast(ray, {timeoutMs: 0}), {
        code: 'BUDGET_EXCEEDED',
      })
    else
      assert.throws(() => query.raycast(ray, {signal: AbortSignal.abort()}), {
        code: 'ABORTED',
      })
  } finally {
    index.dispose()
    cache.dispose()
    mesh.geometry.dispose()
    assert.equal(cache.stats().bytes, 0)
  }
}
function sample() {
  assert(global.gc)
  global.gc()
  global.gc()
  return process.memoryUsage()
}
const rounds = process.argv.includes('--long') ? 200 : 10
const start = performance.now()
for (let i = 0; i < 200; i++) cycle(i)
const samples = [sample()]
for (let round = 0; round < rounds; round++) {
  for (let i = 0; i < 500; i++) cycle(i)
  samples.push(sample())
}
console.log(
  JSON.stringify({
    cycles: 500 * rounds,
    warmup: 200,
    ms: performance.now() - start,
    samples,
    peakKiB: process.resourceUsage().maxRSS,
  }),
)
for (const s of samples) {
  assert(s.arrayBuffers - samples[0].arrayBuffers < 1024 * 1024)
  assert(s.heapUsed - samples[0].heapUsed < 8 * 1024 * 1024)
}
