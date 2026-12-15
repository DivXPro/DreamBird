import {readSafeAreaInsets} from './safeArea'

test('reads the bottom and side safe-area insets in pixels', () => {
  expect(
    readSafeAreaInsets({
      paddingRight: '24px',
      paddingBottom: '34px',
      paddingLeft: '8px',
    }),
  ).toEqual({right: 24, bottom: 34, left: 8})
})

test('falls back to zero for unresolved safe-area insets', () => {
  expect(
    readSafeAreaInsets({
      paddingRight: '',
      paddingBottom: '',
      paddingLeft: '',
    }),
  ).toEqual({right: 0, bottom: 0, left: 0})
})
