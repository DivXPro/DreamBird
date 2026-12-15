import {setupTestSheet} from '@dreamerbird/workbench/integration-tests/testUtils'
import {encodePathToProp} from '@dreamerbird/utils/pathToProp'
import type {
  ObjectAddressKey,
  SequenceTrackId,
} from '@dreamerbird/core/types/public'
import {__private} from '@dreamerbird/core'

const {keyframeUtils} = __private

const {asKeyframeId, asSequenceTrackId} = __private.ids

describe(`Sequence`, () => {
  test.each([
    [24, 1.5, '00:01:12'],
    [30, 1 + 1 / 30, '00:01:01'],
    [30, 59.999, '01:00:00'],
    [60, 3599 + 59 / 60, '59:59:59'],
    [60, 3600, '01:00:00:00'],
    [120, 0, '00:00:000'],
    [120, 119 / 120, '00:00:119'],
  ] as const)(
    '时间码使用序列帧率 %i fps，时间 %f 秒',
    async (fps, time, expected) => {
      const {sheet} = await setupTestSheet({
        staticOverrides: {byObject: {}},
        sequence: {
          type: 'PositionalSequence',
          subUnitsPerUnit: fps,
          length: 7200,
          tracksByObject: {},
        },
      })
      const formatter = sheet.getSequence().positionFormatter
      expect(formatter.formatForPlayhead(time)).toBe(expected)
      expect(formatter.formatBasic(time)).toBe(expected)
      expect(formatter.formatFullUnitForGrid(time)).toBe(expected)
      expect(formatter.formatSubUnitForGrid(time)).toBe(expected)
    },
  )

  test('sequence.getKeyframesOfSimpleProp()', async () => {
    const {objPublicAPI, sheet} = await setupTestSheet({
      staticOverrides: {
        byObject: {},
      },
      sequence: {
        type: 'PositionalSequence',
        // length: 20,
        // subUnitsPerUnit: 30,
        tracksByObject: {
          ['obj' as ObjectAddressKey]: {
            trackIdByPropPath: {
              [encodePathToProp(['position', 'y'])]: asSequenceTrackId('1'),
            },
            trackData: {
              ['1' as SequenceTrackId]: {
                type: 'BasicKeyframedTrack',

                keyframes: keyframeUtils.fromArray([
                  {
                    id: asKeyframeId('0'),
                    position: 10,
                    connectedRight: true,
                    handles: [0.5, 0.5, 0.5, 0.5],
                    type: 'bezier',
                    value: 3,
                  },
                  {
                    id: asKeyframeId('1'),
                    position: 20,
                    connectedRight: false,
                    handles: [0.5, 0.5, 0.5, 0.5],
                    type: 'bezier',
                    value: 6,
                  },
                ]),
              },
            },
          },
        },
      },
    })

    const seq = sheet.publicApi.sequence

    const keyframes = seq.getKeyframes(objPublicAPI.props.position.y)
    expect(keyframes).toHaveLength(2)
    expect(keyframes[0].value).toEqual(3)
    expect(keyframes[1].value).toEqual(6)
    expect(keyframes[0].position).toEqual(10)
  })
})
