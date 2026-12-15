import {progressRamp, setProgressKey, sampleProgress} from './progress'
import type {CharacterPathClip} from './timeline'
import {
  parseCharacterPathTimeline,
  serializeCharacterPathTimeline,
} from './timeline'

function makeClip(id: string, startMs: number): CharacterPathClip {
  return {
    id,
    pathId: 'path-1',
    pathKey: 'Path 1',
    startMs,
    endMs: startMs + 1000,
    progressCurve: progressRamp(),
    orient: true,
  }
}

test('同一原始字符串复用解析结果', () => {
  const raw = serializeCharacterPathTimeline({
    version: 2,
    clips: [makeClip('clip-1', 0)],
  })
  const first = parseCharacterPathTimeline(raw)
  expect(first.kind).toBe('clips')
  expect(parseCharacterPathTimeline(raw)).toBe(first)
})

test('解析缓存只保留最近的时间线', () => {
  const raws = Array.from({length: 65}, (_, index) =>
    serializeCharacterPathTimeline({
      version: 2,
      clips: [makeClip(`clip-${index}`, index * 1000)],
    }),
  )
  const parsed = raws.map((raw) => parseCharacterPathTimeline(raw))
  expect(parseCharacterPathTimeline(raws[0]!)).not.toBe(parsed[0])
  expect(parseCharacterPathTimeline(raws[64]!)).toBe(parsed[64])
})

test('upgrades v1 reverse segments, keeps a hold until its exact boundary and rejects malformed curves', () => {
  const clip = makeClip('a', 1000)
  const raw = JSON.stringify({
    version: 1,
    clips: [
      {...clip, progressCurve: undefined, startProgress: 95, endProgress: 15},
    ],
  })
  const parsed = parseCharacterPathTimeline(raw)
  if (parsed.kind !== 'clips') throw new Error('migration failed')
  const converted = parsed.document.clips[0]!
  expect(converted.progressCurve).toEqual(progressRamp(95, 15))
  expect(converted).not.toHaveProperty('startProgress')
  const keys = setProgressKey(converted.progressCurve, 0.25, 35)
  keys[0]!.interpolation = 'hold'
  expect(sampleProgress(keys, 0.24999)).toBe(95)
  expect(sampleProgress(keys, 0.25)).toBe(35)
  expect(sampleProgress(keys, 0.625)).toBe(25)
  for (const invalid of [
    [],
    [keys[0]],
    [...keys, keys[2]],
    [{...keys[0], value: 101}, keys[2]],
    [{...keys[0], handles: [1, 0, -1, 1]}, keys[2]],
  ]) {
    expect(
      parseCharacterPathTimeline(
        JSON.stringify({
          version: 2,
          clips: [{...clip, progressCurve: invalid}],
        }),
      ).kind,
    ).toBe('invalid')
  }
})
