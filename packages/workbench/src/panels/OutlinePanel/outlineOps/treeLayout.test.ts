import {moveRows, parseTreeLayout, selectRows} from './treeLayout'

test('range selection follows the displayed rows, in either direction', () => {
  const visible = ['z', 'b', 'a', 'c']
  expect(selectRows(visible, ['a'], 'a', 'z', false, true)).toEqual([
    'z',
    'b',
    'a',
  ])
  expect(selectRows(visible, ['z', 'b'], 'b', 'c', true, true)).toEqual(visible)
  expect(selectRows(visible, ['z', 'b'], 'b', 'b', true, false)).toEqual(['z'])
  expect(selectRows(visible, ['z'], 'collapsed', 'c', false, true)).toEqual([
    'c',
  ])
})
test('dragging a selection preserves relative order and ignores self-drops', () => {
  const order = ['d', 'b', 'a', 'c']
  expect(moveRows(order, ['d', 'a'], 'c', true)).toEqual(['b', 'c', 'd', 'a'])
  expect(moveRows(order, ['b', 'c'], 'd', false)).toEqual(['b', 'c', 'd', 'a'])
  expect(moveRows(order, ['d', 'a'], 'a', true)).toBe(order)
})
test('layout is optional in older scenes and ignores invalid entries', () => {
  expect(parseTreeLayout('')).toEqual({order: [], hidden: []})
  expect(parseTreeLayout('{')).toEqual({order: [], hidden: []})
  expect(parseTreeLayout('{"order":["box",false],"hidden":["light"]}')).toEqual(
    {order: ['box'], hidden: ['light']},
  )
})
