/* @jest-environment jsdom */
import React, {act} from 'react'
import {createRoot} from 'react-dom/client'

jest.mock('@dreamerbird/workbench/i18n', () => ({
  useT: () => (key: string) => key,
}))
let mockContacts: {leftContacts: number; rightContacts: number} | undefined
jest.mock('../rootMotion/registry', () => ({
  useRootMotionInspection: () => ({
    status: 'ready',
    active: true,
    hasPath: true,
    boneNames: ['Hips', 'Root'],
    controls: {x: ['path'], y: ['bone'], z: ['path'], yaw: ['path']},
    synchronization: 'distance',
    diagnostics: [{code: 'NO_STRIDE', params: {name: 'Walk'}}],
    analysis: {
      boneName: 'Hips',
      distance: 2,
      speed: 1,
      kind: 'travel',
      footPlacement: mockContacts,
    },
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
  const object = {address: {}} as any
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

test('enables foot placement and clears it when switching to original', () => {
  const node = document.createElement('div')
  document.body.appendChild(node)
  const root = createRoot(node)
  const object = {address: {}} as any
  const strip = {id: 's', rootMotion: {mode: 'auto'}} as any
  const render = () =>
    root.render(
      <RootMotionProperties
        object={object}
        strip={strip}
        readOnly={false}
        canEdit={() => true}
      />,
    )
  act(render)
  const footMode = node.querySelector(
    'select[aria-label="pg.rootMotion.footMode"]',
  ) as HTMLSelectElement
  act(() => {
    footMode.value = 'lock'
    footMode.dispatchEvent(new Event('change', {bubbles: true}))
  })
  expect(commitAnimationStripRootMotion).toHaveBeenLastCalledWith(
    object,
    strip,
    {
      mode: 'auto',
      footPlacement: {
        mode: 'lock',
        surface: 'plane',
        lockSpace: 'world',
        groundHeight: 0,
        strength: 1,
        maxPelvisOffset: 0.15,
        blendMs: 60,
      },
    },
  )
  strip.rootMotion = {mode: 'auto', footPlacement: {mode: 'lock'}}
  act(render)
  expect(node.textContent).toContain('pg.rootMotion.contactsUnavailable')
  const findSpace = () =>
    node.querySelector<HTMLSelectElement>(
      'select[aria-label="pg.rootMotion.lockSpace"]',
    )
  expect(findSpace()).toBeNull()
  strip.rootMotion = {
    mode: 'auto',
    footPlacement: {mode: 'lock', surface: 'scene'},
  }
  act(render)
  expect(findSpace()!.value).toBe('world')
  act(() => {
    const space = findSpace()!
    space.value = 'surface'
    space.dispatchEvent(new Event('change', {bubbles: true}))
  })
  expect(commitAnimationStripRootMotion).toHaveBeenLastCalledWith(
    object,
    strip,
    expect.objectContaining({
      footPlacement: expect.objectContaining({
        mode: 'lock',
        surface: 'scene',
        lockSpace: 'surface',
      }),
    }),
  )
  strip.rootMotion = {
    mode: 'auto',
    footPlacement: {mode: 'ground', surface: 'scene'},
  }
  act(render)
  expect(findSpace()).toBeNull()
  const mode = node.querySelector(
    'select[aria-label="pg.rootMotion.mode"]',
  ) as HTMLSelectElement
  act(() => {
    mode.value = 'original'
    mode.dispatchEvent(new Event('change', {bubbles: true}))
  })
  expect(commitAnimationStripRootMotion).toHaveBeenLastCalledWith(
    object,
    strip,
    {mode: 'original'},
  )
  act(() => root.unmount())
  node.remove()
})

test('shows analyzed contacts and rejects out-of-range numeric drafts', () => {
  mockContacts = {leftContacts: 2, rightContacts: 3}
  const node = document.createElement('div')
  document.body.appendChild(node)
  const root = createRoot(node)
  const strip = {
    id: 's',
    rootMotion: {mode: 'auto', footPlacement: {mode: 'ground'}},
  } as any
  act(() =>
    root.render(
      <RootMotionProperties
        object={{address: {}} as any}
        strip={strip}
        readOnly={false}
        canEdit={() => true}
      />,
    ),
  )
  expect(node.textContent).toContain('pg.rootMotion.leftContacts2')
  expect(node.textContent).toContain('pg.rootMotion.rightContacts3')
  const field = node.querySelector(
    'input[aria-label="pg.rootMotion.strength"]',
  ) as HTMLInputElement
  const before = commitAnimationStripRootMotion.mock.calls.length
  act(() => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )!.set!.call(field, '2')
    field.dispatchEvent(new Event('input', {bubbles: true}))
  })
  expect(field.getAttribute('aria-invalid')).toBe('true')
  act(() => {
    field.dispatchEvent(new FocusEvent('focusout', {bubbles: true}))
  })
  expect(field.value).toBe('1')
  expect(commitAnimationStripRootMotion.mock.calls.length).toBe(before)
  act(() => root.unmount())
  node.remove()
  mockContacts = undefined
})

test('applies a quick preset as one edit without confirmation', () => {
  const node = document.createElement('div')
  document.body.appendChild(node)
  const root = createRoot(node)
  const object = {address: {}} as any
  const strip = {
    id: 'quick',
    rootMotion: {mode: 'apply', horizontal: 'linear'},
  } as any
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
  expect(node.textContent).toContain('pg.rootMotion.source.path')
  expect(node.textContent).toContain('pg.rootMotion.diagnostic.NO_STRIDE')
  const button = (key: string) =>
    Array.from(node.querySelectorAll('button')).find(
      (element) => element.textContent === key,
    )!
  const before = commitAnimationStripRootMotion.mock.calls.length
  act(() => button('pg.rootMotion.walkPath').click())
  expect(node.textContent).toContain('pg.rootMotion.manualConflict')
  expect(button('pg.rootMotion.confirm')).toBeUndefined()
  expect(commitAnimationStripRootMotion).toHaveBeenLastCalledWith(
    object,
    strip,
    {
      mode: 'auto',
      horizontal: 'auto',
      rotation: 'auto',
      synchronization: 'distance',
    },
  )
  expect(commitAnimationStripRootMotion).toHaveBeenCalledTimes(before + 1)
  act(() => root.unmount())
  node.remove()
})

test('marks an invalid root override and prevents edits in read-only mode', () => {
  const node = document.createElement('div')
  document.body.appendChild(node)
  const root = createRoot(node)
  const strip = {
    id: 'invalid',
    rootMotion: {mode: 'auto', rootBone: 'Missing'},
  } as any
  act(() =>
    root.render(
      <RootMotionProperties
        object={{address: {}} as any}
        strip={strip}
        readOnly={true}
        canEdit={() => false}
      />,
    ),
  )
  const input = node.querySelector<HTMLInputElement>(
    'input[aria-label="pg.rootMotion.bone"]',
  )!
  expect(input.getAttribute('aria-invalid')).toBe('true')
  expect(input.disabled).toBe(true)
  expect(node.textContent).toContain('pg.rootMotion.diagnostic.ROOT_UNRESOLVED')
  act(() => root.unmount())
  node.remove()
})

test('shared mode submits the complete root configuration and never writes to local storage', () => {
  const node = document.createElement('div')
  const root = createRoot(node)
  const submit = jest.fn()
  commitAnimationStripRootMotion.mockClear()
  act(() =>
    root.render(
      <RootMotionProperties
        object={{address: {}}}
        strip={{
          id: 's',
          rootMotion: {
            mode: 'apply',
            rootBone: 'Hips',
            footPlacement: {mode: 'ground'},
          },
        }}
        readOnly
        canEdit={() => false}
        submit={submit}
      />,
    ),
  )
  const mode = node.querySelector(
    'select[aria-label="pg.rootMotion.mode"]',
  ) as HTMLSelectElement
  expect(mode.disabled).toBe(false)
  act(() => {
    mode.value = 'original'
    mode.dispatchEvent(new Event('change', {bubbles: true}))
  })
  expect(submit).toHaveBeenCalledWith({mode: 'original', rootBone: 'Hips'})
  expect(commitAnimationStripRootMotion).not.toHaveBeenCalled()
  act(() => root.unmount())
})
