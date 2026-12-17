import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {emptyTopology} from './editable'
import {bindTopology} from './kernel'

const wasm = new WebAssembly.Module(
  readFileSync(join(__dirname, 'kernel.wasm')),
)
const edit = bindTopology(new WebAssembly.Instance(wasm))
test('M27 diagnostics return persistent face IDs for a crossing without changing the generation', () => {
  const {mesh} = edit({
    mesh: emptyTopology(),
    expectedGeneration: 0,
    commands: [
      ...[
        [0, 0, 0],
        [1, 0, 0],
        [0, 1, 0],
        [0.2, 0.2, -1],
        [0.2, 0.2, 1],
        [0.9, 0.2, 0],
      ].map((position) => ({op: 'createVertex' as const, position})),
      {op: 'fill', vertices: [1, 2, 3]},
      {op: 'fill', vertices: [4, 5, 6]},
    ],
  })
  const checked = edit({
    mesh,
    expectedGeneration: mesh.generation,
    commands: [{op: 'inspect'}],
  })
  expect(checked.mesh).toEqual(mesh)
  expect(checked.diagnostics).toMatchObject({
    intersections: [mesh.faces.map((f) => f.id)],
    incomplete: false,
    solid: false,
  })
})
test('M27 closing the boundary of an open tetrahedron produces a clean solid', () => {
  const {mesh, diagnostics} = edit({
    mesh: emptyTopology(),
    expectedGeneration: 0,
    commands: [
      ...[
        [0, 0, 0],
        [1, 0, 0],
        [0, 1, 0],
        [0, 0, 1],
      ].map((position) => ({op: 'createVertex' as const, position})),
      {op: 'fill', vertices: [1, 3, 2]},
      {op: 'fill', vertices: [1, 2, 4]},
      {op: 'fill', vertices: [2, 3, 4]},
    ],
  })
  expect(diagnostics.boundary).toHaveLength(3)
  const result = edit({
    mesh,
    expectedGeneration: mesh.generation,
    commands: [{op: 'fill', edges: diagnostics.boundary}],
  })
  expect(result.diagnostics).toMatchObject({
    boundary: [],
    nonManifold: [],
    inconsistent: [],
    intersections: [],
    solid: true,
  })
  expect(mesh.faces).toHaveLength(3)
})
