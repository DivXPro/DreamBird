import {motionMessages} from './motionMessages'

test('motion labels exist in every supported language', () => {
  const english = Object.keys(motionMessages.en).sort()
  expect(Object.keys(motionMessages)).toHaveLength(9)
  for (const messages of Object.values(motionMessages)) {
    expect(Object.keys(messages).sort()).toEqual(english)
    expect(Object.values(messages).every(Boolean)).toBe(true)
  }
})
