import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {bindKernel} from './kernel'
import {
  decode,
  encode,
  uniformKnots,
  validEffect,
  appendEffect,
  box,
  initialSize,
  modifyStack,
  type Pattern,
} from './document'
import {
  movePattern,
  parameters,
  patternGuides,
  patternStep,
  replacePattern,
  type Parameter,
} from './patternHandles'

function controls(
  effect: Pattern,
  axis: 'X' | 'Y' | 'Z' = 'X',
  parameter?: Parameter,
  section?: number,
) {
  const solid = {shape: appendEffect(box, effect), size: initialSize}
  const step = patternStep(solid, 'op1')!
  const {guides, handles} = patternGuides(solid, step, axis, parameter, section)
  return {
    solid,
    step,
    guides,
    handles,
    move: (delta: number, index = 0, precise = false) =>
      movePattern(solid, handles[index], delta, precise)?.shape.effects?.[0],
  }
}

test('mirror and signed spacing use a fixed drag origin and support fine steps', () => {
  const mirror = controls({kind: 'mirror', axis: 'Y', keep: false, offset: 2})
  expect(mirror.guides[0].every((p) => p.y === 2)).toBe(true)
  expect(mirror.move(0.161)).toMatchObject({
    offset: 2.2,
    id: 'op1',
    keep: false,
  })
  expect(mirror.move(0.161, 0, true)).toMatchObject({offset: 2.16})
  expect(mirror.move(0)).toBe(mirror.step)
  expect(mirror.move(Infinity)).toBeUndefined()
  const line = controls({kind: 'linearArray', axis: 'Z', count: 4, spacing: -2})
  expect(line.guides[0][1].z).toBe(-6)
  expect(line.move(-0.2)).toMatchObject({spacing: -2.2, count: 4})
  expect(line.move(2)).toBeUndefined()
  expect(
    patternStep(
      {...line.solid, shape: modifyStack(line.solid.shape, 'op1', 'toggle')},
      'op1',
    ),
  ).toBeUndefined()
})

test('ring pivot and signed arc match the kernel for X and Y rotations', () => {
  const ring = {
    kind: 'radialArray',
    axis: 'X',
    step: -90,
    count: 3,
    radius: 2,
  } as const
  const x = controls(ring),
    y = controls({...ring, axis: 'Y'})
  expect(x.handles[0].point.toArray()).toEqual([0, 0, 2])
  expect(x.guides[1][32].y).toBeCloseTo(-2)
  expect(y.handles[0].point.toArray()).toEqual([2, 0, 0])
  expect(y.guides[1].at(-1)!.x).toBeCloseTo(4)
  expect(y.move(0.42)).toMatchObject({radius: 2.4, step: -90})
  expect(y.move(-2)).toBeUndefined()
})

test('sweep points and loft sections are independent and preserve custom profiles', () => {
  const path = [0, 1, 0, 2, 1, 0]
  const sweep = controls({kind: 'sweep', path}, 'Z')
  expect(sweep.move(0.3, 1)).toMatchObject({path: [0, 1, 0, 2, 1, 0.3]})
  expect(path).toEqual([0, 1, 0, 2, 1, 0])
  const first = {x: 0, y: 1, z: 0, sx: 1, sz: 1}
  const last = {
    ...first,
    y: 2,
    x: 1,
    sx: 2,
    points: [-1, -1, 0.5, -1, 0.5, 1, -1, 1],
  }
  const loft = controls({kind: 'loft', levels: [first, last]}, 'Y')
  expect(loft.guides[1][0].toArray()).toEqual([-1, 2, -1])
  expect(loft.move(1, 0)).toBeUndefined()
  expect(loft.move(-0.12, 1, true)).toMatchObject({
    levels: [first, {...last, y: 1.88}],
  })
})

test('curve controls edit individual coordinates and preview their paths', () => {
  const bezier = controls(
    {kind: 'bezierSweep', path: [1, 0, 0, 1, 2, 0, 2, 2, 0], segments: 8},
    'Y',
  )
  expect(bezier.guides[0][32].toArray()).toEqual([1, 1, 0])
  expect(bezier.move(0.3, 1)).toMatchObject({
    path: [1, 0, 0, 1, 2.3, 0, 2, 2, 0],
  })
  const arc = controls(
    {kind: 'arcSweep', path: [2, 0, 0, 1, -1, 0], segments: 8},
    'Z',
  )
  expect(arc.guides[0][0].length()).toBeCloseTo(0)
  expect(
    Math.min(...arc.guides[0].map((p) => p.distanceTo(arc.handles[0].point))),
  ).toBeLessThan(0.05)
  expect(arc.guides[0].at(-1)!.distanceTo(arc.handles[1].point)).toBeCloseTo(0)
  expect(arc.move(0.2, 1)).toMatchObject({path: [2, 0, 0, 1, -1, 0.2]})
  const degenerate = controls({
    kind: 'arcSweep',
    path: [1, 0, 0, 2, 0, 0],
    segments: 8,
  })
  expect(degenerate.guides[0]).toHaveLength(3)
})

test('revolve radius guide follows the Y axis convention', () => {
  const revolve = controls({kind: 'revolve', radius: 2, angle: 90, segments: 8})
  expect(revolve.handles[0].point.toArray()).toEqual([2, 0, 0])
  expect(revolve.guides[1].at(-1)!.z).toBeCloseTo(-revolve.guides[1][0].x)
  expect(revolve.move(0.2)).toMatchObject({radius: 2.2, angle: 90})
})

test('rational NURBS guide uses weights and edits local coordinates', () => {
  const curve = controls(
    {
      kind: 'nurbsSweep',
      path: [1, 1, 0, 2, 0, 0],
      degree: 2,
      weights: [1, 2, 1],
      knots: [0, 0, 0, 1, 1, 1],
      segments: 16,
    },
    'Z',
  )
  expect(curve.guides[0][64].x).toBeCloseTo(1)
  expect(curve.guides[0][64].y).toBeCloseTo(2 / 3)
  expect(curve.guides[0].at(-1)!.toArray()).toEqual([2, 0, 0])
  expect(curve.move(0.3, 1)).toMatchObject({
    path: [1, 1, 0, 2, 0, 0.3],
    weights: [1, 2, 1],
  })
})

test('composite guide joins cubic pieces and edits their independent controls', () => {
  const curve = controls(
    {
      kind: 'compositeSweep',
      path: [1, 0, 0, 2, 0, 0, 3, 0, 0, 4, 1, 0, 5, 1, 0, 6, 0, 0],
      segments: 16,
    },
    'Y',
  )
  expect(curve.guides[0][32].toArray()).toEqual([3, 0, 0])
  expect(curve.guides[0].at(-1)!.toArray()).toEqual([6, 0, 0])
  expect(curve.move(0.2, 3)).toMatchObject({
    path: [1, 0, 0, 2, 0, 0, 3, 0, 0, 4, 1.2, 0, 5, 1, 0, 6, 0, 0],
  })
})

test('array counts are discrete and whole rings preserve the sign of their step', () => {
  const line = controls(
    {kind: 'linearArray', axis: 'X', count: 3, spacing: -2},
    'X',
    'copies',
  )
  expect(line.handles[0].point.x).toEqual(-4)
  expect(line.handles[0].direction.x).toEqual(-1)
  expect(line.move(1.6, 0, true)).toMatchObject({count: 5, spacing: -2})
  expect(line.move(-2)).toBeUndefined()
  expect(line.move(126)).toBeUndefined()
  const ring = {
    kind: 'radialArray',
    axis: 'Y',
    radius: 2,
    count: 4,
    step: -90,
  } as const
  expect(controls(ring, 'X', 'copies').move(1)).toMatchObject({
    count: 5,
    step: -72,
  })
  expect(controls({...ring, step: -65}, 'X', 'copies').move(1)).toMatchObject({
    count: 5,
    step: -65,
  })
  const step = controls(ring, 'X', 'angleStep')
  expect(step.handles[0].point.z).toBeCloseTo(-2)
  expect(step.move(10)).toMatchObject({step: -80})
  expect(step.move(-30)).toBeUndefined()
  expect(step.move(90)).toBeUndefined()
})

test('two tilt handles rotate the full local frame and survive reopening', () => {
  const step = {kind: 'mirror', axis: 'X', offset: 2, keep: true} as const
  const first = controls(step, 'X', 'tilt0')
  const next = first.move(30)
  if (next?.kind !== 'mirror') throw Error('Expected mirror')
  const second = controls(next, 'X', 'tilt1')
  const tilted = second.move(45)
  if (tilted?.kind !== 'mirror') throw Error('Expected mirror')
  expect(tilted.tilt).toEqual([30, 45])
  const {solid, handles, guides} = controls(tilted)
  expect(handles[0].direction.x).toBeCloseTo(Math.sqrt(3 / 8))
  expect(handles[0].direction.y).toBeCloseTo(Math.sqrt(3 / 8))
  expect(handles[0].direction.z).toBeCloseTo(-0.5)
  for (const p of guides[0]) expect(p.dot(handles[0].direction)).toBeCloseTo(2)
  expect(decode(encode(solid.shape))).toEqual(solid.shape)
  expect(controls(tilted).move(0.5)).toMatchObject({
    tilt: [30, 45],
    offset: 2.5,
  })
  expect(controls(step).step).not.toHaveProperty('tilt')
  for (const tilt of [[1], [0, 361], [NaN, 0], [1, 2, 3], null, ['1', 0]]) {
    expect(validEffect({...tilted, tilt: tilt as [number, number]})).toBe(false)
  }
  expect(replacePattern(solid, {...tilted, id: 'op2'})).toBeUndefined()
})

test('rotated mirror, line and radial viewport guides agree with WASM placement', () => {
  const bytes = readFileSync(join(__dirname, 'kernel.wasm'))
  const evaluate = bindKernel(
    new WebAssembly.Instance(new WebAssembly.Module(bytes)),
  )
  const line = controls({
    kind: 'linearArray',
    axis: 'X',
    spacing: 3,
    count: 2,
    tilt: [0, 90],
  })
  const mirror = controls({
    kind: 'mirror',
    axis: 'X',
    offset: 2,
    keep: false,
    tilt: [0, 90],
  })
  const ring = controls({
    kind: 'radialArray',
    axis: 'Y',
    radius: 3,
    count: 2,
    step: 90,
    tilt: [90, 0],
  })
  expect(line.handles[0].point.y).toBeCloseTo(3)
  expect(mirror.handles[0].direction.y).toBeCloseTo(1)
  expect(ring.handles[0].point.y).toBeCloseTo(3)
  expect(ring.guides[1].at(-1)!.z).toBeCloseTo(3)
  const maximum = (solid: typeof line.solid, axis: number) =>
    Math.max(
      ...evaluate(solid.size, solid.shape).positions.filter(
        (_, i) => i % 3 === axis,
      ),
    )
  expect(maximum(line.solid, 1)).toBeCloseTo(4)
  expect(maximum(mirror.solid, 1)).toBeCloseTo(4)
  expect(maximum(ring.solid, 2)).toBeCloseTo(3)
})

test('revolve angle and all segment handles enforce native limits', () => {
  const turn = {kind: 'revolve', radius: 1, angle: 90, segments: 32} as const
  const angle = controls(turn, 'X', 'angle')
  expect(angle.handles[0].point.z).toBeCloseTo(-1.5)
  expect(angle.move(270)).toMatchObject({angle: 360})
  expect(angle.move(271)).toBeUndefined()
  expect(angle.move(-90)).toBeUndefined()
  expect(controls(turn, 'X', 'segments').move(97)).toBeUndefined()
  const curve = controls(
    {kind: 'arcSweep', path: [2, 0, 0, 1, -1, 0], segments: 8},
    'X',
    'segments',
  )
  expect(curve.move(56)).toMatchObject({segments: 64})
  expect(curve.move(57)).toBeUndefined()
  expect(curve.move(-6)).toBeUndefined()
})

test('NURBS handles include the origin weight, regenerate knots for a new degree, and protect clamped ends', () => {
  const curve: Pattern = {
    kind: 'nurbsSweep',
    path: [1, 1, 0, 2, 1, 0, 3, 0, 0, 4, 0, 0],
    degree: 2,
    knots: uniformKnots(5, 2),
    weights: [1, 1, 1, 1, 1],
    segments: 24,
  }
  const weights = controls(curve, 'X', 'weight')
  expect(weights.handles).toHaveLength(5)
  expect(weights.move(0.5)).toMatchObject({weights: [1.5, 1, 1, 1, 1]})
  expect(weights.move(-1)).toBeUndefined()
  const degree = controls(curve, 'X', 'degree')
  expect(degree.move(1)).toMatchObject({degree: 3, knots: uniformKnots(5, 3)})
  expect(degree.move(3)).toBeUndefined()
  const knot = controls(curve, 'X', 'knot')
  expect(knot.handles).toHaveLength(2)
  expect(knot.move(0.2, 1)).toMatchObject({
    knots: [0, 0, 0, 1 / 3, 0.8666666667, 1, 1, 1],
  })
  expect(knot.move(0.4)).toBeUndefined()
  expect(
    parameters(controls({...curve, degree: 4, knots: uniformKnots(5, 4)}).step),
  ).not.toContain('knot')
})

test('loft scale and vertex drags compensate for section scale and copy the inherited profile only on change', () => {
  const level = {x: 0, y: 1, z: 0, sx: 1, sz: 1}
  const upper = {...level, y: 2, sx: 2, sz: 3}
  const loft: Pattern = {kind: 'loft', levels: [level, upper]}
  expect(controls(loft, 'Y', 'sx').move(0.25, 1)).toMatchObject({
    levels: [level, {...upper, sx: 2.5}],
  })
  expect(controls(loft, 'Y', 'sz').move(-0.5)).toBeUndefined()
  const vertices = controls(loft, 'Z', 'custom', 1)
  expect(vertices.handles).toHaveLength(4)
  expect(vertices.handles[1].point.toArray()).toEqual([1, 2, -1.5])
  expect(vertices.move(0.6, 1)).toMatchObject({
    levels: [
      level,
      {...upper, points: [-0.5, -0.5, 0.5, -0.3, 0.5, 0.5, -0.5, 0.5]},
    ],
  })
  expect(upper).not.toHaveProperty('points')
})
