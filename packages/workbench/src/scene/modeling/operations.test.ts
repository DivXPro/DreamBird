import {pushFace, type FacePick} from './operations'
import {profile, type Solid} from './document'

test('push moves one boundary and preserves the world-space position of the other and the opening', () => {
  const wall: Solid = {
    size: {width: 4, height: 3, depth: 0.4},
    shape: {
      kind: 'box',
      bevel: 0.03,
      openings: [
        {
          id: 'opening01',
          width: 1,
          height: 1,
          bottom: 1,
          centerX: 0.2,
          enabled: true,
        },
      ],
    },
  }
  const normals: FacePick['normal'][] = [
    [0, 0, 1],
    [0, 0, -1],
    [1, 0, 0],
    [-1, 0, 0],
    [0, 1, 0],
    [0, -1, 0],
  ]
  for (const [role, normal] of normals.entries()) {
    const pick: FacePick = {point: [0, 0, 0], role, normal}
    const {size, shape} = pushFace(wall, pick, 0.5)
    if (shape.kind !== 'box') throw new Error()
    const o = shape.offset!,
      cut = shape.openings![0]
    expect(shape.bevel).toBe(0.03)
    expect(o.x + cut.centerX).toBeCloseTo(0.2)
    expect(o.y + cut.bottom).toBeCloseTo(1)
    const before = [0.2, 0.2, 2, 2, 3, 0]
    const after = [
      o.z + size.depth / 2,
      size.depth / 2 - o.z,
      o.x + size.width / 2,
      size.width / 2 - o.x,
      o.y + size.height,
      -o.y,
    ]
    after.forEach((n, i) =>
      expect(n).toBeCloseTo(before[i] + (i === role ? 0.5 : 0)),
    )
  }
})
test('profile side push moves its two source vertices and preserves IDs', () => {
  const ring = profile(
    [
      [0, 0],
      [2, 0],
      [2, 1],
      [0, 1],
    ].map(([x, z], i) => ({id: 'p' + i, x, z})),
    3,
  )
  const edited = pushFace(
    ring,
    {role: 513, normal: [1, 0, 0], point: [2, 0, 0]},
    0.25,
  )
  expect(edited.size.width).toBe(2.25)
  expect(edited.shape.kind === 'profile' && edited.shape.points[1]).toEqual({
    id: 'p1',
    x: 2.25,
    z: 0,
  })
})
