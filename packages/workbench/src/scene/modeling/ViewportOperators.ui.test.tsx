/*
 * @jest-environment jsdom
 */
import React, {act} from 'react'
import {createRoot} from 'react-dom/client'
import {
  beginInteraction,
  getInteractionSnapshot,
  invokeOperator,
} from '../interaction'
import type * as Operators from './ViewportOperators'
import type {SolidTools} from './useSolidTools'
;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

jest.mock('./ModelTool', () => ({}))
jest.mock('./useSolidActions', () => ({useSolidActions: jest.fn()}))
const {useSolidActions} = jest.requireMock('./useSolidActions')
const {ViewportOperators} = jest.requireActual<typeof Operators>(
  './ViewportOperators',
)

test('shelf and shortcuts invoke current operators and respect temporary ownership', () => {
  const host = document.createElement('div')
  const root = createRoot(host)
  const canvas = document.createElement('canvas')
  const field = document.createElement('input')
  document.body.append(canvas, field, host)
  const create = jest.fn()
  const run = jest.fn()
  const render = (tools?: SolidTools) =>
    act(() =>
      root.render(
        <ViewportOperators
          canvas={{current: canvas}}
          create={create}
          tools={tools}
        />,
      ),
    )
  const press = (
    target: HTMLElement,
    code: string,
    options?: KeyboardEventInit,
  ) =>
    target.dispatchEvent(
      new KeyboardEvent('keydown', {
        code,
        bubbles: true,
        cancelable: true,
        ...options,
      }),
    )
  try {
    useSolidActions.mockReturnValue({actions: []})
    render()
    expect(getInteractionSnapshot().operators).toContain('add.box')
    expect(invokeOperator('add.box')).toBe(true)
    expect(create).toHaveBeenCalledWith('box')
    expect(press(field, 'KeyT')).toBe(true)
    act(() => {
      expect(press(canvas, 'KeyT')).toBe(false)
    })
    expect(host.querySelector('[data-operator-shelf]')).not.toBeNull()
    useSolidActions.mockReturnValue({
      actions: [{id: 'mesh.bevel', label: 'Bevel', chord: 'Ctrl+B', run}],
    })
    render({mode: 'edge'} as SolidTools)
    expect(getInteractionSnapshot()).toMatchObject({
      mode: 'mesh',
      operators: ['mesh.bevel'],
    })
    expect(invokeOperator('add.box')).toBe(false)
    expect(press(canvas, 'KeyB', {ctrlKey: true, isComposing: true})).toBe(true)
    expect(press(field, 'KeyB', {ctrlKey: true})).toBe(true)
    expect(press(canvas, 'KeyB', {ctrlKey: true})).toBe(false)
    expect(run).toHaveBeenCalledTimes(1)
    const owner = beginInteraction({tool: 'mesh.knife'})!
    try {
      expect(press(canvas, 'KeyB', {ctrlKey: true})).toBe(true)
      expect(invokeOperator('mesh.bevel')).toBe(false)
    } finally {
      owner.end()
    }
    expect(invokeOperator('mesh.bevel')).toBe(true)
    expect(run).toHaveBeenCalledTimes(2)
  } finally {
    act(() => root.unmount())
    host.remove()
    canvas.remove()
    field.remove()
  }
  expect(getInteractionSnapshot().mode).toBe('object')
  expect(invokeOperator('mesh.bevel')).toBe(false)
})
