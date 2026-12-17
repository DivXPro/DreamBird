import {
  addStrip,
  bakedPosePrefix,
  clampStripEditPosition,
  editStrip,
  evaluateStrips,
  parseAnimationTracks,
  sourceTimeAt,
  stripEndMs,
  stripsInRange,
} from './model'

const walking = {
  id: 'walk',
  assetId: 'walking',
  startMs: 1000,
  sourceInMs: 200,
  sourceOutMs: 3200,
}

test('active strips use the source offset, with a half-open interval', () => {
  const tracks = addStrip({kind: 'legacy'}, walking, 'track', 5000, 8000)
  const waving = {...walking, id: 'wave', assetId: 'waving', startMs: 4000}
  const adjacent = addStrip(
    {kind: 'tracks', document: tracks},
    waving,
    'track',
    5000,
    8000,
  )
  expect(evaluateStrips(adjacent, 999)).toEqual([])
  expect(evaluateStrips(adjacent, 2500)).toEqual([
    {
      trackId: 'track',
      stripId: 'walk',
      assetId: 'walking',
      sourceTimeMs: 1700,
      weight: 1,
    },
  ])
  expect(evaluateStrips(adjacent, 4000)[0]?.stripId).toBe('wave')
  expect(evaluateStrips(adjacent, 7000)).toEqual([])
})

test('T6 retains the final baked sample for stills without extending it past the end or across joins', () => {
  const baked = {
    ...walking,
    baked: true as const,
    assetId: bakedPosePrefix + walking.sourceOutMs,
    actionId: 'pose',
  }
  const end = stripEndMs(baked)
  const track = {id: 'track', strips: [baked]}
  const document = {version: 2 as const, tracks: [track]}
  expect(evaluateStrips(document, end)[0]?.sourceTimeMs).toBe(baked.sourceOutMs)
  expect(stripsInRange(document, end, end)).toEqual([baked])
  expect(evaluateStrips(document, end + 1)).toEqual([])
  expect(stripsInRange(document, end + 1, end + 1)).toEqual([])
  const next = {...walking, id: 'next', startMs: end}
  const joined = {...document, tracks: [{...track, strips: [baked, next]}]}
  expect(evaluateStrips(joined, end)[0]?.stripId).toBe(next.id)
  expect(stripsInRange(joined, end, end)).toEqual([next])
})

test('keeps the first active strip across tolerated joins and backward seeks after parsing', () => {
  const first = {...walking, startMs: 0, sourceInMs: 0, sourceOutMs: 100}
  const second = {...first, id: 'second', startMs: 100 - 0.75e-6}
  const third = {...first, id: 'third', startMs: 250}
  const state = parseAnimationTracks(
    JSON.stringify({
      version: 1,
      tracks: [{id: 'track', strips: [first, second, third]}],
    }),
  )
  if (state.kind !== 'tracks') throw new Error('Expected tracks')

  for (const [time, id] of [
    [275, 'third'],
    [100 - 1.25e-6, first.id],
    [225, undefined],
    [100 - 0.5e-6, 'second'],
    [350, undefined],
    [25, first.id],
  ] as const) {
    expect(evaluateStrips(state.document, time)[0]?.stripId).toBe(id)
  }
})

test('moving preserves length and trimming preserves the opposite edge', () => {
  const document = addStrip({kind: 'legacy'}, walking, 'track', 5000, 8000)
  const moved = editStrip(document, walking, 'move', 2000, 5000, 8000)
  expect(moved.startMs).toBe(2000)
  expect(stripEndMs(moved)).toBe(5000)
  const left = editStrip(document, walking, 'start', 1500, 5000, 8000)
  expect(left.sourceInMs).toBe(700)
  expect(stripEndMs(left)).toBe(4000)
  const right = editStrip(document, walking, 'end', 3500, 5000, 8000)
  expect(right.sourceOutMs).toBe(2700)
  expect(right.startMs).toBe(1000)
})

test('rejects overlap, invalid trim, and bounds, allowing fractional-grid joins', () => {
  const first = {
    ...walking,
    startMs: 1000 / 24,
    sourceInMs: 0,
    sourceOutMs: 1000 / 24,
  }
  const second = {...first, id: 'second', startMs: 2000 / 24}
  let document = addStrip({kind: 'legacy'}, first, 'track', 100, 1000)
  document = addStrip({kind: 'tracks', document}, second, 'track', 100, 1000)
  expect(evaluateStrips(document, second.startMs)[0]?.stripId).toBe('second')
  expect(() => editStrip(document, first, 'move', 60, 100, 1000)).toThrow()
  expect(() =>
    editStrip(document, first, 'end', first.startMs, 100, 1000),
  ).toThrow()
  expect(() => editStrip(document, first, 'end', 1200, 100, 1000)).toThrow()
})

test('keeps track and clip IDs when reading a previously saved multi-track document', () => {
  const earlier = {
    ...walking,
    id: 'earlier',
    startMs: 0,
    sourceInMs: 0,
    sourceOutMs: 1000,
  }
  const read = (later = walking) =>
    parseAnimationTracks(
      JSON.stringify({
        version: 1,
        tracks: [
          {id: 'first', strips: [later]},
          {id: 'second', strips: [earlier]},
        ],
      }),
    )
  const state = read()
  expect(state).toEqual({
    kind: 'tracks',
    document: {
      version: 1,
      tracks: [
        {id: 'first', strips: [walking]},
        {id: 'second', strips: [earlier]},
      ],
    },
  })
  if (state.kind !== 'tracks') throw new Error('Expected tracks')
  expect(evaluateStrips(state.document, 1000)[0]).toMatchObject({
    trackId: 'first',
    stripId: walking.id,
  })
  expect(() =>
    editStrip(state.document, walking, 'move', 500, 5000, 10000),
  ).toThrow(/overlap/)
  expect(read({...walking, startMs: 500})).toEqual({kind: 'invalid'})
})

test('plays an object position action in parallel with a skeletal action', () => {
  const state = {
    kind: 'tracks',
    document: {
      version: 2,
      tracks: [
        {id: 'bones', kind: 'bone', strips: [walking]},
        {id: 'object', kind: 'object', strips: []},
      ],
    },
  } as const
  const document = addStrip(
    {
      kind: 'tracks',
      document: {
        version: 2,
        tracks: state.document.tracks.map((track) => ({
          ...track,
          strips: [...track.strips],
        })),
      },
    },
    {...walking, id: 'slide', objectChannels: ['position']},
    'object',
    5000,
    8000,
  )
  expect(evaluateStrips(document, 2500).map(({stripId}) => stripId)).toEqual([
    'walk',
    'slide',
  ])
  expect(parseAnimationTracks(JSON.stringify(document))).toEqual({
    kind: 'tracks',
    document,
  })
})

test('maps all five iterations to the same local action time', () => {
  const repeat = {...walking, sourceOutMs: 1200, repeat: 5}
  const document = addStrip({kind: 'legacy'}, repeat, 'track', 5000, 8000)
  expect(stripEndMs(repeat)).toBe(6000)
  expect(sourceTimeAt(repeat, 250)).toBe(200)
  expect(sourceTimeAt(repeat, 9000)).toBe(1200)
  expect(sourceTimeAt(repeat, 3000)).toBe(200)
  for (const time of [1250, 2250, 3250, 4250, 5250]) {
    expect(evaluateStrips(document, time)[0]?.sourceTimeMs).toBe(450)
  }
  expect(evaluateStrips(document, 6000)).toEqual([])
})

test('reads old and empty projects, round trips stable IDs, and protects unknown versions', () => {
  const document = addStrip({kind: 'legacy'}, walking, 'track', 5000, 8000)
  expect(parseAnimationTracks('')).toEqual({kind: 'legacy'})
  expect(parseAnimationTracks('{"version":1,"tracks":[]}')).toEqual({
    kind: 'legacy',
  })
  expect(parseAnimationTracks(JSON.stringify(document))).toEqual({
    kind: 'tracks',
    document,
  })
  expect(
    parseAnimationTracks('{"version":1,"tracks":[{"id":"track","strips":[]}]}')
      .kind,
  ).toBe('tracks')
  expect(parseAnimationTracks('{"version":3,"tracks":[]}').kind).toBe('invalid')
  expect(parseAnimationTracks('{').kind).toBe('invalid')
})

test('only a new skeletal strip defaults to automatic root motion', () => {
  const saved = {version: 1, tracks: [{id: 'track', strips: [walking]}]}
  const state = parseAnimationTracks(JSON.stringify(saved))
  expect(state).toEqual({kind: 'tracks', document: saved})
  const updated = addStrip(
    state,
    {...walking, id: 'next', startMs: 4000},
    'track',
    5000,
    8000,
  )
  expect(updated.tracks[0]!.strips).toEqual([
    walking,
    expect.objectContaining({id: 'next', rootMotion: {mode: 'auto'}}),
  ])
})

test.each([
  null,
  {},
  {mode: 'future'},
  {mode: 'auto', rootBone: ' '},
  {mode: 'apply', vertical: 'smooth'},
  {mode: 'auto', extra: true},
  {mode: 'auto', synchronization: 'slow'},
  {mode: 'original', footPlacement: {mode: 'ground'}},
  {mode: 'auto', footPlacement: {mode: 'lock', surface: 'invalid'}},
])('rejects invalid saved root motion %p', (rootMotion) => {
  const track = {id: 'track', strips: [{...walking, rootMotion}]}
  expect(
    parseAnimationTracks(JSON.stringify({version: 2, tracks: [track]})),
  ).toEqual({kind: 'invalid'})
})

test('object tracks reject saved root motion', () => {
  const track = {
    id: 'track',
    kind: 'object',
    strips: [{...walking, rootMotion: {mode: 'apply'}}],
  }
  expect(
    parseAnimationTracks(JSON.stringify({version: 2, tracks: [track]})),
  ).toEqual({kind: 'invalid'})
})

test('clamps strip edits to source and sequence boundaries', () => {
  expect(clampStripEditPosition(walking, 'move', -500, 5000, 8000)).toBe(0)
  expect(clampStripEditPosition(walking, 'move', 7000, 5000, 8000)).toBe(5000)
  expect(clampStripEditPosition(walking, 'start', -500, 5000, 8000)).toBe(800)
  expect(clampStripEditPosition(walking, 'start', 9999, 5000, 8000)).toBe(3999)
  expect(clampStripEditPosition(walking, 'end', 1000, 5000, 8000)).toBe(1001)
  expect(clampStripEditPosition(walking, 'end', 9999, 5000, 8000)).toBe(5800)
  expect(clampStripEditPosition(walking, 'end', 9999, 5000, 3500)).toBe(3500)
})

test('playback easing remaps each trimmed cycle without changing its boundaries', () => {
  const clip = {
    ...walking,
    repeat: 2,
    playbackCurve: [1 / 3, 0, 2 / 3, 1 / 3] as [number, number, number, number],
  }
  const doc = addStrip({kind: 'legacy'}, clip, 'track', 5000, 8000)
  const state = parseAnimationTracks(JSON.stringify(doc))
  if (state.kind !== 'tracks') throw new Error('Expected tracks')
  expect(stripEndMs(clip)).toBe(7000)
  for (const ms of [5500, 2500])
    expect(evaluateStrips(state.document, ms)[0]!.sourceTimeMs).toBeCloseTo(950)
  expect(sourceTimeAt(clip, 4000)).toBe(200)
  expect(sourceTimeAt(clip, 7000)).toBe(3200)
  expect(evaluateStrips(doc, 7000)).toEqual([])
  expect(editStrip(doc, clip, 'move', 500, 5000, 8000).playbackCurve).toEqual(
    clip.playbackCurve,
  )
  for (const playbackCurve of [
    [0, 1],
    [-1, 0, 0, 1],
    [0, 0, 0, 1.2],
    [0, 0, '0', 1],
    null,
  ]) {
    expect(
      parseAnimationTracks(
        JSON.stringify({
          version: 2,
          tracks: [{id: 'track', strips: [{...clip, playbackCurve}]}],
        }),
      ).kind,
    ).toBe('invalid')
  }
})

test('v2 layers stack in order, with one envelope per repeated strip and independent object tracks', () => {
  const overlay = {
    ...walking,
    id: 'overlay',
    repeat: 2,
    influence: 0.5,
    blendInMs: 1000,
    blendOutMs: 500,
  }
  const tracks = [
    {id: 'lower', strips: [walking]},
    {id: 'upper', influence: 0.5, strips: [overlay]},
    {id: 'object', kind: 'object', strips: [{...walking, id: 'position'}]},
  ]
  function at(timeMs: number, patch = {}) {
    const state = parseAnimationTracks(
      JSON.stringify({
        version: 2,
        tracks: tracks.map((track) =>
          track.id === 'upper' ? {...track, ...patch} : track,
        ),
      }),
    )
    if (state.kind !== 'tracks') throw new Error('Missing layers')
    return evaluateStrips(state.document, timeMs).map(({trackId, weight}) => [
      trackId,
      weight,
    ])
  }
  expect(at(1000)).toEqual([
    ['lower', 1],
    ['object', 1],
  ])
  expect(at(1500)).toEqual([
    ['lower', 1],
    ['upper', 0.125],
    ['object', 1],
  ])
  expect(at(1500, {solo: true})).toEqual([
    ['upper', 0.125],
    ['object', 1],
  ])
  expect(at(1500, {solo: true, mute: true})).toEqual([
    ['lower', 1],
    ['object', 1],
  ])
  expect(at(4000)).toEqual([['upper', 0.25]])
  expect(at(6750)).toEqual([['upper', 0.125]])
  expect(at(7000)).toEqual([])
})

test.each([
  [{influence: 1.01}, {}],
  [{solo: 1}, {}],
  [{mute: 'false'}, {}],
  [{blend: 'multiply'}, {}],
  [{kind: 'object', blend: 'replace'}, {}],
  [{kind: 'object'}, {blendInMs: 0}],
  [{}, {influence: -0.1}],
  [{}, {blendOutMs: -1}],
  [{}, {blendInMs: null}],
])('rejects invalid saved track %j or strip %j settings', (track, strip) => {
  const tracks = [{id: 'layer', ...track, strips: [{...walking, ...strip}]}]
  expect(parseAnimationTracks(JSON.stringify({version: 2, tracks}))).toEqual({
    kind: 'invalid',
  })
})
