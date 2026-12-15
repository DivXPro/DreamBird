import {sampleActionEditorChannels, type ActionEditorChannel} from './keys'
import {createActionEditorSession} from './session'

const xyz = (x: number) => ({x, y: 0, z: 0})

it('samples shuffled keys in both directions and preserves the first key at equal times', () => {
  const keys = Object.freeze(
    (
      [
        [300, 30],
        [100, 10],
        [700, 70],
        [0, 0],
        [500, 50],
        [100, 99],
        [200, 20],
        [400, 40],
        [600, 60],
        [0, 99],
        [700, 99],
      ] as const
    ).map(([timeMs, x], index) => ({
      id: String(index),
      timeMs,
      value: xyz(x),
    })),
  )
  const channels = [{kind: 'position', keys}] as const

  for (const [timeMs, x] of [
    [-100, 0],
    [0, 0],
    [50, 5],
    [80, 8],
    [100, 10],
    [150, 15],
    [250, 25],
    [650, 65],
    [700, 70],
    [750, 70],
    [560, 56],
    [450, 45],
    [90, 9],
  ] as const) {
    expect(
      sampleActionEditorChannels(channels, timeMs).object.position?.x,
    ).toBeCloseTo(x)
  }
})

it('interpolates bone quaternions along the shortest path and copies sampled transforms', () => {
  const start = {
    position: xyz(0),
    quaternion: {x: 0, y: 0, z: 0, w: 3},
    scale: xyz(1),
  }
  const end = {
    position: xyz(2),
    quaternion: {x: 0, y: 0, z: -2, w: -2},
    scale: xyz(3),
  }
  const channels: readonly ActionEditorChannel[] = [
    {
      kind: 'bone',
      boneName: 'Hand',
      keys: [
        {id: 'a', timeMs: 0, value: start},
        {id: 'b', timeMs: 200, value: end},
      ],
    },
  ]

  const middle = sampleActionEditorChannels(channels, 100).bones.Hand!
  const repeated = sampleActionEditorChannels(channels, 100).bones.Hand!
  expect(middle.position).toEqual(xyz(1))
  expect(middle.scale).toEqual(xyz(2))
  expect(middle.quaternion.z).toBeCloseTo(Math.sin(Math.PI / 8))
  expect(middle.quaternion.w).toBeCloseTo(Math.cos(Math.PI / 8))
  expect(repeated).toEqual(middle)
  expect(repeated.position).not.toBe(middle.position)
  expect(repeated.quaternion).not.toBe(middle.quaternion)
  expect(repeated.scale).not.toBe(middle.scale)

  const last = sampleActionEditorChannels(channels, 200).bones.Hand!
  expect(last.quaternion.z).toBeCloseTo(-Math.SQRT1_2)
  expect(last.quaternion.w).toBeCloseTo(-Math.SQRT1_2)
  expect(last.position).not.toBe(end.position)
  expect(last.scale).not.toBe(end.scale)
})

it('samples updated keys after moving, replacing, deleting, and recording in a session', () => {
  const session = createActionEditorSession({
    strip: {id: 'move', startMs: 0, sourceInMs: 0, sourceOutMs: 1000},
    durationMs: 1000,
    sceneTimeMs: 100,
    channels: [
      {
        kind: 'position',
        keys: [
          {id: 'a', timeMs: 0, value: xyz(0)},
          {id: 'b', timeMs: 200, value: xyz(10)},
          {id: 'c', timeMs: 600, value: xyz(30)},
          {id: 'd', timeMs: 1000, value: xyz(50)},
        ],
      },
    ],
    sample: () => ({object: {}, bones: {}}),
    onApply: () => undefined,
  })
  const target = {kind: 'position'} as const
  const ref = {...target, keyId: 'b'}
  const position = () => session.getSnapshot().values.object.position?.x
  const initialChannels = session.getSnapshot().channels
  expect(position()).toBeCloseTo(5)

  expect(session.moveKey(ref, 400)).toBe(true)
  session.seek(100)
  expect(position()).toBeCloseTo(2.5)

  session.seek(400)
  expect(session.setObjectPreview('position', xyz(30))).toBe(true)
  expect(session.recordKey(target)).toBe(true)
  session.seek(100)
  expect(position()).toBeCloseTo(7.5)

  expect(session.deleteKey(ref)).toBe(true)
  expect(position()).toBeCloseTo(5)

  expect(session.setObjectPreview('position', xyz(12))).toBe(true)
  expect(session.recordKey(target)).toBe(true)
  session.seek(50)
  expect(position()).toBeCloseTo(6)
  expect(
    sampleActionEditorChannels(initialChannels, 100).object.position,
  ).toEqual(xyz(5))
})
