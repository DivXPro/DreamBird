/*
 * @jest-environment jsdom
 */
import React, {act} from 'react'
import ReactDOM from 'react-dom/client'
import {ModifierEditor} from './ModifierEditor'
import type {SolidController} from './commands'
import type {Effect, Shape} from './document'
;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

const size = {width: 1, height: 1, depth: 1}
const array: Effect = {
  kind: 'linearArray',
  id: 'op1',
  enabled: true,
  axis: 'X',
  spacing: 1.5,
  count: 3,
}

async function render(create = false) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = ReactDOM.createRoot(host)
  const controller = {
    revision: jest.fn(() => '1'),
    previewEdit: jest.fn().mockResolvedValue(true),
    isExact: jest.fn(() => true),
    cancel: jest.fn(),
  }
  const save = jest.fn(async (_shape: Shape) => !create)
  await act(async () => {
    root.render(
      <React.StrictMode>
        <ModifierEditor
          controller={controller as unknown as SolidController}
          revision="1"
          shape={{kind: 'box', effects: create ? [] : [array]}}
          size={size}
          initial={create ? undefined : array}
          initialPattern={create ? 'linearArray' : undefined}
          disabled={false}
          save={save}
        />
      </React.StrictMode>,
    )
  })
  const input = host.querySelector<HTMLInputElement>('input[name=spacing]')!
  const type = async (value: string) => {
    await act(async () => {
      input.focus()
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      )!.set!.call(input, value)
      input.dispatchEvent(new Event('input', {bubbles: true}))
    })
  }
  const press = async (key: string) => {
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent('keydown', {key, bubbles: true}))
    })
  }
  const dispose = () => {
    act(() => root.unmount())
    host.remove()
  }
  return {host, input, controller, save, type, press, dispose}
}

it('previews each sample and writes once when Enter also blurs the field', async () => {
  const {host, controller, save, type, press, dispose} = await render()
  try {
    expect(host.querySelector('.cs-tool-actions')).toBeNull()
    await type('2')
    await type('2.5')
    expect(controller.previewEdit).toHaveBeenCalledTimes(2)
    expect(save).not.toHaveBeenCalled()
    await press('Enter')
    expect(save).toHaveBeenCalledTimes(1)
    expect(save).toHaveBeenCalledWith({
      kind: 'box',
      effects: [{...array, spacing: 2.5}],
    })
  } finally {
    dispose()
  }
  expect(controller.cancel).not.toHaveBeenCalled()
})

it('rolls back a cancelled field and does not write through a stale revision', async () => {
  const {controller, save, type, press, dispose} = await render()
  try {
    await type('3')
    await press('Escape')
    expect(controller.cancel).toHaveBeenCalledTimes(1)
    await type('4')
    controller.revision.mockReturnValue('2')
    await press('Enter')
  } finally {
    dispose()
  }
  expect(save).not.toHaveBeenCalled()
  expect(controller.cancel).toHaveBeenCalledTimes(1)
})

it('adds a chosen generator once and allows correcting rejected defaults', async () => {
  const {save, type, press, dispose} = await render(true)
  try {
    expect(save).toHaveBeenCalledTimes(1)
    expect(save).toHaveBeenCalledWith({kind: 'box', effects: [array]})
    await type('3')
    await press('Enter')
    expect(save).toHaveBeenCalledTimes(2)
    expect(save).toHaveBeenLastCalledWith({
      kind: 'box',
      effects: [{...array, spacing: 3}],
    })
  } finally {
    dispose()
  }
})

it('commits a count step directly without creating an extra preview', async () => {
  const {host, controller, save, dispose} = await render()
  try {
    const increase = host.querySelector<HTMLButtonElement>(
      '.cs-modifier-count button:last-child',
    )!
    await act(async () => {
      increase.click()
    })
    expect(controller.previewEdit).not.toHaveBeenCalled()
    expect(save).toHaveBeenCalledTimes(1)
    expect(save).toHaveBeenCalledWith({
      kind: 'box',
      effects: [{...array, count: 4}],
    })
  } finally {
    dispose()
  }
})

it('discards an unfinished edit on dismissal without committing the unmount blur', async () => {
  const {controller, save, type, dispose} = await render()
  try {
    await type('4')
  } finally {
    dispose()
  }
  expect(controller.cancel).toHaveBeenCalledTimes(1)
  expect(save).not.toHaveBeenCalled()
})
