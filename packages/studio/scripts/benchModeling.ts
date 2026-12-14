// Run from repository root with pnpm exec tsx packages/studio/scripts/benchModeling.ts
import {readFileSync} from 'node:fs'
import {cpus} from 'node:os'
import {createHash} from 'node:crypto'
import {performance} from 'node:perf_hooks'
import {bindKernel} from '../src/scene/modeling/kernel'
import {maxOpenings, type Opening} from '../src/scene/modeling/document'

const file = readFileSync('packages/studio/src/scene/modeling/kernel.wasm')
const binary = new Uint8Array(file.buffer, file.byteOffset, file.byteLength)
const solve = bindKernel(
  new WebAssembly.Instance(new WebAssembly.Module(binary)),
)
const results = []
for (const count of [1, 8, maxOpenings]) {
  // All sill and lintel heights differ, stressing the cap grid.
  const openings: Opening[] = Array.from({length: count}, (_, i) => ({
    id: 'opening' + String(i + 1).padStart(2, '0'),
    enabled: true,
    width: 1,
    height: 1.4,
    centerX: (i - (count - 1) / 2) * 1.25,
    bottom: 0.2 + i * 0.01,
  }))
  const size = {width: count * 1.25 + 1, height: 3, depth: 0.25}
  for (let round = 1; round <= 3; round++) {
    const samples: number[] = []
    let triangles = 0
    for (let i = -10; i < 100; i++) {
      openings[0].width = 1 + i * 0.001
      const start = performance.now()
      const mesh = solve(size, {kind: 'box', openings})
      const ms = performance.now() - start
      if (i >= 0) samples.push(ms)
      triangles = mesh.indices.length / 3
    }
    const sorted = [...samples].sort((a, b) => a - b)
    results.push({
      count,
      round,
      triangles,
      p50: sorted[49],
      p95: sorted[94],
      max: sorted[99],
      samples,
    })
  }
}
console.log(
  JSON.stringify({
    node: process.version,
    cpu: cpus()[0]?.model,
    sha256: createHash('sha256').update(binary).digest('hex'),
    unit: 'ms',
    results,
  }),
)
