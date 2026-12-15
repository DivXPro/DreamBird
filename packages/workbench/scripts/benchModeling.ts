// Run from repository root with pnpm exec tsx packages/workbench/scripts/benchModeling.ts
import {readFileSync} from 'node:fs'
import {cpus} from 'node:os'
import {createHash} from 'node:crypto'
import {performance} from 'node:perf_hooks'
import {bindKernel} from '../src/scene/modeling/kernel'
import {
  appendEffect,
  box,
  initialSize,
  uniformKnots,
  maxOpenings,
  type Opening,
  type Shape,
  type Dimensions,
} from '../src/scene/modeling/document'

const file = readFileSync('packages/workbench/src/scene/modeling/kernel.wasm')
const binary = new Uint8Array(file.buffer, file.byteOffset, file.byteLength)
const solve = bindKernel(
  new WebAssembly.Instance(new WebAssembly.Module(binary)),
)
function measure(
  size: Dimensions,
  input: (i: number) => Shape,
  evaluate = solve,
) {
  const rounds = []
  for (let round = 1; round <= 3; round++) {
    const samples: number[] = []
    let triangles = 0
    for (let i = -10; i < 100; i++) {
      const shape = input(i)
      const start = performance.now()
      const mesh = evaluate(size, shape)
      const ms = performance.now() - start
      if (i >= 0) samples.push(ms)
      triangles = mesh.indices.length / 3
    }
    const sorted = [...samples].sort((a, b) => a - b)
    rounds.push({
      round,
      triangles,
      p50: sorted[49],
      p95: sorted[94],
      max: sorted[99],
      samples,
    })
  }
  return rounds
}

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
  const rounds = measure(size, (i) => {
    openings[0].width = 1 + i * 0.001
    return {kind: 'box', openings}
  })
  results.push(...rounds.map((r) => ({count, ...r})))
}

// Vary the cutter transform outside the timed region, just as Studio does
// before the worker receives its local triangle stream.
const cutter = solve({width: 0.3, height: 0.6, depth: 2})
const positions = Array.from(cutter.indices).flatMap((index) =>
  Array.from(cutter.positions.subarray(index * 3, index * 3 + 3)),
)
const front = [-0.5, 0, 0.5, 0.5, 0, 0.5, 0.5, 1, 0.5, -0.5, 1, 0.5]
const bottom = front.slice(0, 6)
const middle = appendEffect(box, {kind: 'loopCut', anchors: bottom, ratio: 0.5})
// Same boolean and downstream mirror drag with and without checkpoints.
const perforated = appendEffect(box, {
  kind: 'boolean',
  operation: 'difference',
  triangles: positions.map((v, j) => Math.fround(v + [0, 0.2, 0][j % 3])),
})
const mirrorDrag = (i: number) =>
  appendEffect(perforated, {
    kind: 'mirror',
    axis: 'X',
    offset: 1 + i * 0.001,
    keep: true,
  })
const uncached = bindKernel(
  new WebAssembly.Instance(new WebAssembly.Module(binary)),
  0,
)
const rounded = appendEffect(box, {
  kind: 'fillet',
  anchors: bottom,
  radius: 0.1,
  segments: 8,
})
const openBox = appendEffect(box, {
  kind: 'meshEdit',
  op: 'deleteFaces',
  anchors: front,
  parts: [4],
})
const operations = {
  openSurfaceSlide: measure(initialSize, (i) =>
    appendEffect(openBox, {
      kind: 'meshEdit',
      op: 'vertexSlide',
      anchors: front.slice(0, 3),
      amount: 0.1 + i * 0.002,
    }),
  ),
  knife: measure(initialSize, (i) =>
    appendEffect(box, {
      kind: 'meshEdit',
      op: 'knife',
      anchors: [-0.5, 0.25, 0.5, 0.1, 0.5 + i * 0.001, 0.5, 0.5, 0.65, 0.5],
    }),
  ),
  proportionalMove: measure(initialSize, (i) =>
    appendEffect(box, {
      kind: 'move',
      anchors: front.slice(0, 3),
      delta: [0, 0.1, 0],
      radius: 1.2 + i * 0.002,
    }),
  ),
  localSubdivision: measure(initialSize, (i) =>
    appendEffect(box, {
      kind: 'meshEdit',
      op: 'subdivideEdges',
      anchors: front,
      amount: 1 + ((i + 16) % 8),
    }),
  ),

  rotateSelection: measure(initialSize, (i) =>
    appendEffect(box, {
      kind: 'rotate',
      axis: 'Z',
      anchors: front,
      angle: 10 + i * 0.1,
    }),
  ),
  scaleSelection: measure(initialSize, (i) =>
    appendEffect(box, {
      kind: 'scale',
      axis: 'XYZ',
      anchors: front,
      factor: 0.7 + i * 0.001,
    }),
  ),
  planeCut: measure(initialSize, (i) =>
    appendEffect(box, {kind: 'planeCut', axis: 'X', offset: -0.25 + i * 0.005}),
  ),

  shell: measure(initialSize, (i) =>
    appendEffect(box, {
      kind: 'shell',
      anchors: front,
      thickness: 0.1 + i * 0.001,
    }),
  ),
  fillet: measure(initialSize, (i) =>
    appendEffect(box, {
      kind: 'fillet',
      anchors: [...bottom, ...front.slice(3, 9)],
      radius: 0.1 + i * 0.001,
      segments: 8,
    }),
  ),
  filletArray: measure(initialSize, (i) =>
    appendEffect(rounded, {
      kind: 'linearArray',
      axis: 'X',
      count: 64,
      spacing: 1.5 + i * 0.001,
    }),
  ),
  nurbsSweep: measure(initialSize, (i) =>
    appendEffect(box, {
      kind: 'nurbsSweep',
      path: [0, 2, 0, 2, 2, 0, 2, 4, 0],
      segments: 32,
      degree: 3,
      weights: [1, 1 + i * 0.001, 1, 1],
      knots: uniformKnots(4, 3),
    }),
  ),
  compositeSweep: measure(initialSize, (i) =>
    appendEffect(box, {
      kind: 'compositeSweep',
      path: [0, 2, 0, 2, 2, 0, 2, 4, 0, 2, 6, 0, 0, 6, 0, 0, 8, i * 0.001],
      segments: 64,
    }),
  ),

  mirrorAfterCutCold: measure(initialSize, mirrorDrag, uncached),
  mirrorAfterCut: measure(initialSize, mirrorDrag),
  mirror: measure(initialSize, (i) =>
    appendEffect(box, {
      kind: 'mirror',
      axis: 'X',
      keep: true,
      offset: 1 + i * 0.001,
    }),
  ),
  linearArray: measure(initialSize, (i) =>
    appendEffect(box, {
      kind: 'linearArray',
      axis: 'X',
      count: 10,
      spacing: 1.5 + i * 0.001,
    }),
  ),
  radialArray: measure(initialSize, (i) =>
    appendEffect(box, {
      kind: 'radialArray',
      axis: 'Y',
      count: 8,
      radius: 3 + i * 0.001,
      step: 45,
    }),
  ),
  sweep: measure(initialSize, (i) =>
    appendEffect(box, {kind: 'sweep', path: [0, 1, 0, 2 + i * 0.001, 1, 0]}),
  ),
  bezierSweep: measure(initialSize, (i) =>
    appendEffect(box, {
      kind: 'bezierSweep',
      segments: 32,
      path: [0, 2, 0, 2, 2, 0, 2, 4, i * 0.001],
    }),
  ),
  arcSweep: measure(initialSize, (i) =>
    appendEffect(box, {
      kind: 'arcSweep',
      segments: 32,
      path: [2 - Math.SQRT2, Math.SQRT2, 0, 2 + i * 0.001, 2, 0],
    }),
  ),
  revolve: measure(initialSize, (i) =>
    appendEffect(box, {
      kind: 'revolve',
      radius: 1 + i * 0.001,
      segments: 32,
      angle: 360,
    }),
  ),
  loft: measure(initialSize, (i) =>
    appendEffect(box, {
      kind: 'loft',
      levels: [
        {x: 0, y: 1, z: 0, sx: 0.5 + i * 0.001, sz: 0.5},
        {x: 0.25, y: 2, z: 0, sx: 1, sz: 1},
      ],
    }),
  ),
  bevelEdges: measure(initialSize, (i) =>
    appendEffect(box, {
      kind: 'bevelEdges',
      anchors: [...bottom, ...front.slice(3, 9)],
      width: 0.1 + i * 0.001,
    }),
  ),
  loopCut: measure(initialSize, (i) =>
    appendEffect(box, {
      kind: 'loopCut',
      anchors: bottom,
      ratio: 0.25 + i * 0.005,
    }),
  ),
  weld: measure(initialSize, () =>
    appendEffect(box, {kind: 'weld', anchors: bottom}),
  ),
  // Measure the complete stack for derived patches, including upstream work.
  regionExtrude: measure(initialSize, (i) =>
    appendEffect(middle, {
      kind: 'faceDetail',
      parts: [4, 4],
      inset: 0,
      depth: 0.1 + i * 0.001,
      anchors: [
        -0.5, 0, 0.5, 0, 0, 0.5, 0, 1, 0.5, -0.5, 1, 0.5, 0, 0, 0.5, 0.5, 0,
        0.5, 0.5, 1, 0.5, 0, 1, 0.5,
      ],
    }),
  ),
  bridge: measure(initialSize, (i) => {
    const inset = 0.1 + i * 0.001
    const face = (z: number, d: number) =>
      [
        -0.5 + d,
        d,
        z,
        0.5 - d,
        d,
        z,
        0.5 - d,
        1 - d,
        z,
        -0.5 + d,
        1 - d,
        z,
      ].map(Math.fround)
    let shape: Shape = box
    const anchors: number[] = []
    for (const z of [0.5, -0.5]) {
      shape = appendEffect(shape, {
        kind: 'faceDetail',
        anchors: face(z, 0),
        inset,
        depth: 0,
      })
      anchors.push(...face(z, inset))
    }
    return appendEffect(shape, {kind: 'bridge', anchors, firstSize: 4})
  }),
  faceDetail: measure(initialSize, (i) =>
    appendEffect(box, {
      kind: 'faceDetail',
      anchors: front,
      inset: 0.1 + i * 0.001,
      depth: 0.2,
    }),
  ),
  edgeBevel: measure(initialSize, (i) =>
    appendEffect(box, {
      kind: 'edgeBevel',
      anchors: front.slice(0, 6),
      width: 0.1 + i * 0.001,
    }),
  ),
  difference: measure(initialSize, (i) =>
    appendEffect(box, {
      kind: 'boolean',
      operation: 'difference',
      triangles: positions.map((n, j) =>
        Math.fround(n + [i * 0.001, 0.2, 0][j % 3]),
      ),
    }),
  ),
}
console.log(
  JSON.stringify({
    node: process.version,
    cpu: cpus()[0]?.model,
    sha256: createHash('sha256').update(binary).digest('hex'),
    unit: 'ms',
    results,
    operations,
  }),
)
