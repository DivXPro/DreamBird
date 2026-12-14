/* @jest-environment jsdom */
import React, {act} from 'react'
import {createRoot} from 'react-dom/client'

jest.mock('@dreamerbird/studio/i18n', () => ({
  useT: () => (key: string) => key,
}))
jest.mock('../rootMotion/registry', () => ({
  useRootMotionInfo: () => ({
    boneName: 'Hips',
    distance: 2,
    speed: 1,
    kind: 'travel',
  }),
}))
jest.mock('./storage', () => ({commitAnimationStripRootMotion: jest.fn()}))
jest.mock('../ui/select', () => ({
  Select: ({children, value, onValueChange, ...props}: any) => (
    <select
      {...props}
      value={value}
      onChange={(event) => onValueChange(event.target.value)}
    >
      {children}
    </select>
  ),
  SelectItem: ({children, value}: any) => (
    <option value={value}>{children}</option>
  ),
}))

const {RootMotionProperties} = require('./RootMotionProperties')
const {commitAnimationStripRootMotion} = require('./storage')
;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

test('shows analysis and commits a mode for a legacy strip', () => {
  const node = document.createElement('div')
  document.body.appendChild(node)
  const root = createRoot(node)
  const object = {} as any
  const strip = {id: 's', repeat: 3} as any
  act(() =>
    root.render(
      <RootMotionProperties
        object={object}
        strip={strip}
        readOnly={false}
        canEdit={() => true}
      />,
    ),
  )
  expect(node.textContent).toContain('Hips')
  expect(node.textContent).toContain('6.00 m')
  expect(node.textContent).toContain('pg.rootMotion.travel')
  const mode = node.querySelector(
    'select[aria-label="pg.rootMotion.mode"]',
  ) as HTMLSelectElement
  expect(mode.value).toBe('original')
  act(() => {
    mode.value = 'apply'
    mode.dispatchEvent(new Event('change', {bubbles: true}))
  })
  expect(commitAnimationStripRootMotion).toHaveBeenCalledWith(object, strip, {
    mode: 'apply',
  })
  act(() => root.unmount())
  node.remove()
})
