/*
 * @jest-environment jsdom
 */
import {editNumber, transformShortcut, viewportChord} from './viewportKeymap'
import {meshOperators, operator, type Tool} from './modeling/operators'

function stroke(
  code: string,
  options: KeyboardEventInit = {},
  target: HTMLElement = document.body,
) {
  const e = new KeyboardEvent('keydown', {code, cancelable: true, ...options})
  jest.spyOn(e, 'composedPath').mockReturnValue([target, document.body, window])
  return e
}
test('mesh operators keep stable IDs and separate commands from physical chords', () => {
  const descriptors = (Object.keys(meshOperators) as Tool[]).map(operator)
  const ids = descriptors.map((d) => d.id)
  const chords = descriptors.map((d) => d.chord).filter(Boolean)
  expect(new Set(ids).size).toBe(ids.length)
  expect(new Set(chords).size).toBe(chords.length)
  for (const key of ['B', 'L', 'T', 'F', 'J', 'V', 'H'])
    expect(chords).not.toContain(key)
  expect(operator('B').chord).toEqual(
    viewportChord(stroke('KeyB', {ctrlKey: true})),
  )
  expect(operator('L').chord).toEqual(
    viewportChord(stroke('KeyR', {ctrlKey: true})),
  )
  expect(operator('J').chord).toBe('M')
})
test('gizmo bindings are shared and leave focused controls, IME and browser commands alone', () => {
  for (const mode of ['pose', 'object'] as const) {
    expect(transformShortcut(stroke('KeyG'), mode)).toBe('translate')
    expect(transformShortcut(stroke('KeyR'), mode)).toBe('rotate')
    for (const options of [
      {ctrlKey: true},
      {altKey: true},
      {metaKey: true},
      {shiftKey: true},
      {isComposing: true},
      {repeat: true},
    ]) {
      expect(transformShortcut(stroke('KeyR', options), mode)).toBeUndefined()
    }
    for (const tag of ['input', 'textarea', 'select', 'dialog'])
      expect(
        transformShortcut(
          stroke('KeyG', {}, document.createElement(tag)),
          mode,
        ),
      ).toBeUndefined()
  }
  expect(transformShortcut(stroke('KeyW'), 'pose')).toBeUndefined()
  expect(transformShortcut(stroke('KeyS'), 'pose')).toBeUndefined()
  expect(transformShortcut(stroke('KeyS'), 'object')).toBe('scale')
  const consumed = stroke('KeyG')
  consumed.preventDefault()
  expect(viewportChord(consumed)).toBeUndefined()
})
test('signed numeric entry, decimal commas, partial values and correction', () => {
  let number = ''
  for (const key of ['-', '0', ',', '5', 'Backspace', '2'])
    number = editNumber(number, key)!
  expect(number).toEqual('-0.2')
  expect(editNumber(number, '.')).toBeUndefined()
  expect(editNumber(number, '-')).toBe('0.2')
  expect(editNumber(number, 'Enter')).toBeUndefined()
})

test('an open menu owns the keyboard, including when focus stays on its trigger', () => {
  const popup = document.createElement('div')
  popup.className = 'cs-ui-popup'
  document.body.appendChild(popup)
  try {
    popup.setAttribute('data-open', '')
    expect(viewportChord(stroke('KeyN'))).toBeUndefined()
    expect(transformShortcut(stroke('KeyG'), 'object')).toBeUndefined()
    popup.removeAttribute('data-open')
    popup.setAttribute('data-closed', '')
    expect(viewportChord(stroke('KeyN'))).toBe('N')
  } finally {
    popup.remove()
  }
})
