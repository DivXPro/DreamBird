import {
  createActionEditorSession,
  isActionEditorChannels,
  mapActionEditorTime,
  sampleActionEditorChannels,
  type ActionEditorChannel,
  type ActionEditorOptions,
} from './session'

const xyz = (x: number, y = 0, z = 0) => ({x, y, z})
const bone = (x: number) => ({
  position: xyz(x),
  quaternion: {x: 0, y: 0, z: 0, w: 1},
  scale: xyz(1, 1, 1),
})
const frameMs = 1000 / 30
const strip = {
  id: 'walk',
  startMs: frameMs,
  sourceInMs: 0,
  sourceOutMs: 32 * frameMs,
  repeat: 5,
}

function open(overrides: Partial<ActionEditorOptions> = {}) {
  const onApply = jest.fn()
  const onClose = jest.fn()
  const sourceTimeAt = jest.fn((sceneMs: number) => sceneMs - strip.startMs)
  const session = createActionEditorSession({
    strip,
    durationMs: 1200,
    sceneTimeMs: 9 * frameMs,
    sourceTimeAt,
    channels: [
      {kind: 'position', keys: [{id: 'start', timeMs: 0, value: xyz(2)}]},
      {kind: 'scale', keys: [{id: 'size', timeMs: 0, value: xyz(1, 1, 1)}]},
    ],
    boneNames: ['Hand'],
    sample: (timeMs) => ({object: {}, bones: {Hand: bone(timeMs / 100)}}),
    referenceCount: 2,
    onApply,
    onClose,
    ...overrides,
  })
  return {session, onApply, onClose, sourceTimeAt}
}

it('records changed bones together at the local frame without selecting or saving', () => {
  const {session, onApply} = open({
    channels: [],
    sample: () => ({
      object: {},
      bones: {Arm: bone(1), Hand: bone(2), Head: bone(3)},
    }),
    seedBoneKeys: () =>
      [0, 300, 600].map((timeMs) => ({timeMs, value: bone(0)})),
  })
  session.seek(300)
  const listener = jest.fn()
  session.subscribe(listener)
  const sameHead = {...bone(3), quaternion: {x: 0, y: 0, z: 0, w: -1}}
  expect(
    session.recordBonePose({Arm: bone(4), Hand: bone(5), Head: sameHead}),
  ).toBe(2)
  expect(listener).toHaveBeenCalledTimes(1)
  expect(session.getSnapshot().selectedBone).toBeNull()
  const channels = session.getSnapshot().channels
  expect(channels).toMatchObject([
    {
      boneName: 'Arm',
      keys: [{timeMs: 0}, {timeMs: 300, value: bone(4)}, {timeMs: 600}],
    },
    {
      boneName: 'Hand',
      keys: [{timeMs: 0}, {timeMs: 300, value: bone(5)}, {timeMs: 600}],
    },
  ])
  expect(session.recordBonePose({Arm: bone(4), Head: sameHead})).toBe(0)
  session.seek(400)
  expect(session.recordBonePose({Arm: bone(6)})).toBe(1)
  expect(
    session.getSnapshot().channels[0]!.keys.map((key) => key.timeMs),
  ).toEqual([0, 300, 400, 600])
  expect(onApply).not.toHaveBeenCalled()
  session.apply()
  expect(onApply).toHaveBeenCalledTimes(1)
})

it('records bones that were not present in the seeded action', () => {
  const {session, onApply} = open({
    channels: [],
    sample: () => ({object: {}, bones: {}}),
    boneNames: ['RightArm'],
  })
  expect(session.recordBonePose({RightArm: bone(9)})).toBe(1)
  expect(session.getSnapshot().channels).toMatchObject([
    {
      kind: 'bone',
      boneName: 'RightArm',
      keys: [{timeMs: 8 * frameMs, value: bone(9)}],
    },
  ])
  expect(onApply).not.toHaveBeenCalled()
})

it('enters the matching loop and clamps scene times outside the strip', () => {
  for (const frame of [9, 41, 73, 105, 137]) {
    const position = mapActionEditorTime(strip, frame * frameMs)
    expect(position.localTimeMs).toBeCloseTo(8 * frameMs)
    expect(position.iteration).toBe((frame - 9) / 32 + 1)
  }
  expect(mapActionEditorTime(strip, 0)).toMatchObject({
    localTimeMs: 0,
    iteration: 1,
    phase: 'before',
  })
  expect(mapActionEditorTime(strip, 32 * frameMs).localTimeMs).toBeCloseTo(
    31 * frameMs,
  )
  expect(mapActionEditorTime(strip, 33 * frameMs)).toMatchObject({
    localTimeMs: 0,
    iteration: 2,
    phase: 'inside',
  })
  for (const frame of [161, 162]) {
    expect(mapActionEditorTime(strip, frame * frameMs)).toMatchObject({
      localTimeMs: strip.sourceOutMs,
      iteration: 5,
      phase: 'after',
    })
  }
  const sourceTimeAt = jest.fn(() => 8 * frameMs)
  const {session} = open({sceneTimeMs: 73 * frameMs, sourceTimeAt})
  expect(sourceTimeAt).toHaveBeenCalledWith(73 * frameMs)
  const snapshot = session.getSnapshot()
  expect(snapshot.localTimeMs).toBeCloseTo(8 * frameMs)
  expect(snapshot.entry).toMatchObject({iteration: 3, repeat: 5})
})

it('accepts a source out point rounded just past the float32 clip duration', () => {
  const {session} = open({
    strip: {...strip, startMs: 0, repeat: 5},
    durationMs: Math.fround(strip.sourceOutMs / 1000) * 1000,
    sceneTimeMs: 72 * frameMs,
    sourceTimeAt: undefined,
  })

  const snapshot = session.getSnapshot()
  expect(snapshot.localTimeMs).toBeCloseTo(8 * frameMs)
  expect(snapshot.entry).toMatchObject({iteration: 3, repeat: 5})
})

it('stages edits, records one channel, and updates a key without changing its ID', () => {
  const {session, onApply, onClose} = open()
  session.seek(300)
  session.setObjectPreview('position', xyz(5))
  session.setObjectPreview('scale', xyz(3, 3, 3))
  expect(session.getSnapshot().values.object.position).toEqual(xyz(5))
  expect(session.getSnapshot().channels[0].keys).toHaveLength(1)

  session.recordKey({kind: 'position'})
  const original = session.getSnapshot().channels[0].keys[1]
  session.setObjectPreview('position', xyz(6))
  session.recordKey({kind: 'position'})
  expect(session.getSnapshot().channels[0].keys[1]).toEqual({
    id: original.id,
    timeMs: 300,
    value: xyz(6),
  })

  session.seek(0)
  expect(session.getSnapshot()).toMatchObject({
    discardedPreview: true,
    values: {object: {position: xyz(2), scale: xyz(1, 1, 1)}},
  })
  session.apply()
  session.apply()
  expect(onApply).toHaveBeenCalledTimes(1)
  expect(onApply).toHaveBeenCalledWith({
    stripId: 'walk',
    scope: 'strip',
    channels: session.getSnapshot().channels,
  })
  expect(onClose).toHaveBeenCalledWith('applied')
  expect(session.getSnapshot().entry.sceneTimeMs).toBe(9 * frameMs)
})

it('selects exact key time, rejects collisions, moves and deletes keys', () => {
  const {session} = open()
  session.seek(450)
  session.setObjectPreview('position', xyz(5))
  session.recordKey({kind: 'position'})
  const ref = session.getSnapshot().selectedKey!
  session.seek(900)
  session.selectKey(ref)
  expect(session.getSnapshot().localTimeMs).toBe(450)
  expect(session.moveKey(ref, 0)).toBe(false)
  expect(session.moveKey(ref, 1500)).toBe(false)
  expect(session.moveKey(ref, 750)).toBe(true)
  expect(session.getSnapshot().localTimeMs).toBe(750)
  expect(session.deleteKey(ref)).toBe(true)
  expect(session.deleteKey({kind: 'position', keyId: 'start'})).toBe(false)
  expect(session.getSnapshot().selectedKey).toBeNull()
})

it('records only the selected bone and preserves seeded motion and other bones', () => {
  const {session, onApply} = open({
    seedBoneKeys: () => [
      {timeMs: 0, value: bone(0)},
      {timeMs: 600, value: bone(6)},
    ],
    sample: (timeMs) => ({
      object: {},
      bones: {Hand: bone(timeMs / 100), Foot: bone(10)},
    }),
  })
  session.seek(300)
  session.selectBone('Hand')
  session.setBonePreview('Hand', bone(9))
  expect(session.getSnapshot().values.bones).toMatchObject({
    Hand: bone(9),
    Foot: bone(10),
  })
  session.recordKey({kind: 'bone', boneName: 'Hand'})
  session.seek(450)
  expect(session.getSnapshot().values.bones.Hand).toEqual(bone(7.5))
  session.apply('all')
  expect(onApply).toHaveBeenCalledTimes(1)
  expect(onApply.mock.calls[0][0]).toMatchObject({
    scope: 'all',
    channels: expect.arrayContaining([
      {
        kind: 'bone',
        boneName: 'Hand',
        keys: [0, 300, 600].map((timeMs) => expect.objectContaining({timeMs})),
      },
    ]),
  })
})

it('cancels without saving and keeps a failed apply open for retry', () => {
  const rejected = new Error('Conflict')
  const onApply = jest.fn().mockImplementationOnce(() => {
    throw rejected
  })
  const {session, onClose} = open({onApply})
  session.setObjectPreview('position', xyz(10))
  session.recordKey({kind: 'position'})
  expect(() => session.apply()).toThrow(rejected)
  expect(session.getSnapshot().status).toBe('open')
  session.apply()
  expect(onClose).toHaveBeenCalledWith('applied')

  const cancelled = open()
  cancelled.session.recordKey({kind: 'position'})
  cancelled.session.cancel()
  expect(cancelled.onApply).not.toHaveBeenCalled()
  expect(cancelled.onClose).toHaveBeenCalledWith('cancelled')
})

it('leaves persistence alone after recording and then removing a new key', () => {
  const {session, onApply} = open()
  session.setObjectPreview('position', xyz(8))
  session.recordKey({kind: 'position'})
  session.deleteKey(session.getSnapshot().selectedKey!)
  expect(session.getSnapshot().isDirty).toBe(false)
  session.apply()
  expect(onApply).not.toHaveBeenCalled()
})

it('allows the first key of an enabled object channel and restores the recorded value on selection', () => {
  const {session} = open({
    channels: [],
    objectChannels: ['position'],
    sample: () => ({object: {position: xyz(2)}, bones: {}}),
  })
  expect(session.setObjectPreview('scale', xyz(1, 1, 1))).toBe(false)
  expect(session.setObjectPreview('position', xyz(4))).toBe(true)
  expect(session.recordKey({kind: 'position'})).toBe(true)
  const ref = session.getSnapshot().selectedKey!
  session.setObjectPreview('position', xyz(8))
  session.selectKey(ref)
  expect(session.getSnapshot().values.object.position).toEqual(xyz(4))
  expect(session.getSnapshot().discardedPreview).toBe(true)
})

it('validates serializable channels and interpolates shuffled keys without mutation', () => {
  const channels: ActionEditorChannel[] = [
    {
      kind: 'position',
      keys: [
        {id: 'end', timeMs: 200, value: xyz(4)},
        {id: 'start', timeMs: 0, value: xyz(0)},
      ],
    },
    {
      kind: 'quaternion',
      keys: [
        {id: 'a', timeMs: 0, value: {x: 0, y: 0, z: 0, w: 1}},
        {id: 'b', timeMs: 200, value: {x: 0, y: 0, z: -1, w: 0}},
      ],
    },
  ]
  expect(
    isActionEditorChannels(JSON.parse(JSON.stringify(channels)), 200),
  ).toBe(true)
  expect(isActionEditorChannels(channels, 199)).toBe(false)
  expect(isActionEditorChannels([...channels, channels[0]])).toBe(false)
  expect(isActionEditorChannels([{kind: 'scale', keys: []}])).toBe(false)
  expect(
    isActionEditorChannels([
      {kind: 'position', keys: [{id: 'bad', timeMs: 0, value: xyz(Infinity)}]},
    ]),
  ).toBe(false)
  const {position, quaternion} = sampleActionEditorChannels(
    channels,
    100,
  ).object
  expect(position).toEqual(xyz(2))
  expect(quaternion?.z).toBeCloseTo(-Math.SQRT1_2)
  expect(quaternion?.w).toBeCloseTo(Math.SQRT1_2)
  expect(sampleActionEditorChannels(channels, 300).object.position).toEqual(
    xyz(4),
  )
  expect(channels[0].keys[0].id).toBe('end')
})

it('navigates, duplicates and edits keys atomically with isolated undo and redo', () => {
  const {session, onApply} = open()
  const start = {kind: 'position', keyId: 'start'} as const
  expect(session.navigateKey(-1)).toBe(true)
  expect(session.getSnapshot().selectedKey).toEqual(start)
  expect(session.duplicateKey(start, 0)).toBe(false)
  expect(session.duplicateKey(start, 1300)).toBe(false)
  expect(session.getSnapshot().canUndo).toBe(false)
  expect(session.duplicateKey(start, 500)).toBe(true)
  const duplicate = session.getSnapshot().selectedKey!
  expect(duplicate.keyId).not.toBe(start.keyId)
  expect(session.navigateKey(-1, start)).toBe(true)
  expect(session.navigateKey(1, {kind: 'scale'})).toBe(false)
  expect(session.navigateKey(1, start)).toBe(true)
  expect(session.getSnapshot().selectedKey).toEqual(duplicate)
  expect(session.setInterpolation(start, 'bezier', [0.25, 0, 1.2, 1])).toBe(
    false,
  )
  expect(session.setInterpolation(start, 'hold')).toBe(true)
  expect(session.setInterpolation(start, 'hold')).toBe(true)
  expect(session.undo()).toBe(true)
  expect(session.getChannel(start)?.keys[0]!.interpolation).toBeUndefined()
  expect(session.undo()).toBe(true)
  expect(session.getSnapshot()).toMatchObject({
    isDirty: false,
    canUndo: false,
    canRedo: true,
    selectedKey: start,
  })
  expect(session.redo()).toBe(true)
  expect(session.getSnapshot().selectedKey).toEqual(duplicate)
  expect(session.moveKey(duplicate, 800)).toBe(true)
  expect(session.redo()).toBe(false)
  expect(session.deleteKey(duplicate)).toBe(true)
  expect(session.undo()).toBe(true)
  expect(session.getChannel(start)?.keys[1]!.timeMs).toBe(800)
  expect(session.cancel()).toBe(true)
  expect(session.getSnapshot()).toMatchObject({
    isDirty: false,
    canUndo: false,
    canRedo: false,
  })
  expect(session.redo()).toBe(false)
  expect(onApply).not.toHaveBeenCalled()
})

it('preserves seeded bone interpolation across updates and undo', () => {
  const {session, onApply} = open({
    channels: [],
    seedBoneKeys: () =>
      [0, 500].map((timeMs) => ({timeMs, value: bone(timeMs)})),
  })
  const target = {kind: 'bone', boneName: 'Hand'} as const
  session.selectBone('Hand')
  expect(session.navigateKey(-1)).toBe(true)
  const start = session.getSnapshot().selectedKey!
  session.setInterpolation(start, 'hold')
  session.setBonePreview('Hand', bone(10))
  session.recordKey(target)
  session.seek(250)
  expect(session.getSnapshot().values.bones.Hand!.position.x).toEqual(10)
  session.undo()
  session.seek(250)
  expect(session.getSnapshot().values.bones.Hand!.position.x).toEqual(0)
  session.redo()
  session.seek(500)
  expect(session.getSnapshot().values.bones.Hand!.position.x).toEqual(500)
  session.apply('all')
  expect(onApply.mock.calls[0][0]).toMatchObject({
    scope: 'all',
    channels: [
      {keys: [{interpolation: 'hold', value: bone(10)}, {timeMs: 500}]},
    ],
  })
})

describe('action keyframe selections', () => {
  const first = {kind: 'position', keyId: 'start'} as const
  const second = {kind: 'position', keyId: 'two'} as const
  const size = {kind: 'scale', keyId: 'start'} as const
  const channels: ActionEditorChannel[] = [
    {
      kind: 'position',
      keys: [
        {
          id: 'start',
          timeMs: 100,
          value: xyz(1),
          interpolation: 'bezier',
          handles: [0.2, 0.3, 0.7, 1],
        },
        {id: 'two', timeMs: 200, value: xyz(3)},
        {id: 'end', timeMs: 1100, value: xyz(7)},
      ],
    },
    {
      kind: 'scale',
      keys: [
        {id: 'start', timeMs: 100, value: xyz(1), interpolation: 'hold'},
        {id: 'end', timeMs: 500, value: xyz(2)},
      ],
    },
  ]
  it('rejects partial matches, toggles across channels and undoes an overlapping move in one step', () => {
    const {session} = open({channels})
    expect(session.selectKeys([size, {...first, keyId: 'missing'}])).toBe(false)
    expect(session.getSnapshot().selectedKeys).toEqual([])
    session.selectKey(first)
    session.selectKey(size, true)
    session.selectKey(second, true)
    session.selectKey(size, true)
    expect(session.getSnapshot().selectedKeys).toEqual([first, second])
    session.selectKeys([first, first, second, size])
    expect(session.getSnapshot().selectedKeys).toEqual([first, second, size])
    expect(session.moveKeys(400)).toBe(false)
    expect(session.moveKeys(-110)).toBe(false)
    expect(session.moveKeys(NaN)).toBe(false)
    expect(session.getSnapshot().canUndo).toBe(false)
    expect(session.moveKeys(100)).toBe(true)
    expect(
      session.getSnapshot().channels.map((c) => c.keys.map((k) => k.timeMs)),
    ).toEqual([
      [200, 300, 1100],
      [200, 500],
    ])
    expect(session.undo()).toBe(true)
    expect(session.getSnapshot()).toMatchObject({
      channels,
      selectedKeys: [first, second, size],
      canUndo: false,
    })
    expect(session.redo()).toBe(true)
    expect(session.getSnapshot().localTimeMs).toBe(200)
  })

  it('copies original values and curves at relative offsets across edits, with fresh ids', () => {
    const {session, onApply} = open({channels})
    session.selectKeys([second, first, size])
    expect(session.copyKeys()).toBe(true)
    expect(session.getSnapshot().canUndo).toBe(false)
    session.setInterpolation(first, 'hold')
    expect(session.pasteKeys(500)).toBe(false)
    session.seek(600)
    expect(session.pasteKeys()).toBe(true)
    const copied = session.getSnapshot().selectedKeys
    expect(copied).toHaveLength(3)
    expect(new Set(copied.map((k) => k.keyId)).size).toBe(3)
    expect(session.getSnapshot().channels[0]!.keys[2]).toEqual({
      ...channels[0]!.keys[0],
      id: copied[1]!.keyId,
      timeMs: 600,
    })
    expect(session.getSnapshot().channels[0]!.keys[3]!.timeMs).toBe(700)
    expect(session.getSnapshot().channels[1]!.keys[2]).toMatchObject({
      timeMs: 600,
      interpolation: 'hold',
    })
    expect(session.deleteKeys()).toBe(true)
    expect(session.getSnapshot().selectedKeys).toEqual([])
    expect(session.undo()).toBe(true)
    expect(session.getSnapshot().selectedKeys).toEqual(copied)
    expect(session.apply()).toBe(true)
    expect(onApply).toHaveBeenCalledTimes(1)
    expect(session.pasteKeys(350)).toBe(false)
    expect(session.selectKeys([first])).toBe(false)
  })

  it('scales around the playhead, rejects collisions after snapping and allows subframes', () => {
    const {session} = open({channels, framesPerSecond: 10})
    session.seek(100)
    session.selectKeys([first, second, size])
    expect(session.scaleKeys(0.1)).toBe(false)
    expect(session.scaleKeys(0)).toBe(false)
    expect(session.scaleKeys(2)).toBe(true)
    expect(session.getSnapshot().channels[0]!.keys[1]!.timeMs).toBe(300)
    expect(session.duplicateKeys(271)).toBe(true)
    expect(
      session.getSnapshot().channels[0]!.keys.map((k) => k.timeMs),
    ).toEqual([100, 300, 400, 600, 1100])
    expect(session.setSnapToFrame(false)).toBe(true)
    expect(session.moveKeys(5.5)).toBe(true)
    expect(session.getSnapshot().channels[0]!.keys[2]!.timeMs).toBe(405.5)
    expect(session.scaleKeys(2, 400)).toBe(true)
    expect(session.getSnapshot().channels[0]!.keys[2]!.timeMs).toBe(411)
  })

  it('protects required channels, including source bones, and restores lazy sources on undo', () => {
    const {session} = open({
      channels,
      seedBoneKeys: () => [
        {timeMs: 100, value: bone(1)},
        {timeMs: 200, value: bone(2)},
      ],
    })
    const hand = {kind: 'bone', boneName: 'Hand'} as const
    const refs = session
      .getChannel(hand)!
      .keys.map(({id}) => ({...hand, keyId: id}))
    session.selectKeys([...refs, first])
    expect(session.canDeleteKeys()).toBe(false)
    expect(session.deleteKeys()).toBe(false)
    session.selectKeys([size, {...size, keyId: 'end'}, first])
    expect(session.deleteKeys()).toBe(false)
    expect(session.getSnapshot().isDirty).toBe(false)
    session.selectKeys([refs[0]!, first])
    expect(session.deleteKeys()).toBe(true)
    expect(session.getChannel(hand)?.keys).toHaveLength(1)
    expect(session.undo()).toBe(true)
    expect(session.getChannel(hand)?.keys).toHaveLength(2)
    expect(session.getSnapshot().channels).toHaveLength(2)
  })
})
