/* @jest-environment jsdom */
import '../i18n'
import React, {act} from 'react'
import ReactDOM from 'react-dom/client'
import {StudioRecipe} from './StudioRecipe'
import {PropertyPanelSection} from '../../uiComponents/propertyPanel'
;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

function button(root: ParentNode, text: string) {
  return Array.from(root.querySelectorAll('button')).find(
    (item) => item.textContent?.trim() === text,
  )!
}

function tab(root: ParentNode, text: string) {
  return Array.from(root.querySelectorAll('[role="tab"]')).find(
    (item) => item.textContent?.trim() === text,
  ) as HTMLElement
}

function setTextarea(input: HTMLTextAreaElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(
    HTMLTextAreaElement.prototype,
    'value',
  )!.set!
  setter.call(input, value)
  input.dispatchEvent(new Event('input', {bubbles: true}))
}

function unit(root: ParentNode, label: string) {
  const field = Array.from(root.querySelectorAll('[data-property-field]')).find(
    (item) =>
      item.querySelector('.cs-property-field-label')?.textContent === label,
  )
  return field?.querySelector('.cs-property-field-unit')?.textContent
}

async function mount(element: React.ReactNode) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = ReactDOM.createRoot(host)
  await act(async () => root.render(element))
  return {
    host,
    async dispose() {
      await act(async () => root.unmount())
      host.remove()
    },
  }
}

test('keeps scripts in the drawer and restores drafts after cancel', async () => {
  const apply = jest.fn(async () => true)
  const view = await mount(
    <StudioRecipe
      initial={'result = gear(teeth=16, module=0.05, h=0.1, bore=0.1)\n'}
      variant="item"
      apply={apply}
      cancel={jest.fn()}
    />,
  )
  try {
    expect(view.host.querySelector('textarea')).toBeNull()
    await act(async () => button(view.host, 'Edit procedural geometry').click())
    const dialog = document.querySelector('[role="dialog"]') as HTMLElement
    expect(dialog).not.toBeNull()
    expect(tab(dialog, 'Advanced script').getAttribute('aria-selected')).toBe(
      'true',
    )
    const script = dialog.querySelector('textarea')!
    expect(script.value).toContain('result = gear')
    await act(async () => setTextarea(script, 'result = sphere(0.2)'))
    await act(async () => tab(dialog, 'Preset and parameters').click())
    await act(async () =>
      (dialog.querySelector('[role="combobox"]') as HTMLElement).click(),
    )
    const option = Array.from(
      document.querySelectorAll('[role="option"]'),
    ).find(
      (item) => item.textContent?.trim() === 'Custom script',
    ) as HTMLElement
    expect(option).toBeDefined()
    await act(async () => option.click())
    expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1)
    expect(tab(dialog, 'Advanced script').getAttribute('aria-selected')).toBe(
      'true',
    )
    await act(async () => button(dialog, 'Cancel').click())
    expect(document.querySelector('[role="dialog"]')).toBeNull()
    await act(async () => button(view.host, 'Edit procedural geometry').click())
    const reopened = document.querySelector('[role="dialog"]') as HTMLElement
    expect(reopened.querySelector('textarea')!.value).toContain('result = gear')
    await act(async () => button(reopened, 'Cancel').click())
    expect(apply).not.toHaveBeenCalled()
  } finally {
    await view.dispose()
  }
})

test('validates scripts, exposes kernel failure detail and reapplies in StrictMode', async () => {
  const apply = jest
    .fn<Promise<boolean>, [unknown]>()
    .mockResolvedValueOnce(false)
    .mockResolvedValue(true)
  const view = await mount(
    <React.StrictMode>
      <StudioRecipe
        initial={'result = cyl(0.5, 1)\n'}
        variant="item"
        failureDetail="kernel rejected the script"
        apply={apply}
        cancel={jest.fn()}
      />
    </React.StrictMode>,
  )
  try {
    await act(async () => button(view.host, 'Edit procedural geometry').click())
    let dialog = document.querySelector('[role="dialog"]') as HTMLElement
    const script = dialog.querySelector('textarea')!
    await act(async () => setTextarea(script, 'base'))
    expect(button(dialog, 'Apply').disabled).toBe(true)
    expect(dialog.textContent).toContain('Input checks failed')
    await act(async () => setTextarea(script, 'result = nonexistent()'))
    await act(async () => button(dialog, 'Apply').click())
    expect(apply).toHaveBeenCalledTimes(1)
    expect(dialog.textContent).toContain('kernel rejected the script')
    await act(async () => button(dialog, 'Apply').click())
    expect(apply).toHaveBeenCalledTimes(2)
    expect(document.querySelector('[role="dialog"]')).toBeNull()
    await act(async () => button(view.host, 'Edit procedural geometry').click())
    dialog = document.querySelector('[role="dialog"]') as HTMLElement
    await act(async () => button(dialog, 'Apply').click())
    expect(apply).toHaveBeenCalledTimes(3)
    expect(document.querySelector('[role="dialog"]')).toBeNull()
  } finally {
    await view.dispose()
  }
})

test.each([
  [
    'result = base | deform("bend", axis="z", angle=45, subdivs=8)\n',
    'Amount',
    '°',
  ],
  [
    'result = base | deform("taper", axis="z", factor=0.5, subdivs=8)\n',
    'Amount',
    undefined,
  ],
  ['result = base | unwrap(angle=45, margin=0.01)\n', 'Margin', undefined],
  ['result = base | inset("top", 0.1, depth=0)\n', 'Amount', 'm'],
])('shows the correct unit for %s', async (initial, label, expected) => {
  const view = await mount(
    <StudioRecipe
      initial={initial}
      variant="item"
      apply={async () => true}
      cancel={jest.fn()}
    />,
  )
  try {
    expect(unit(view.host, label)).toBe(expected)
  } finally {
    await view.dispose()
  }
})

test('section actions do not toggle disclosure state', async () => {
  const view = await mount(
    <PropertyPanelSection title="Section" action={<button>Add</button>}>
      <p>Body</p>
    </PropertyPanelSection>,
  )
  try {
    const details = view.host.querySelector('details')!
    expect(details.open).toBe(false)
    await act(async () => button(view.host, 'Add').click())
    expect(details.open).toBe(false)
    await act(async () =>
      details
        .querySelector('summary')!
        .dispatchEvent(
          new MouseEvent('click', {bubbles: true, cancelable: true}),
        ),
    )
    expect(details.open).toBe(true)
    await act(async () => button(view.host, 'Add').click())
    expect(details.open).toBe(true)
  } finally {
    await view.dispose()
  }
})
