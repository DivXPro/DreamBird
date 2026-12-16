import {createActionEditorSession, type ActionEditorOptions} from './session'

function position(...values: number[]) {
  return {
    kind: 'position' as const,
    keys: values.map((x, i) => ({
      id: String(i),
      timeMs: 250 * i,
      value: {x, y: 0, z: 0},
    })),
  }
}

function open(options: Partial<ActionEditorOptions> = {}) {
  const onApply = jest.fn()
  const session = createActionEditorSession({
    strip: {id: 'walk', startMs: 0, sourceInMs: 0, sourceOutMs: 1000},
    durationMs: 1000,
    sceneTimeMs: 0,
    channels: [position(0, 1, 2, 3, 4)],
    sample: () => ({object: {}, bones: {}}),
    onApply,
    ...options,
  })
  return {session, onApply, keys: () => session.getSnapshot().channels[0].keys}
}

it('simplifies within tolerance, preserving hold and component curve endpoints', () => {
  const channel = position(0, 1, 2, 3, 4)
  const {session, keys} = open({
    channels: [
      {
        ...channel,
        keys: [
          channel.keys[0],
          {...channel.keys[1], interpolation: 'hold'},
          {
            ...channel.keys[2],
            componentCurves: {'position.x': {interpolation: 'linear'}},
          },
          ...channel.keys.slice(3),
        ],
      },
    ],
  })
  expect(session.refine({operation: 'simplify', tolerance: 100})).toEqual({
    before: 5,
    after: 5,
    changedChannels: 0,
  })
  expect(keys()).toHaveLength(5)
  expect(session.getSnapshot().canUndo).toBe(false)
  const noisy = open({channels: [position(0, 1.001, 2, 3, 4)]})
  noisy.session.refine({operation: 'simplify', tolerance: 0.01})
  expect(noisy.keys().map((k) => k.id)).toEqual(['0', '4'])
  noisy.session.undo()
  noisy.session.refine({operation: 'simplify', tolerance: 0.0001})
  expect(noisy.keys().map((k) => k.id)).toContain('1')
})

it('smooths a seeded bone with shortest-path quaternion interpolation without touching other channels', () => {
  const {session} = open({
    boneNames: ['Hand'],
    seedBoneKeys: () =>
      [1, 1, -1].map((w, i) => ({
        timeMs: 500 * i,
        value: {
          position: {x: i === 1 ? 10 : 0, y: 0, z: 0},
          scale: {x: 1, y: 1, z: 1},
          quaternion:
            i === 1 ? {x: 0, y: 0, z: 1, w: 0} : {x: 0, y: 0, z: 0, w},
        },
      })),
  })
  session.refine({operation: 'smooth', strength: 0.5}, 'Hand')
  expect(session.getSnapshot().channels[0]).toEqual(position(0, 1, 2, 3, 4))
  const hand = session.getSnapshot().channels[1]
  if (hand.kind !== 'bone') throw new Error('Expected bone channel')
  const {position: translation, quaternion} = hand.keys[1].value
  expect(translation.x).toBe(5)
  expect(quaternion.z).toBeCloseTo(Math.SQRT1_2)
  expect(quaternion.w).toBeCloseTo(Math.SQRT1_2)
  session.undo()
  expect(session.getSnapshot().channels).toHaveLength(1)
})

it('remaps the trimmed range and rejects collisions without partial commits', () => {
  const {session, keys, onApply} = open({
    strip: {id: 'walk', startMs: 0, sourceInMs: 250, sourceOutMs: 750},
    live: {history: jest.fn()},
  })
  expect(() => session.refine({operation: 'remap', exponent: 1000})).toThrow()
  expect(onApply).not.toHaveBeenCalled()
  session.refine({operation: 'remap', exponent: 2})
  expect(keys().map((key) => key.timeMs)).toEqual([0, 250, 375, 750, 1000])
  expect(onApply).toHaveBeenCalledTimes(1)
})

it('closes a loop between sampled trim boundaries and restores it in one undo', () => {
  const {session, keys} = open({
    strip: {id: 'walk', startMs: 0, sourceInMs: 125, sourceOutMs: 875},
  })
  session.refine({operation: 'loop'})
  expect(keys().map((key) => key.timeMs)).toEqual([
    0, 125, 250, 500, 750, 875, 1000,
  ])
  expect(keys()[1].value).toEqual({x: 0.5, y: 0, z: 0})
  expect(keys()[5].value).toEqual(keys()[1].value)
  session.undo()
  expect(keys()).toEqual(position(0, 1, 2, 3, 4).keys)
})
