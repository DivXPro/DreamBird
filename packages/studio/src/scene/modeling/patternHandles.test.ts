import {
  appendEffect,
  box,
  initialSize,
  modifyStack,
  type Pattern,
} from './document'
import {movePattern, patternGuides, patternStep} from './patternHandles'

function controls(effect: Pattern, axis: 'X' | 'Y' | 'Z' = 'X') {
  const solid = {shape: appendEffect(box, effect), size: initialSize}
  const step = patternStep(solid, 'op1')!
  const {guides, handles} = patternGuides(solid, step, axis)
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
