import {gridTopology} from '../examples/playground/devEnv/modeling-bench/m31-grid.mjs'
import {bindTopology} from '../packages/workbench/src/scene/modeling/kernel'
import {encodeTopology} from '../packages/workbench/src/scene/modeling/topologyBinary'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import assert from 'node:assert/strict'
const path = 'packages/workbench/src/scene/modeling/kernel.wasm'
const mesh = gridTopology()
const ref = process.argv[2] ?? '4be25962'
assert(/^[a-f0-9]{7,40}$/.test(ref), 'Expected a Git commit hash')
const binaries = [
  execFileSync('git', ['show', ref + ':' + path], {maxBuffer: 16000000}),
  readFileSync(path),
]
const wasm = binaries.map(
  (b) => new WebAssembly.Instance(new WebAssembly.Module(b)),
)
const kernels = wasm.map((w) => bindTopology(w))
console.log(
  JSON.stringify({
    node: process.version,
    meshDBT1Bytes: encodeTopology(mesh).length,
    sha256: binaries.map((b) => createHash('sha256').update(b).digest('hex')),
    warmup: 4,
    rounds: 30,
  }),
)
for (const changeBase of [false, true]) {
  const samples: number[][] = [[], []],
    memory: number[][] = []
  for (let i = -4; i < 30; i++) {
    if (changeBase) mesh.vertices[0].position[2] = (i + 5) / 100000
    const commands = [
      {
        op: 'transform' as const,
        selection: {vertices: [1]},
        matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -(i + 5) / 1000, 0, 0, 1],
      },
    ]
    const outputs = (i % 2 ? [1, 0] : [0, 1]).map((j) => {
      const t = performance.now()
      const r = kernels[j]({mesh, commands, expectedGeneration: 0})
      if (i >= 0) samples[j].push(performance.now() - t)
      return r
    })
    assert.deepStrictEqual(outputs[0], outputs[1])
    assert.equal(outputs[0].triangles.length, 10000)
    if (i % 5 === 0)
      memory.push(
        wasm.map(
          (w) => (w.exports.memory as WebAssembly.Memory).buffer.byteLength,
        ),
      )
  }
  console.log(
    JSON.stringify({
      changeBase,
      memory,
      results: samples.map((s) => {
        const sorted = s.slice().sort((a, b) => a - b)
        return {
          medianMs: (sorted[14] + sorted[15]) / 2,
          p95Ms: sorted[28],
          samples: s,
        }
      }),
    }),
  )
}
