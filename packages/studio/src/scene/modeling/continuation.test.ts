import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {Mesh} from 'three'
import {bindKernel} from './kernel'
import {bindMesh} from './mesh'
import {box, decode, encode, initialSize, type Shape} from './document'
import {faceSelection} from './selection'
import {applyMeshStep, meshReferences, type MeshStep} from './meshStep'
import {resultSelection, type Selection} from './continuation'
import type {Mode} from './topology'

const solve = bindKernel(
  new WebAssembly.Instance(
    new WebAssembly.Module(readFileSync(join(__dirname, 'kernel.wasm'))),
  ),
)
function edit(mode: Mode = 'face', ids = [1]) {
  const mesh = new Mesh()
  let shape: Shape = box
  let packet = solve(initialSize)
  bindMesh(mesh, packet)
  const faces = faceSelection(mesh, () => {})
  let pick: Selection = {mode, ids, xray: true}
  faces.resume(mode, ids, true)
  return {
    faces,
    apply(step: MeshStep) {
      const state = faces.read()!
      const next = applyMeshStep(
        shape,
        state,
        meshReferences(mesh, state, step.tool),
        step,
      )
      shape = decode(encode(next))!
      const after = solve(initialSize, shape)
      pick = resultSelection(
        packet,
        after,
        faces.capture()!,
        shape.effects!.at(-1),
      )
      faces.stop()
      bindMesh(mesh, after)
      faces.resume(pick.mode, pick.ids, pick.xray)
      packet = after
      return faces.read()!
    },
  }
}
test('M18 exact output carries a cap across repeated extrude, deformation and inset', () => {
  const {apply} = edit()
  for (const step of [
    {tool: 'E', depth: 0.2, inset: 0},
    {tool: 'G', delta: [0.01, 0.01, 0.01]},
    {tool: 'I', inset: 0.05, depth: 0},
    {tool: 'E', depth: 0.15, inset: 0},
  ] as const) {
    const state = apply({
      ...step,
      ...(step.tool === 'G' ? {delta: [...step.delta]} : {}),
    } as MeshStep)
    expect(state).toMatchObject({
      mode: 'face',
      pinned: true,
      count: 1,
      xray: true,
    })
  }
})
test.each(['edge', 'vertex'] as const)(
  'M18 exact deformations preserve the picked %s',
  (mode) => {
    const {apply} = edit(mode)
    expect(apply({tool: 'G', delta: [0.03, 0.02, 0.01]})).toMatchObject({
      mode,
      count: 1,
    })
  },
)
test.each([
  [{tool: 'L', ratio: 0.5}, 'edge', 4],
  [{tool: 'B', radius: 0.1, segments: 3}, 'face', 3],
  [{tool: 'V', width: 0.1}, 'face', 1],
  [{tool: 'T'}, 'edge', 2],
] as const)(
  'M18 selects only generated features for %p',
  (step, mode, count) => {
    expect(edit('edge').apply(step)).toMatchObject({mode, count, pinned: true})
  },
)
