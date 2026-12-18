// Run from the project root with node --expose-gc --import tsx scripts/bench-modeling-limit.ts
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {
  bindKernel,
  InvalidGeometry,
} from '../packages/workbench/src/scene/modeling/kernel'
import {
  appendEffect,
  box,
  initialSize,
  decode,
  encode,
} from '../packages/workbench/src/scene/modeling/document'
import {maxTriangles} from '../packages/workbench/src/scene/modeling/limits'

const geometry = (copies: number) =>
  appendEffect(box, {
    kind: 'recipe',
    code:
      'result = torus(1,0.25,128) | array(' + copies + ',(3,0,0),union=false)',
  })
const data = encode(geometry(4))
const restored = decode(data)
assert(restored)
const wasm = readFileSync('packages/workbench/src/scene/modeling/kernel.wasm')
const start = performance.now()
const kernel = new WebAssembly.Instance(new WebAssembly.Module(wasm))
const solve = bindKernel(kernel)
const values: number[] = []
let coldMs = 0
for (let i = -3; i < 20; i++) {
  const begin = performance.now()
  const packet = solve(initialSize, restored)
  const end = performance.now()
  assert.equal(packet.indices.length, 3 * maxTriangles)
  if (i === -3) coldMs = end - start
  if (i >= 0) values.push(end - begin)
}
const sorted = values.slice().sort((a, b) => a - b)
assert.throws(() => solve(initialSize, geometry(5)), InvalidGeometry)
assert.equal(solve(initialSize, restored).indices.length, 3 * maxTriangles)
global.gc?.()
console.log(
  JSON.stringify({
    triangles: maxTriangles,
    warmup: 3,
    rounds: 20,
    coldMs,
    medianMs: (sorted[9] + sorted[10]) / 2,
    p95Ms: sorted[18],
    samplesMs: values,
    peakRssKiB: process.resourceUsage().maxRSS,
    wasmCapacityBytes: (kernel.exports.memory as WebAssembly.Memory).buffer
      .byteLength,
  }),
)
