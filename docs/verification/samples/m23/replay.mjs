// Run from the repository root, after building the current kernel.
// No network or writes to either source tree. Fixtures are regenerated
// only when explicitly requested, and only with the original tagged code.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join, resolve} from 'node:path'
import {createRequire} from 'node:module'
import {buildSync} from 'esbuild'
import {Matrix4} from 'three'

const modeling = 'packages/workbench/src/scene/modeling'
const tags = ['v2.0.0', 'v2.1.0']
const work = mkdtempSync(join(tmpdir(), 'm23-replay-'))
const require = createRequire(import.meta.url)
function load(tag) {
  const base = tag ? join(work, modeling) : resolve(modeling)
  if (tag) {
    const archive = execFileSync('git', ['archive', tag, modeling], {
      maxBuffer: 16 * 1024 * 1024,
    })
    execFileSync('tar', ['-x', '-C', work], {input: archive})
  }
  const outfile = join(work, (tag ?? 'current') + '.cjs')
  buildSync({
    stdin: {
      contents: ['kernel', 'document', 'meshSources', 'meshParts', 'references']
        .map((name) => `export * from './${name}'`)
        .join('\n'),
      resolveDir: base,
    },
    bundle: true,
    platform: 'node',
    nodePaths: [resolve('node_modules')],
    outfile,
  })
  const api = require(outfile)
  const wasm = new WebAssembly.Instance(
    new WebAssembly.Module(readFileSync(join(base, 'kernel.wasm'))),
  )
  return {...api, wasm, solve: api.bindKernel(wasm, 0)}
}

function fixtures(tag, api) {
  const {
    box,
    initialSize,
    encode,
    appendEffect,
    meshStamp,
    meshParts,
    referenceSelection,
    solve,
  } = api
  const record = (name, shape, frames = [initialSize]) => ({
    name,
    document: encode(shape),
    frames,
  })
  if (tag === tags[0]) {
    return [
      record('loose', {
        ...box,
        wires: {
          vertices: [
            [2, 0, 1],
            [3, 1, 0],
            [2, 1, 2],
          ],
          edges: [[0, 1]],
        },
      }),
      record('seam', {
        kind: 'mesh',
        data: [
          [
            [0, 0, 0, 0, 0, 1, 0, 0],
            [1, 0, 0, 1, 0, 1, 0, 0],
            [1, 1, 0, 1, 1, 1, 0, 0],
            [0, 0, 0, 1, 1, 0, 0, 1],
            [1, 1, 0, 0, 0, 0, 0, 1],
            [0, 1, 0, 0, 1, 0, 0, 1],
          ],
          [
            [0, 1, 2, 0],
            [3, 4, 5, 1],
          ],
          [['red'], ['blue']],
        ],
      }),
      record(
        'animated-window',
        {
          ...box,
          openings: [
            {
              id: 'opening01',
              enabled: true,
              centerX: 0,
              width: 1,
              height: 1,
              bottom: 1,
            },
          ],
        },
        [4, 5, 6, 4].map((width) => ({width, height: 3, depth: 0.25})),
      ),
    ]
  }
  const row = appendEffect(box, {
    kind: 'linearArray',
    axis: 'X',
    spacing: 3,
    count: 3,
  })
  const copies = appendEffect(row, {
    kind: 'mirror',
    axis: 'Z',
    keep: true,
    offset: 2,
  })
  const selected = referenceSelection(
    solve(initialSize, copies),
    [5.5, 0, 3.5, 6.5, 0, 3.5],
  )
  assert.equal(selected.refs?.length, 2)
  const split = appendEffect(copies, {kind: 'split', ...selected})
  const inputs = [box, {...box, bevel: 0.0625}]
  const joined = meshParts(
    inputs.map((shape, i) => ({
      world: new Matrix4().makeTranslation(i * 3, 0, 0),
      packet: solve(initialSize, shape),
      roles: [0],
    })),
    'join',
  )
  const parts = inputs.map((shape, i) => ({
    key: 'source' + i,
    document: encode(shape),
    size: initialSize,
    position: {x: i * 3, y: 0, z: 0},
    rotation: {x: 0, y: 0, z: 0},
    scale: {x: 1, y: 1, z: 1},
    roles: joined.originalRoles[i],
  }))
  const assembled = joined.shapes[0]
  assembled.sources = {parts, stamp: meshStamp(assembled, parts)}
  return [
    record('modifier-refs', split, [
      initialSize,
      {width: 2, height: 2, depth: 2},
    ]),
    record('joined-sources', assembled),
  ]
}

function projection(p) {
  // Compare corner attributes together with the face tag at each position.
  // Ignore packet vertex and triangle order.
  const corners = Array.from(p.indices, (v, i) => [
    ...p.positions.subarray(3 * v, 3 * v + 3),
    ...p.uv.subarray(2 * v, 2 * v + 2),
    ...(p.colors?.subarray(3 * v, 3 * v + 3) ?? []),
    p.tags?.[p.triangleToFace[Math.floor(i / 3)]] ?? [],
  ]).sort()
  const points = Array.from(p.wires?.isolated ?? [], (i) =>
    p.positions.slice(3 * i, 3 * i + 3),
  )
  const edges = []
  for (let i = 0; i < p.edgeEndpoints.length; i += 2) {
    edges.push(
      Array.from(p.edgeEndpoints.slice(i, i + 2), (v) =>
        p.positions.slice(3 * v, 3 * v + 3).join(),
      )
        .sort()
        .join('/'),
    )
  }
  return {corners, points, edges: edges.sort()}
}

function checkLimits(api) {
  // Exercise the document parser and indexed-mesh validator independently
  // of geometric validity. The repeated triangle is never sent to WASM.
  const padded = api.encode(api.box).padEnd(262144, ' ')
  assert.ok(api.decode(padded))
  assert.equal(api.decode(padded + ' '), undefined)
  const points = [
    [0, 0],
    [1, 0],
    [0, 1],
  ].map(([x, y]) => [x, y, 0, 0, 0, 1, 1, 1])
  const triangles = Array(16384).fill([0, 1, 2, 0])
  assert.ok(api.validMesh([points, triangles, [[]]]))
  triangles.push([0, 1, 2, 0])
  assert.equal(api.validMesh([points, triangles, [[]]]), false)
}

function replay(api, cases) {
  return cases.map(({name, document, frames}) => {
    const shape = api.decode(document)
    assert.ok(shape, name)
    assert.equal(api.encode(shape), document, name)
    if (shape.sources)
      assert.equal(
        api.meshStamp(shape, shape.sources.parts),
        shape.sources.stamp,
      )
    const result = frames.map((size) => projection(api.solve(size, shape)))
    assert.equal(api.encode(shape), document, name)
    return result
  })
}

function bench(api, cases) {
  const inputs = cases.flatMap(({document, frames}) =>
    frames.map((size) => [size, api.decode(document)]),
  )
  const samples = []
  for (let i = 0; i < 110; i++) {
    const start = performance.now()
    for (const [size, shape] of inputs) api.solve(size, shape)
    if (i >= 10) samples.push(performance.now() - start)
  }
  samples.sort((a, b) => a - b)
  return {
    abi: api.modelingProtocol,
    frames: inputs.length,
    p50ms: +samples[49].toFixed(3),
    p95ms: +samples[94].toFixed(3),
    wasmBytes: api.wasm.exports.memory.buffer.byteLength,
  }
}

try {
  const cases = []
  const expected = []
  let previous
  for (const tag of tags) {
    const api = load(tag)
    checkLimits(api)
    // Legacy wires cannot connect to a box corner by sharing its coordinates.
    assert.throws(
      () =>
        api.solve(api.initialSize, {
          ...api.box,
          wires: {vertices: [[0.5, 0, 0.5]], edges: []},
        }),
      api.InvalidGeometry,
    )
    const file = new URL('./' + tag + '.json', import.meta.url)
    if (process.argv.includes('--regenerate')) {
      writeFileSync(file, JSON.stringify(fixtures(tag, api), null, 2) + '\n')
    }
    const records = JSON.parse(readFileSync(file, 'utf8'))
    cases.push(...records)
    expected.push(...replay(api, records))
    console.log(
      tag,
      records.map(({name, document}) => [name, document.length]),
    )
    previous = api
  }
  const current = load()
  checkLimits(current)
  for (const [label, api] of [
    ['v2.1.0', previous],
    ['current', current],
  ]) {
    assert.deepEqual(replay(api, cases), expected)
    console.log(label, bench(api, cases))
  }
} finally {
  rmSync(work, {recursive: true, force: true})
}
