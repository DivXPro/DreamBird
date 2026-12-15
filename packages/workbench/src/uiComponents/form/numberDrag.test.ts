import {numberDragScale, snapNumber} from './numberDrag'

test('enables Shift precision for opted-in fields and preserves Alt precision', () => {
  expect(numberDragScale({shiftKey: false, altKey: false}, true)).toBe(1)
  expect(numberDragScale({shiftKey: true, altKey: false}, true)).toBe(0.1)
  expect(numberDragScale({shiftKey: true, altKey: false}, false)).toBe(1)
  expect(numberDragScale({shiftKey: false, altKey: true}, true)).toBe(0.1)
  expect(numberDragScale({shiftKey: false, altKey: true}, false)).toBe(0.1)
})

test('snaps dragged values to the requested step', () => {
  expect(snapNumber(1.26, 0.1)).toBe(1.3)
  expect(snapNumber(1.24, 0.1)).toBe(1.2)
  expect(snapNumber(1.267, 0.01)).toBe(1.27)
  expect(snapNumber(1.26, undefined)).toBe(1.26)
  expect(snapNumber(2.6, 1)).toBe(3)
})
