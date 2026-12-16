import type * as RefineModule from './refine'
import {createActionEditorSession} from '../actionEditor/session'

const findPlacementObject = jest.fn()
const prepareActionSession = jest.fn()
jest.doMock('../PlacementManager', () => ({findPlacementObject}))
jest.doMock('../animationStrips/actionSession', () => ({prepareActionSession}))
const {refine} = require('./refine') as typeof RefineModule

function setup() {
  const onApply = jest.fn()
  const placement = {value: {animationTracks: 'tracks'}}
  findPlacementObject.mockReturnValue(placement)
  prepareActionSession.mockResolvedValue(() =>
    createActionEditorSession({
      strip: {id: 'walk', startMs: 0, sourceInMs: 0, sourceOutMs: 1000},
      durationMs: 1000,
      sceneTimeMs: 0,
      sample: () => ({object: {}, bones: {}}),
      channels: [
        {
          kind: 'position',
          keys: [0, 1, 2].map((x) => ({
            id: String(x),
            timeMs: x * 500,
            value: {x, y: 0, z: 0},
          })),
        },
      ],
      onApply,
    }),
  )
  return {onApply, placement}
}

const options = {stripId: 'walk', operation: 'simplify'}

it('reports the same result for dry runs and writes, committing only on apply', async () => {
  const {onApply} = setup()
  const report = await refine('actor', options, true)
  expect(report).toEqual({...options, before: 3, after: 2, changedChannels: 1})
  expect(onApply).not.toHaveBeenCalled()
  await expect(refine('actor', options, false)).resolves.toEqual(report)
  expect(onApply).toHaveBeenCalledTimes(1)
  expect(onApply.mock.calls[0][0].scope).toBe('strip')
})

it('rejects stale revisions, replaced tracks and malformed settings before writes', async () => {
  const {onApply, placement} = setup()
  await expect(
    refine('actor', options, false, () => {
      throw new Error('stale')
    }),
  ).rejects.toThrow('stale')
  const pending = refine('actor', options, false)
  placement.value.animationTracks = 'replaced'
  await expect(pending).rejects.toThrow('changed')
  await expect(
    refine('actor', {...options, tolerance: -1}, false),
  ).rejects.toThrow('tolerance')
  expect(onApply).not.toHaveBeenCalled()
})
