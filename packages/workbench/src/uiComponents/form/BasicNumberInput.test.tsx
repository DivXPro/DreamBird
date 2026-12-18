/** @jest-environment jsdom */
import React, {act} from 'react'
import {createRoot} from 'react-dom/client'
import BasicNumberInput from './BasicNumberInput'

jest.mock('@dreamerbird/workbench/uiComponents/useDrag', () => () => {})

test.each(['Enter', 'Tab', 'blur', 'Escape'])(
  'a keyboard draft finishes once on %s',
  (key) => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    const commit = jest.fn()
    const discard = jest.fn()
    const previous = Reflect.get(globalThis, 'IS_REACT_ACT_ENVIRONMENT')
    Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true)
    try {
      act(() =>
        root.render(
          <BasicNumberInput
            value={0.58}
            temporarilySetValue={() => {}}
            permanentlySetValue={commit}
            discardTemporaryValue={discard}
            nudge={() => 0}
          />,
        ),
      )
      const input = host.querySelector('input')!
      act(() => input.focus())
      act(() => {
        Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          'value',
        )!.set!.call(input, '1')
        input.dispatchEvent(new Event('input', {bubbles: true}))
      })
      act(() => {
        if (key === 'blur') input.blur()
        else
          input.dispatchEvent(
            new KeyboardEvent('keydown', {key, bubbles: true}),
          )
      })
      expect(commit.mock.calls).toEqual(key === 'Escape' ? [] : [[1]])
      expect(discard).toHaveBeenCalledTimes(key === 'Escape' ? 1 : 0)
    } finally {
      act(() => root.unmount())
      host.remove()
      Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previous)
    }
  },
)
