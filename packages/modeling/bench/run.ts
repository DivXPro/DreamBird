import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {readFileSync, mkdirSync, writeFileSync} from 'node:fs'
import {cpus, platform, release, totalmem, loadavg} from 'node:os'
import {join} from 'node:path'
import {REVISION} from 'three'
import {
  bindKernel,
  modelingProtocol,
} from '../../workbench/src/scene/modeling/kernel'
import type {Solid} from '../../workbench/src/scene/modeling/document'
import {reference} from './reference'
import {check} from './check'

const out = process.argv[2]
if (!out || !global.gc)
  throw Error(
    'From repo root: node --expose-gc --import tsx packages/modeling/bench/run.ts <output-directory>',
  )
mkdirSync(out, {recursive: true})
function save(name: string, data: unknown) {
  writeFileSync(join(out, name + '.json'), JSON.stringify(data, null, 2) + '\n')
}
const bytes = readFileSync('packages/workbench/src/scene/modeling/kernel.wasm')
function cgroup(name: string) {
  try {
    return readFileSync('/sys/fs/cgroup/' + name, 'utf8').trim()
  } catch {
    return null
  }
}
const env = {
  start: new Date().toISOString(),
  cpu: cpus()[0].model,
  logical: cpus().length,
  cpuMax: cgroup('cpu.max'),
  totalMemory: totalmem(),
  memoryMax: cgroup('memory.max'),
  system: platform(),
  release: release(),
  arch: process.arch,
  node: process.version,
  v8: process.versions.v8,
  three: REVISION,
  git: execFileSync('git', ['rev-parse', 'HEAD'], {encoding: 'utf8'}).trim(),
  abi: modelingProtocol,
  wasmBytes: bytes.length,
  sha256: createHash('sha256').update(new Uint8Array(bytes)).digest('hex'),
  warmup: 10,
  samples: 100,
  rounds: 3,
  units: 'ms',
  startLoad: loadavg(),
}
save('environment', env)
const moduleWasm = new WebAssembly.Module(bytes)
function kernel() {
  const instance = new WebAssembly.Instance(moduleWasm)
  const evaluate = bindKernel(instance, 0)
  return {
    run: ({shape, size}: Solid) => evaluate(size, shape),
    memory: () =>
      (instance.exports.memory as WebAssembly.Memory).buffer.byteLength,
  }
}
function wall(width = 1, height = 3): Solid {
  return {
    size: {width: 4, height, depth: 0.25},
    shape: {
      kind: 'box',
      openings: [
        {
          id: 'opening01',
          enabled: true,
          centerX: 0,
          width,
          bottom: 0,
          height: 2.25,
        },
      ],
    },
  }
}
function profile(points: number[][]): Solid {
  return {
    size: {width: 3, height: 2, depth: 3},
    shape: {
      kind: 'profile',
      points: points.map(([x, z], i) => ({id: 'p' + i, x, z})),
    },
  }
}
const l = [
  [0, 0],
  [3, 0],
  [3, 1],
  [1, 1],
  [1, 3],
  [0, 3],
]
const holes: Solid = {
  size: {width: 16, height: 16, depth: 0.25},
  shape: {
    kind: 'box',
    openings: Array.from({length: 64}, (_, i) => ({
      id: 'opening' + String(i + 1).padStart(2, '0'),
      enabled: true,
      centerX: (i % 8) * 2 - 7,
      bottom: 2 * Math.floor(i / 8) + 0.5,
      width: 1,
      height: 1,
    })),
  },
}
const cases = {
  V01: [1, 1.2, 1, 1.2].map((width) => ({
    solid: wall(width),
    volume: 3 - width * 0.5625,
  })),
  V02: [l, l.slice().reverse(), [l[0], [1, 0], ...l.slice(1)]].map((p) => ({
    solid: profile(p),
    volume: 10,
  })),
  V08: Array.from({length: 48}, (_, i) => ({
    solid: wall(1, 3 + i / 48),
    volume: 3 + i / 48 - 0.5625,
  })),
  wall64: [{solid: holes, volume: 48}],
}
const invalid = profile([
  [0, 0],
  [3, 3],
  [0, 3],
  [3, 0],
])
save('inputs', {cases, invalid})
const wasm = kernel()
const engines = {wasm: wasm.run, ts: reference}
const checks = []
for (const [name, samples] of Object.entries(cases)) {
  for (const [i, {solid, volume}] of samples.entries()) {
    const door = name === 'V01' || name === 'V08'
    const a = check(engines.wasm(solid), volume, door)
    const b = check(engines.ts(solid), volume, door)
    assert.deepEqual(a, b)
    checks.push({
      name,
      i,
      expected: volume,
      measured: a.volume,
      vertices: a.vertices,
      triangles: a.triangles,
      edges: a.edges,
      faces: a.faces.length,
      sha256: createHash('sha256').update(JSON.stringify(a)).digest('hex'),
    })
  }
}
for (const run of Object.values(engines))
  assert.throws(() => run(invalid), {crossing: [0, 2]})
save('equivalence', {checks, crossing: [0, 2]})
const clock = process.hrtime.bigint
let sink = 0
function measure(run: () => number) {
  const start = clock()
  const n = run()
  const elapsed = Number(clock() - start) / 1e6
  sink += n
  return elapsed
}
function summary(samples: number[]) {
  const sorted = samples.slice().sort((a, b) => a - b)
  const percentile = (p: number) => sorted[Math.ceil(p * sorted.length) - 1]
  return {p50: percentile(0.5), p95: percentile(0.95), max: percentile(1)}
}
const results = []
for (let round = 1; round <= 3; round++) {
  for (const [name, inputs] of Object.entries(cases)) {
    const order = Object.entries(engines)
    if (round === 2) order.reverse()
    for (const [backend, run] of order) {
      const warmup: number[] = [],
        samples: number[] = [],
        failures: unknown[] = []
      for (let i = -10; i < 100; i++) {
        const {solid} = inputs[(i < 0 ? i + 10 : i) % inputs.length]
        try {
          const ms = measure(() => run(solid).indices.length)
          ;(i < 0 ? warmup : samples).push(ms)
        } catch (error) {
          failures.push({i, error: String(error)})
        }
      }
      results.push({
        name,
        backend,
        round,
        ...summary(samples),
        warmup,
        samples,
        failures,
      })
    }
  }
}
save('samples', results)
console.table(
  results.map(({warmup, samples, failures, ...rest}) => ({
    ...rest,
    failures: failures.length,
  })),
)
assert(results.every((r) => r.failures.length === 0))
function memory() {
  global.gc!()
  global.gc!()
  return {...process.memoryUsage(), linearBytes: wasm.memory()}
}
const edits = [memory()]
for (let i = 0; i < 1000; i++) {
  const width = 1 + i / 2000
  const result = wasm.run(wall(width))
  check(result, 3 - width * 0.5625, true)
  if (i % 100 === 99) edits.push(memory())
}
function cycle() {
  const fresh = kernel()
  sink += fresh.run(holes).indices.length
  return fresh.memory()
}
const cycles = []
for (let i = 0; i < 5; i++) {
  let peak = 0
  for (let j = 0; j < 100; j++) peak = Math.max(peak, cycle())
  cycles.push({...memory(), peakPerInstance: peak})
}
save('memory', {edits, cycles, sink})
console.log({edits: [edits[0], edits.at(-1)], cycles: cycles.slice(-2)})
save('environment', {...env, end: new Date().toISOString(), endLoad: loadavg()})
