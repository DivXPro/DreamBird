import {sampleObjectActions} from '../animationStrips/actionSampling'
import {parseAnimationTracks} from '../animationStrips/model'
import {createActionEditorSession, type ActionEditorCommit} from './session'

it('round-trips outgoing curves and samples the same values on both shared strips', () => {
  const strip = {
    id: 'original',
    startMs: 0,
    sourceInMs: 0,
    sourceOutMs: 1000,
    assetId: 'object',
    actionId: 'shared',
  }
  const onApply = jest.fn<void, [ActionEditorCommit]>()
  const session = createActionEditorSession({
    strip,
    durationMs: 1000,
    sceneTimeMs: 0,
    referenceCount: 2,
    channels: [
      {
        kind: 'position',
        keys: [0, 500, 1000].map((timeMs) => ({
          id: String(timeMs),
          timeMs,
          value: {x: timeMs, y: 0, z: 0},
        })),
      },
    ],
    sample: () => ({object: {}, bones: {}}),
    onApply,
  })
  const handles: [number, number, number, number] = [0.42, 0, 1, 1]
  session.setInterpolation({kind: 'position', keyId: '0'}, 'bezier', handles)
  handles[1] = 1
  session.setInterpolation({kind: 'position', keyId: '500'}, 'hold')
  session.seek(250)
  const expected = session.getSnapshot().values.object.position!.x
  expect(expected).toBeGreaterThan(100)
  expect(expected).toBeLessThan(200)
  session.apply('all')
  const commit = onApply.mock.calls[0]![0]
  expect(commit.scope).toBe('all')
  const doc = {
    version: 2,
    tracks: [
      {
        kind: 'object',
        id: 'objects',
        strips: [strip, {...strip, id: 'other', startMs: 1000}],
      },
    ],
    actions: [{id: 'shared', channels: commit.channels}],
  }
  const state = parseAnimationTracks(JSON.stringify(doc))
  for (const offset of [0, 1000]) {
    expect(sampleObjectActions(state, offset + 250)?.position?.x).toBeCloseTo(
      expected,
    )
    expect(sampleObjectActions(state, offset + 900)?.position?.x).toBe(500)
  }
  const invalid = JSON.stringify(doc).replace('"bezier"', '"unknown"')
  expect(parseAnimationTracks(invalid)).toEqual({kind: 'invalid'})
})
