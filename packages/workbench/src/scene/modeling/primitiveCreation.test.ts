import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {bindKernel} from './kernel'
import {primitiveKinds, primitiveSolid} from './primitiveModel'
import {validOperation} from './recipes'

describe('primitive creation', () => {
  it('creates editable operations for each primitive', () => {
    for (const kind of primitiveKinds) {
      const solid = primitiveSolid(kind, {width: 2, height: 3, depth: 2})
      const effect = solid.shape.effects![0]
      expect(effect.kind).toBe('operation')
      if (effect.kind === 'operation') expect(validOperation(effect)).toBe(true)
    }
  })
  it('keeps custom text in the editable primitive', () => {
    const solid = primitiveSolid(
      'text3d',
      {width: 2, height: 1, depth: 2},
      16,
      'Workbench',
    )
    expect(solid.shape.effects?.[0]).toMatchObject({
      op: 'text3d',
      params: {text: 'Workbench'},
    })
  })
  it('rejects invalid dimensions', () => {
    expect(() =>
      primitiveSolid('cyl', {width: 0, height: 1, depth: 1}),
    ).toThrow()
  })
})

test.each(primitiveKinds)('%s evaluates through the bundled kernel', (kind) => {
  const module = new WebAssembly.Module(
    readFileSync(join(__dirname, 'kernel.wasm')),
  )
  const solve = bindKernel(new WebAssembly.Instance(module))
  const solid = primitiveSolid(kind, {width: 2, height: 1, depth: 2}, 8)
  const packet = solve(solid.size, solid.shape)
  expect(packet.indices.length).toBeGreaterThan(0)
})
