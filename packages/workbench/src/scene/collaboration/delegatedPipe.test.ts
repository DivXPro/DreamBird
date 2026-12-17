import {parseDelegatedMove} from './delegatedPipe'

describe('parseDelegatedMove', () => {
  it('accepts one absolute static position', () => {
    expect(parseDelegatedMove('actor | position(1, -2.5, 3e2)')).toEqual({
      uid: 'actor',
      position: [1, -2.5, 300],
    })
  })
  it.each([
    '',
    'position(1,2,3)',
    'actor | move(1,2,3)',
    'actor | position(1,2,3) | rotate(0,0,0)',
    'actor | position(1,2,3)\nother | position(4,5,6)',
    'actor | position(1,2)',
    'actor | position(1,2,foo)',
    'actor | position(1,2,3, relative=true)',
    'x = position(1,2,3)',
  ])('rejects unsupported script %s', (source) => {
    expect(() => parseDelegatedMove(source)).toThrow()
  })
})
