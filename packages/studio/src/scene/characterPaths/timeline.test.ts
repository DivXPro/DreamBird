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
    startProgress: 0,
    endProgress: 100,
    orient: true,
  }
}

test('同一原始字符串复用解析结果', () => {
  const raw = serializeCharacterPathTimeline({
    version: 1,
    clips: [makeClip('clip-1', 0)],
  })
  const first = parseCharacterPathTimeline(raw)
  expect(first.kind).toBe('clips')
  expect(parseCharacterPathTimeline(raw)).toBe(first)
})

test('解析缓存只保留最近的时间线', () => {
  const raws = Array.from({length: 65}, (_, index) =>
    serializeCharacterPathTimeline({
      version: 1,
      clips: [makeClip(`clip-${index}`, index * 1000)],
    }),
  )
  const parsed = raws.map((raw) => parseCharacterPathTimeline(raw))
  expect(parseCharacterPathTimeline(raws[0]!)).not.toBe(parsed[0])
  expect(parseCharacterPathTimeline(raws[64]!)).toBe(parsed[64])
})
