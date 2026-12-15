import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {Mesh, Vector3} from 'three'
import {bindKernel, InvalidGeometry} from './kernel'
import {bindMesh, topologyOf} from './mesh'
import {referenceSelection} from './references'
import {anchorsAt} from './topology'
import {
  appendEffect,
  box,
  decode,
  encode,
  initialSize,
  validEffect,
} from './document'

test('face paint survives serialization and rejects invalid or partial selections', () => {
  const effect = {
    kind: 'facePaint' as const,
    anchors: [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0],
    parts: [4],
    color: [0.5, 0.2, 1],
    material: true,
  }
  const shape = appendEffect(box, effect)
  expect(decode(encode(shape))).toEqual(shape)
  const saved = shape.effects![0]
  expect(validEffect(saved)).toBe(true)
  expect(validEffect({...saved, parts: [3]} as typeof saved)).toBe(false)
  expect(validEffect({...saved, color: [2, 0, 0]} as typeof saved)).toBe(false)
})

test('face material colors only the selected patch and rejects a stale patch', () => {
  const wasm = new WebAssembly.Module(
    readFileSync(join(__dirname, 'kernel.wasm')),
  )
  const solve = bindKernel(new WebAssembly.Instance(wasm))
  const base = solve(initialSize, box)
  const mesh = new Mesh()
  bindMesh(mesh, base)
  const role = base.triangleToFace[0]
  const anchors = anchorsAt(mesh, role, new Vector3(), 'face')!
  const reference = referenceSelection(topologyOf(mesh.geometry), anchors)
  expect(reference.refs).toHaveLength(anchors.length / 3)
  const effect = {
    kind: 'facePaint' as const,
    ...reference,
    parts: [anchors.length / 3],
    color: [1, 0, 0],
    material: true,
  }
  const painted = solve(initialSize, appendEffect(box, effect))
  expect(painted.colors).toBeDefined()
  const colors = Array.from(painted.colors as Float32Array)
  expect(
    colors.some(
      (_, i) => i % 3 === 0 && colors[i] === 1 && colors[i + 1] === 0,
    ),
  ).toBe(true)
  expect(
    colors.some(
      (_, i) =>
        i % 3 === 0 &&
        colors[i] === 1 &&
        colors[i + 1] === 1 &&
        colors[i + 2] === 1,
    ),
  ).toBe(true)
  const {refs: _refs, ...unbound} = effect
  expect(() =>
    solve(
      initialSize,
      appendEffect(box, {
        ...unbound,
        anchors: anchors.map((n: number, i: number) => (i === 0 ? n + 10 : n)),
      }),
    ),
  ).toThrow(InvalidGeometry)
})
