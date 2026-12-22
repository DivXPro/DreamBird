/*
 * @jest-environment jsdom
 * @jest-environment-options {"customExportConditions": ["node"]}
 */
import React from 'react'
import {act} from 'react'
import ReactDOM from 'react-dom/client'
import {TextDecoder, TextEncoder} from 'node:util'
import {privateAPI, types, val} from '@dreamerbird/core'
import type Sheet from '@dreamerbird/core/sheets/Sheet'
import type {
  ObjectAddressKey,
  SequenceMarkerId,
} from '@dreamerbird/core/types/public'
import {Atom} from '@dreamerbird/dataverse'
import type {Pointer} from '@dreamerbird/dataverse'
import type {SequenceEditorPanelLayout} from '@dreamerbird/workbench/panels/SequenceEditorPanel/layout/layout'
import {createTheatreInternalLogger} from '@dreamerbird/utils/logger'

jest.mock(
  '@dreamerbird/workbench/panels/SequenceEditorPanel/FrameGrid/FrameGrid',
  () => () => null,
)

jest.mock('identity-obj-proxy', () => {
  const mergeRefs =
    (refs: Array<React.Ref<unknown> | undefined>) => (node: unknown) => {
      for (const ref of refs) {
        if (!ref) continue
        if (typeof ref === 'function') ref(node)
        else if (typeof ref === 'object') {
          ;(ref as React.MutableRefObject<unknown>).current = node
        }
      }
    }

  const proxy = new Proxy(() => null, {
    get(_target, property) {
      if (property === '__esModule') return true
      if (property === 'mergeRefs') return mergeRefs
      if (property === 'default') return proxy
      return () => null
    },
  })

  return proxy
})

async function setNativeInputValue(input: HTMLInputElement, value: string) {
  const setValue = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    'value',
  )!.set!
  await act(async () => {
    setValue.call(input, value)
    input.dispatchEvent(new Event('input', {bubbles: true}))
  })
}

beforeAll(() => {
  Object.assign(globalThis, {
    TextEncoder,
    TextDecoder,
    IS_REACT_ACT_ENVIRONMENT: true,
    DOMRect: globalThis.DOMRect ?? {
      fromRect({x = 0, y = 0, width = 0, height = 0}: DOMRectInit = {}) {
        return {
          x,
          y,
          width,
          height,
          top: y,
          left: x,
          right: x + width,
          bottom: y + height,
        }
      },
    },
  })
})

test('locking discards a live property draft while Agent edits and native copy still work', async () => {
  const {getProjectUserEditing} =
    require('../runtime') as typeof import('../runtime')
  const ObjectDetails =
    require('@dreamerbird/workbench/panels/DetailPanel/ObjectDetails')
      .default as typeof import('@dreamerbird/workbench/panels/DetailPanel/ObjectDetails').default
  const {setupTestSheet} =
    require('./testUtils') as typeof import('./testUtils')
  const {obj, objPublicAPI, studio} = await setupTestSheet({
    staticOverrides: {
      byObject: {
        ['obj' as ObjectAddressKey]: {position: {x: 12}},
      },
    },
  })
  const projectId = obj.address.projectId
  const x = objPublicAPI.props.position.x
  const editing = getProjectUserEditing(projectId)

  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = ReactDOM.createRoot(container)

  try {
    await act(async () => {
      root.render(<ObjectDetails nativePath={false} objects={[obj]} />)
    })

    const expandPosition = container.querySelector<HTMLButtonElement>(
      'button[aria-label="position"]',
    )!
    await act(async () => expandPosition.click())
    const xInput = Array.from(
      container.querySelectorAll<HTMLInputElement>('input[type="text"]'),
    ).find((input) => input.value === '12')!
    expect(xInput).toBeDefined()
    const keyframeButton = container.querySelector<HTMLButtonElement>(
      'button[data-keyframe-state][aria-label^="position X"]',
    )!
    const sequence = objPublicAPI.sheet.sequence
    await act(async () => xInput.focus())
    await setNativeInputValue(xInput, '20')
    expect(val(x)).toBe(20)
    expect(xInput.value).toBe('20')

    const guardBeforeLock = editing.guard()
    await act(async () => {
      studio.publicApi.ui.setProjectReadOnly(projectId, true)
      expect(val(x)).toBe(12)
      expect(studio.publicApi.ui.isProjectReadOnly(projectId)).toBe(true)
      expect(editing.readOnly).toBe(true)
      expect(guardBeforeLock()).toBe(false)
      keyframeButton.click()
      expect(sequence.getKeyframes(x)).toEqual([])
    })

    expect(document.activeElement).toBe(xInput)
    expect(xInput.readOnly).toBe(true)
    expect(xInput.value).toBe('12')
    expect(keyframeButton.disabled).toBe(true)

    await act(async () => {
      xInput.blur()
    })
    expect(val(x)).toBe(12)

    await act(async () => {
      studio.transaction(({set}) => set(x, 99))
    })
    expect(val(x)).toBe(99)

    const scrub = studio.publicApi.scrub()
    await act(async () => {
      scrub.capture(({set}) => set(x, 100))
    })
    expect(val(x)).toBe(100)
    await act(async () => scrub.discard())
    expect(val(x)).toBe(99)

    await act(async () => {
      studio.publicApi.ui.setProjectReadOnly(projectId, false)
    })
    expect(xInput.value).toBe('99')
    expect(xInput.readOnly).toBe(false)
    expect(guardBeforeLock()).toBe(false)

    await setNativeInputValue(xInput, '13')
    await act(async () => {
      xInput.dispatchEvent(
        new KeyboardEvent('keydown', {key: 'Enter', bubbles: true}),
      )
    })
    expect(val(x)).toBe(13)
    expect(xInput.value).toBe('13')

    await act(async () => {
      studio.transaction(({set}) => set(x, 99))
    })
    expect(val(x)).toBe(99)

    // An unsequenced property creates its first key immediately.
    await act(async () => keyframeButton.click())
    expect(keyframeButton.dataset.keyframeState).toBe('on')
    expect(sequence.getKeyframes(x)).toMatchObject([{position: 0, value: 99}])
    await act(async () => keyframeButton.click())
    expect(sequence.getKeyframes(x)).toEqual([])
    expect(keyframeButton.dataset.keyframeState).toBe('off')
    await act(async () => keyframeButton.click())
    expect(sequence.getKeyframes(x)).toMatchObject([{position: 0, value: 99}])
  } finally {
    await act(async () => {
      studio.publicApi.ui.setProjectReadOnly(projectId, false)
      root.unmount()
    })
    container.remove()
  }
})

test('a focused numeric draft restores its display and commits after an unlock without blur', async () => {
  const {getProjectUserEditing} =
    require('../runtime') as typeof import('../runtime')
  const ObjectDetails =
    require('@dreamerbird/workbench/panels/DetailPanel/ObjectDetails')
      .default as typeof import('@dreamerbird/workbench/panels/DetailPanel/ObjectDetails').default
  const {setupTestSheet} =
    require('./testUtils') as typeof import('./testUtils')
  const {obj, objPublicAPI, studio} = await setupTestSheet({
    staticOverrides: {
      byObject: {
        ['obj' as ObjectAddressKey]: {position: {x: 1.234}},
      },
    },
  })
  const projectId = obj.address.projectId
  const x = objPublicAPI.props.position.x
  const editing = getProjectUserEditing(projectId)

  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = ReactDOM.createRoot(container)

  try {
    await act(async () => {
      root.render(<ObjectDetails nativePath={false} objects={[obj]} />)
    })

    const xInput = Array.from(
      container.querySelectorAll<HTMLInputElement>('input[type="text"]'),
    ).find((input) => input.value === '1.234')!
    expect(xInput).toBeDefined()

    await act(async () => xInput.focus())
    await setNativeInputValue(xInput, '999')
    expect(val(x)).toBe(999)
    expect(xInput.value).toBe('999')

    await act(async () => {
      studio.publicApi.ui.setProjectReadOnly(projectId, true)
    })
    expect(val(x)).toBe(1.234)
    expect(xInput.readOnly).toBe(true)
    expect(xInput.value).toBe('1.234')
    expect(document.activeElement).toBe(xInput)
    expect(editing.readOnly).toBe(true)

    await act(async () => {
      studio.publicApi.ui.setProjectReadOnly(projectId, false)
    })
    expect(xInput.readOnly).toBe(false)
    expect(xInput.value).toBe('1.234')

    await setNativeInputValue(xInput, '3.456')
    await act(async () => {
      xInput.dispatchEvent(
        new KeyboardEvent('keydown', {key: 'Enter', bubbles: true}),
      )
    })
    expect(val(x)).toBe(3.456)
    expect(xInput.value).toBe('3.456')
  } finally {
    await act(async () => {
      studio.publicApi.ui.setProjectReadOnly(projectId, false)
      root.unmount()
    })
    container.remove()
  }
})

test('locking clears a duration draft while preserving focus and timeline seeking', async () => {
  const TransportBar =
    require('@dreamerbird/workbench/panels/SequenceEditorPanel/TransportBar')
      .default as typeof import('@dreamerbird/workbench/panels/SequenceEditorPanel/TransportBar').default
  const {setupTestSheet} =
    require('./testUtils') as typeof import('./testUtils')
  const {sheet, studio} = await setupTestSheet({
    staticOverrides: {byObject: {}},
  })
  const sequence = sheet.getSequence()
  const initialLength = sequence.length
  const projectId = sheet.address.projectId
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = ReactDOM.createRoot(container)

  try {
    await act(async () => {
      root.render(
        <TransportBar sheet={sheet} collapsed={false} onToggle={() => {}} />,
      )
    })
    const nextFrame = container.querySelector<HTMLButtonElement>(
      '[data-timeline-next-frame]',
    )!
    await act(async () => {
      nextFrame.click()
      nextFrame.click()
    })
    expect(sequence.position).toBe(
      sequence.closestGridPosition(2 / sequence.subUnitsPerUnit),
    )
    const lengthValue = container.querySelector<HTMLElement>('span[title]')!
    await act(async () => lengthValue.click())
    const input = container.querySelector('input')!
    await setNativeInputValue(input, String(initialLength + 10))

    await act(async () =>
      studio.publicApi.ui.setProjectReadOnly(projectId, true),
    )
    expect(container.querySelector('input')).toBe(input)
    expect(document.activeElement).toBe(input)
    expect(input.readOnly).toBe(true)
    expect(input.value).toBe(initialLength.toFixed(2))

    await act(async () => {
      input.dispatchEvent(
        new KeyboardEvent('keydown', {key: 'Enter', bubbles: true}),
      )
    })
    expect(document.activeElement).toBe(input)
    expect(sequence.length).toBe(initialLength)

    await act(async () => {
      studio.publicApi.ui.setProjectReadOnly(projectId, false)
    })
    expect(document.activeElement).toBe(input)
    expect(input.readOnly).toBe(false)
    await act(async () => input.blur())
    expect(sequence.length).toBe(initialLength)
    expect(container.querySelector('input')).toBeNull()

    await act(async () => {
      studio.publicApi.ui.setProjectReadOnly(projectId, true)
      container.querySelector<HTMLElement>('span[title]')!.click()
      const goToEnd = container.querySelector<HTMLButtonElement>(
        '[data-timeline-end]',
      )!
      goToEnd.click()
    })
    expect(container.querySelector('input')).toBeNull()
    expect(sequence.position).toBe(initialLength)

    await act(async () => {
      studio.publicApi.ui.setProjectReadOnly(projectId, false)
      container.querySelector<HTMLElement>('span[title]')!.click()
    })
    const reopenedInput = container.querySelector('input')!
    await setNativeInputValue(reopenedInput, String(initialLength + 20))
    await act(async () =>
      studio.publicApi.ui.setProjectReadOnly(projectId, true),
    )
    await act(async () =>
      studio.publicApi.ui.setProjectReadOnly(projectId, false),
    )
    await setNativeInputValue(reopenedInput, String(initialLength + 5))
    await act(async () => {
      reopenedInput.dispatchEvent(
        new KeyboardEvent('keydown', {key: 'Enter', bubbles: true}),
      )
    })
    expect(sequence.length).toBe(initialLength + 5)
  } finally {
    await act(async () => {
      studio.publicApi.ui.setProjectReadOnly(projectId, false)
      root.unmount()
    })
    container.remove()
  }
})

test('selecting an object on a sheet without tracks keeps the timeline collapsed', async () => {
  const [{default: SequenceEditorPanel}, {ProvideLogger}, {setupTestSheet}] =
    await Promise.all([
      import(
        '@dreamerbird/workbench/panels/SequenceEditorPanel/SequenceEditorPanel'
      ),
      import('@dreamerbird/workbench/uiComponents/useLogger'),
      import('./testUtils'),
    ])
  const {objPublicAPI, sheet, studio} = await setupTestSheet({
    staticOverrides: {byObject: {}},
  })
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = ReactDOM.createRoot(container)
  const logger = createTheatreInternalLogger().getLogger()
  const expandButton = () =>
    container.querySelector('button[title="Expand timeline"]')

  try {
    await act(async () => {
      studio.publicApi.setSelection([sheet.publicApi])
      root.render(
        <ProvideLogger logger={logger}>
          <SequenceEditorPanel />
        </ProvideLogger>,
      )
    })
    expect(expandButton()).not.toBeNull()

    await act(async () => studio.publicApi.setSelection([objPublicAPI]))

    expect(studio.publicApi.selection).toEqual([objPublicAPI])
    expect(expandButton()).not.toBeNull()
  } finally {
    await act(async () => {
      root.unmount()
      studio.publicApi.setSelection([])
    })
    container.remove()
  }
})

test('the timeline occupies the full bottom edge before and after expanding', async () => {
  const [{default: SequenceEditorPanel}, {ProvideLogger}, {setupTestSheet}] =
    await Promise.all([
      import(
        '@dreamerbird/workbench/panels/SequenceEditorPanel/SequenceEditorPanel'
      ),
      import('@dreamerbird/workbench/uiComponents/useLogger'),
      import('./testUtils'),
    ])
  const {sheet, studio} = await setupTestSheet({
    staticOverrides: {byObject: {}},
  })
  const {container, root} = createMountedRoot()
  const logger = createTheatreInternalLogger().getLogger()
  const panel = () =>
    container.querySelector<HTMLElement>('[data-panel-id="sequenceEditor"]')!

  try {
    await act(async () => {
      studio.publicApi.setSelection([sheet.publicApi])
      root.render(
        <ProvideLogger logger={logger}>
          <SequenceEditorPanel />
        </ProvideLogger>,
      )
    })
    expect(panel()).not.toBeNull()
    const collapsed = getComputedStyle(panel())
    expect([collapsed.left, collapsed.right, collapsed.bottom]).toEqual([
      '0px',
      '0px',
      '0px',
    ])

    await act(async () => {
      panel()
        .querySelector<HTMLButtonElement>('[title="Expand timeline"]')!
        .click()
    })
    const {left, top, width, height} = panel().style
    expect(left).toBe('0px')
    expect(parseFloat(width)).toBe(window.innerWidth)
    expect(parseFloat(top) + parseFloat(height)).toBe(window.innerHeight)
  } finally {
    await act(async () => {
      root.unmount()
      studio.publicApi.setSelection([])
    })
    container.remove()
  }
})

test('global UI undo and redo respect a lock regardless of outline selection', async () => {
  const useKeyboardShortcuts =
    require('@dreamerbird/workbench/UIRoot/useKeyboardShortcuts')
      .default as typeof import('@dreamerbird/workbench/UIRoot/useKeyboardShortcuts').default
  const {setupTestSheet} =
    require('./testUtils') as typeof import('./testUtils')
  const {obj, objPublicAPI, studio} = await setupTestSheet({
    staticOverrides: {byObject: {}},
  })
  const other = await setupTestSheet({staticOverrides: {byObject: {}}})
  const projectId = obj.address.projectId
  const x = objPublicAPI.props.position.x
  const unobserve = objPublicAPI.onValuesChange(() => {})
  const root = ReactDOM.createRoot(document.createElement('div'))

  function KeyboardShortcuts() {
    useKeyboardShortcuts()
    return null
  }

  function pressHistoryShortcut(shiftKey = false) {
    window.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: shiftKey ? 'Z' : 'z',
        code: 'KeyZ',
        ctrlKey: true,
        metaKey: true,
        shiftKey,
        cancelable: true,
      }),
    )
  }

  try {
    await act(async () => root.render(<KeyboardShortcuts />))
    studio.publicApi.setSelection([])
    studio.publicApi.transaction(({set}) => set(x, 11))
    studio.publicApi.ui.setProjectReadOnly(projectId, true)

    pressHistoryShortcut()
    expect(val(x)).toBe(11)

    studio.publicApi.setSelection([other.objPublicAPI])
    pressHistoryShortcut()
    expect(val(x)).toBe(11)

    studio.publicApi.undo()
    expect(val(x)).toBe(0)
    pressHistoryShortcut(true)
    expect(val(x)).toBe(0)
    studio.publicApi.redo()
    expect(val(x)).toBe(11)

    studio.publicApi.ui.setProjectReadOnly(projectId, false)
    pressHistoryShortcut()
    expect(val(x)).toBe(0)
  } finally {
    studio.publicApi.ui.setProjectReadOnly(projectId, false)
    studio.publicApi.setSelection([])
    await act(async () => root.unmount())
    unobserve()
  }
})

test('a Playhead marker action from a previous editing session cannot run', async () => {
  const Playhead =
    require('@dreamerbird/workbench/panels/SequenceEditorPanel/RightOverlay/Playhead')
      .default as typeof import('@dreamerbird/workbench/panels/SequenceEditorPanel/RightOverlay/Playhead').default
  const FrameStampPositionProvider =
    require('@dreamerbird/workbench/panels/SequenceEditorPanel/FrameStampPositionProvider')
      .default as typeof import('@dreamerbird/workbench/panels/SequenceEditorPanel/FrameStampPositionProvider').default
  const {ContextOverlay} =
    require('@dreamerbird/workbench/uiComponents/chordial/ContextOverlay') as typeof import('@dreamerbird/workbench/uiComponents/chordial/ContextOverlay')
  const {useChordialCaptureEvents} =
    require('@dreamerbird/workbench/uiComponents/chordial/useChodrial') as typeof import('@dreamerbird/workbench/uiComponents/chordial/useChodrial')
  const {setupTestSheet} =
    require('./testUtils') as typeof import('./testUtils')
  const {sheet, studio} = await setupTestSheet({
    staticOverrides: {byObject: {}},
  })
  const {projectId, sheetId} = sheet.address
  const layoutP = new Atom({
    sheet,
    seeker: {isSeeking: false},
    clippedSpace: {fromUnitSpace: (position: number) => position, width: 100},
  }).pointer as unknown as Pointer<SequenceEditorPanelLayout>
  const markerIds =
    studio.atomP.historic.projects.stateByProjectId[projectId].stateBySheetId[
      sheetId
    ].sequenceEditor.markerSet.allIds
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = ReactDOM.createRoot(container)

  function Timeline() {
    const rootRef = useChordialCaptureEvents()
    return (
      <div ref={rootRef as React.Ref<HTMLDivElement>}>
        <FrameStampPositionProvider layoutP={layoutP}>
          <Playhead layoutP={layoutP} />
          <ContextOverlay />
        </FrameStampPositionProvider>
      </div>
    )
  }

  function openMenu() {
    container.querySelector('[data-pos]')!.dispatchEvent(
      new MouseEvent('contextmenu', {
        bubbles: true,
        cancelable: true,
        button: 2,
      }),
    )
  }

  const menuItem = () =>
    document.querySelector<HTMLElement>('[role="menuitem"]')

  try {
    await act(async () => root.render(<Timeline />))
    await act(async () => openMenu())
    const staleAction = menuItem()!
    expect(staleAction.textContent).toBe('Place marker')

    await act(async () => {
      studio.publicApi.ui.setProjectReadOnly(projectId, true)
      studio.publicApi.ui.setProjectReadOnly(projectId, false)
      staleAction.click()
    })
    expect(Object.keys(val(markerIds) ?? {})).toHaveLength(0)

    await act(async () => {
      studio.publicApi.ui.setProjectReadOnly(projectId, true)
      openMenu()
    })
    expect(menuItem()).toBeNull()

    await act(async () => {
      studio.publicApi.ui.setProjectReadOnly(projectId, false)
      openMenu()
    })
    await act(async () => menuItem()!.click())
    expect(Object.keys(val(markerIds) ?? {})).toHaveLength(1)
  } finally {
    await act(async () => {
      studio.publicApi.ui.setProjectReadOnly(projectId, false)
      root.unmount()
    })
    container.remove()
  }
})

function createMountedRoot() {
  const container = document.body.appendChild(document.createElement('div'))
  const root = ReactDOM.createRoot(container)
  return {container, root}
}

function openContextMenu(target: Element) {
  target.dispatchEvent(
    new MouseEvent('contextmenu', {bubbles: true, cancelable: true, button: 2}),
  )
}

function getMenuItem(label: string) {
  return Array.from(
    document.querySelectorAll<HTMLElement>('[role="menuitem"]'),
  ).find((item) => item.textContent === label)
}

function timelineLayout(sheet: Sheet) {
  return new Atom({
    sheet,
    rightDims: {screenX: 0, screenY: 0, width: 100, height: 100},
    clippedSpace: {
      fromUnitSpace: (position: number) => position,
      toUnitSpace: (distance: number) => distance,
      width: 100,
    },
    scaledSpace: {toUnitSpace: (distance: number) => distance / 10},
  }).pointer as unknown as Pointer<SequenceEditorPanelLayout>
}

function moveMouse(distance: number, modifiers: MouseEventInit = {}) {
  const movement = new MouseEvent('mousemove', {
    bubbles: true,
    screenX: distance,
    ...modifiers,
  })
  Object.defineProperties(movement, {
    movementX: {value: distance},
    movementY: {value: 0},
  })
  document.dispatchEvent(movement)
}

test.each<[string, MouseEventInit, number]>([
  ['ordinary drag', {}, 0.26],
  ['Shift precision', {shiftKey: true}, 0.026],
  ['Ctrl snapping', {ctrlKey: true}, 0.3],
  ['Cmd snapping', {metaKey: true}, 0.3],
  ['Ctrl + Shift precision snapping', {ctrlKey: true, shiftKey: true}, 0.03],
])('number fields support %s', async (_name, modifiers, expected) => {
  const {default: ObjectDetails} = await import(
    '@dreamerbird/workbench/panels/DetailPanel/ObjectDetails'
  )
  const {setupTestSheet} = await import('./testUtils')
  const {sheet} = await setupTestSheet({staticOverrides: {byObject: {}}})
  const object = sheet.publicApi.object('Drag target', {
    amount: types.number(0, {nudgeMultiplier: 0.01, dragSnapStep: 0.1}),
  })
  const {container, root} = createMountedRoot()
  const focus = jest.spyOn(window, 'focus').mockImplementation(() => {})

  try {
    await act(async () =>
      root.render(
        <ObjectDetails nativePath={false} objects={[privateAPI(object)]} />,
      ),
    )
    const input = container.querySelector('input')!
    const dragTarget = input.parentElement!
    dragTarget.requestPointerLock = jest.fn()
    await act(async () => {
      input.dispatchEvent(new MouseEvent('mousedown', {bubbles: true}))
      moveMouse(26, modifiers)
      document.dispatchEvent(new MouseEvent('mouseup', {bubbles: true}))
    })

    expect(val(object.props.amount)).toBeCloseTo(expected, 10)
  } finally {
    await act(async () => root.unmount())
    container.remove()
    focus.mockRestore()
  }
})

test('object action buttons reject user writes as soon as the project locks', async () => {
  const {default: ObjectDetails} = await import(
    '@dreamerbird/workbench/panels/DetailPanel/ObjectDetails'
  )
  const {setupTestSheet} = await import('./testUtils')
  const {sheet, studio} = await setupTestSheet({
    staticOverrides: {byObject: {}},
  })
  const object = sheet.publicApi.object(
    'Action target',
    {amount: 0},
    {
      __actions__THIS_API_IS_UNSTABLE_AND_WILL_CHANGE_IN_THE_NEXT_VERSION: {
        'Set amount': () => {
          studio.publicApi.transaction(({set}) => set(object.props.amount, 42))
        },
      },
    },
  )
  const projectId = object.address.projectId
  const {container, root} = createMountedRoot()

  try {
    await act(async () =>
      root.render(
        <ObjectDetails nativePath={false} objects={[privateAPI(object)]} />,
      ),
    )
    const button = Array.from(container.querySelectorAll('button')).find(
      (element) => element.textContent === 'Set amount',
    )!

    await act(async () => {
      studio.publicApi.ui.setProjectReadOnly(projectId, true)
      button.click()
    })
    expect(val(object.props.amount)).toBe(0)
    expect(button.disabled).toBe(true)

    await act(async () =>
      studio.publicApi.ui.setProjectReadOnly(projectId, false),
    )
    await act(async () => button.click())
    expect(val(object.props.amount)).toBe(42)
  } finally {
    await act(async () => {
      studio.publicApi.ui.setProjectReadOnly(projectId, false)
      root.unmount()
    })
    container.remove()
  }
})

test('a locked string property allows native text selection and history shortcuts', async () => {
  const {default: ObjectDetails} = await import(
    '@dreamerbird/workbench/panels/DetailPanel/ObjectDetails'
  )
  const {default: useKeyboardShortcuts} = await import(
    '@dreamerbird/workbench/UIRoot/useKeyboardShortcuts'
  )
  const {setupTestSheet} = await import('./testUtils')
  const {sheet, studio} = await setupTestSheet({
    staticOverrides: {byObject: {}},
  })
  const object = sheet.publicApi.object('Text target', {label: 'Studio words'})
  const projectId = object.address.projectId
  const host = document.body.appendChild(document.createElement('div'))
  const shadow = host.attachShadow({mode: 'open'})
  const root = ReactDOM.createRoot(shadow)

  function Details() {
    useKeyboardShortcuts()
    return <ObjectDetails nativePath={false} objects={[privateAPI(object)]} />
  }

  try {
    await act(async () => root.render(<Details />))
    const input = shadow.querySelector('input')!
    await act(async () => {
      input.focus()
      studio.publicApi.ui.setProjectReadOnly(projectId, true)
    })
    expect(shadow.activeElement).toBe(input)
    expect(input.readOnly).toBe(true)

    const doubleClick = new MouseEvent('dblclick', {
      bubbles: true,
      cancelable: true,
      composed: true,
    })
    const history = [false, true].map((shiftKey) => {
      const shortcut = new KeyboardEvent('keydown', {
        key: shiftKey ? 'Z' : 'z',
        code: 'KeyZ',
        ctrlKey: true,
        metaKey: true,
        shiftKey,
        bubbles: true,
        cancelable: true,
        composed: true,
      })
      input.dispatchEvent(shortcut)
      return shortcut.defaultPrevented
    })
    input.dispatchEvent(doubleClick)
    expect(doubleClick.defaultPrevented).toBe(false)
    expect(history).toEqual([false, false])
  } finally {
    await act(async () => {
      studio.publicApi.ui.setProjectReadOnly(projectId, false)
      root.unmount()
    })
    host.remove()
  }
})

test('takeover cancels queued and focused outline renames', async () => {
  const {ObjectItem} = await import(
    '@dreamerbird/workbench/panels/OutlinePanel/ObjectsList/ObjectItem'
  )
  const {default: ObjectsList} = await import(
    '@dreamerbird/workbench/panels/OutlinePanel/ObjectsList/ObjectsList'
  )
  const {ContextOverlay} = await import(
    '@dreamerbird/workbench/uiComponents/chordial/ContextOverlay'
  )
  const {useChordialCaptureEvents} = await import(
    '@dreamerbird/workbench/uiComponents/chordial/useChodrial'
  )
  const {setupTestSheet} = await import('./testUtils')
  const {obj, sheet, studio} = await setupTestSheet({
    staticOverrides: {byObject: {}},
  })
  const projectId = obj.address.projectId
  const collections =
    studio.atomP.historic.projects.stateByProjectId[projectId]
      .outlineCollections
  const {container, root} = createMountedRoot()

  function Outline({showCollections}: {showCollections: boolean}) {
    const rootRef = useChordialCaptureEvents()
    return (
      <div ref={rootRef as React.Ref<HTMLDivElement>}>
        {showCollections ? (
          <ObjectsList depth={1} sheet={sheet} />
        ) : (
          <ObjectItem depth={1} sheetObject={obj} />
        )}
        <ContextOverlay />
      </div>
    )
  }

  try {
    await act(async () => root.render(<Outline showCollections={false} />))
    const openObjectMenu = () =>
      openContextMenu(container.querySelector('[data-header]')!)
    await act(async () => openObjectMenu())
    const staleAction = getMenuItem('New collection')!
    expect(staleAction).toBeDefined()

    await act(async () => {
      studio.publicApi.ui.setProjectReadOnly(projectId, true)
      studio.publicApi.ui.setProjectReadOnly(projectId, false)
      staleAction.click()
    })
    expect(val(collections) ?? []).toHaveLength(0)
    expect(getMenuItem('New collection')).toBeUndefined()

    await act(async () => openObjectMenu())
    await act(async () => getMenuItem('New collection')!.click())
    expect(val(collections)).toHaveLength(1)

    await act(async () => {
      studio.publicApi.ui.setProjectReadOnly(projectId, true)
      studio.publicApi.ui.setProjectReadOnly(projectId, false)
      root.render(<Outline showCollections />)
    })
    expect(container.querySelector('input')).toBeNull()

    await act(async () => {
      const objectHeader = Array.from(
        container.querySelectorAll('[data-header]'),
      ).find((row) => row.textContent === 'obj')!
      openContextMenu(objectHeader)
    })
    await act(async () => getMenuItem('New collection')!.click())
    expect(val(collections)).toHaveLength(2)
    const nameInput = container.querySelector('input')!
    const committedName = nameInput.value
    await setNativeInputValue(nameInput, 'Unsaved name')
    await act(async () =>
      studio.publicApi.ui.setProjectReadOnly(projectId, true),
    )
    expect(document.activeElement).toBe(nameInput)
    expect(nameInput.readOnly).toBe(true)
    expect(nameInput.value).toBe(committedName)

    await act(async () => {
      nameInput.dispatchEvent(
        new KeyboardEvent('keydown', {key: 'Enter', bubbles: true}),
      )
      studio.publicApi.ui.setProjectReadOnly(projectId, false)
      nameInput.blur()
    })
    expect(val(collections)?.map(({name}) => name)).toContain(committedName)
    expect(container.querySelector('input')).toBeNull()

    const collectionRow = Array.from(
      container.querySelectorAll('[data-header]'),
    ).find((row) => row.textContent === committedName)!
    await act(async () => openContextMenu(collectionRow))
    await act(async () => getMenuItem('Rename')!.click())
    const nextInput = container.querySelector('input')!
    await setNativeInputValue(nextInput, 'Finished name')
    await act(async () =>
      nextInput.dispatchEvent(
        new KeyboardEvent('keydown', {key: 'Enter', bubbles: true}),
      ),
    )
    expect(val(collections)?.map(({name}) => name)).toContain('Finished name')
  } finally {
    await act(async () => {
      studio.publicApi.ui.setProjectReadOnly(projectId, false)
      root.unmount()
    })
    container.remove()
  }
})

test('an open focus range menu loses its edit permission when the timeline changes projects', async () => {
  const {default: FocusRangeStrip} = await import(
    '@dreamerbird/workbench/panels/SequenceEditorPanel/RightOverlay/FocusRangeZone/FocusRangeStrip'
  )
  const {default: FrameStampPositionProvider} = await import(
    '@dreamerbird/workbench/panels/SequenceEditorPanel/FrameStampPositionProvider'
  )
  const {default: PointerEventsHandler} = await import(
    '@dreamerbird/workbench/uiComponents/PointerEventsHandler'
  )
  const {setupTestSheet} = await import('./testUtils')
  const first = await setupTestSheet({staticOverrides: {byObject: {}}})
  const second = await setupTestSheet({staticOverrides: {byObject: {}}})
  const {studio} = first
  const {projectId, sheetId} = second.sheet.address
  const focusRange = {range: [1, 3] as [number, number], enabled: true}
  const editedRange =
    studio.atomP.ahistoric.projects.stateByProjectId[projectId].stateBySheetId[
      sheetId
    ].sequence.focusRange
  for (const {sheet} of [first, second]) {
    studio.transaction(({stateEditors}) => {
      stateEditors.studio.ahistoric.projects.stateByProjectId.stateBySheetId.sequence.focusRange.set(
        {
          ...sheet.address,
          ...focusRange,
        },
      )
    })
  }
  const {container, root} = createMountedRoot()

  function render(sheet: Sheet) {
    const layoutP = timelineLayout(sheet)
    root.render(
      <PointerEventsHandler>
        <FrameStampPositionProvider layoutP={layoutP}>
          <FocusRangeStrip layoutP={layoutP} />
        </FrameStampPositionProvider>
      </PointerEventsHandler>,
    )
  }

  try {
    await act(async () => render(first.sheet))
    await act(async () =>
      openContextMenu(container.querySelector('#range-strip')!),
    )
    expect(getMenuItem('Delete focus range')).toBeDefined()
    await act(async () => {
      studio.publicApi.ui.setProjectReadOnly(projectId, true)
      render(second.sheet)
    })
    await act(async () => getMenuItem('Delete focus range')?.click())
    expect(val(editedRange)).toEqual(focusRange)
    expect(getMenuItem('Delete focus range')).toBeUndefined()

    await act(async () =>
      studio.publicApi.ui.setProjectReadOnly(projectId, false),
    )
    const strip = container.querySelector('#range-strip')!
    await act(async () => {
      strip.dispatchEvent(new MouseEvent('mousedown', {bubbles: true}))
      moveMouse(20)
    })
    expect(val(editedRange)).toEqual({range: [3, 5], enabled: true})
    await act(async () => {
      studio.publicApi.ui.setProjectReadOnly(projectId, true)
      expect(val(editedRange)).toEqual(focusRange)
      studio.publicApi.ui.setProjectReadOnly(projectId, false)
      document.dispatchEvent(new MouseEvent('mouseup', {bubbles: true}))
    })
    expect(val(editedRange)).toEqual(focusRange)
  } finally {
    await act(async () => {
      studio.publicApi.ui.setProjectReadOnly(projectId, false)
      root.unmount()
    })
    container.remove()
  }
})

test('a reused marker drag targets the current project and discards its preview on lock', async () => {
  const {default: Markers} = await import(
    '@dreamerbird/workbench/panels/SequenceEditorPanel/RightOverlay/Markers/Markers'
  )
  const {default: FrameStampPositionProvider} = await import(
    '@dreamerbird/workbench/panels/SequenceEditorPanel/FrameStampPositionProvider'
  )
  const {default: PointerEventsHandler} = await import(
    '@dreamerbird/workbench/uiComponents/PointerEventsHandler'
  )
  const {setupTestSheet} = await import('./testUtils')
  const first = await setupTestSheet({staticOverrides: {byObject: {}}})
  const second = await setupTestSheet({staticOverrides: {byObject: {}}})
  const {studio} = first
  const firstProjectId = first.sheet.address.projectId
  const secondProjectId = second.sheet.address.projectId
  const markerId = 'shared-marker' as SequenceMarkerId

  function seedMarker(sheet: Sheet, position: number) {
    const {projectId, sheetId} = sheet.address
    studio.transaction(({stateEditors}) => {
      stateEditors.studio.historic.projects.stateByProjectId.stateBySheetId.sequenceEditor.replaceMarkers(
        {
          sheetAddress: sheet.address,
          markers: [{id: markerId, position}],
          snappingFunction: sheet.getSequence().closestGridPosition,
        },
      )
    })
    return studio.atomP.historic.projects.stateByProjectId[projectId]
      .stateBySheetId[sheetId].sequenceEditor.markerSet.byId[markerId].position
  }

  const firstPosition = seedMarker(first.sheet, 1)
  const secondPosition = seedMarker(second.sheet, 3)
  const {container, root} = createMountedRoot()

  function render(sheet: Sheet) {
    const layoutP = timelineLayout(sheet)
    root.render(
      <PointerEventsHandler>
        <FrameStampPositionProvider layoutP={layoutP}>
          <Markers layoutP={layoutP} />
        </FrameStampPositionProvider>
      </PointerEventsHandler>,
    )
  }

  try {
    await act(async () => render(first.sheet))
    const marker = container.querySelector('[title="Marker"]')!
    await act(async () => {
      studio.publicApi.ui.setProjectReadOnly(firstProjectId, true)
      render(second.sheet)
    })
    expect(container.querySelector('[title="Marker"]')).toBe(marker)

    await act(async () => {
      marker.dispatchEvent(new MouseEvent('mousedown', {bubbles: true}))
      moveMouse(20)
    })
    expect(val(firstPosition)).toBe(1)
    expect(val(secondPosition)).toBe(5)

    await act(async () => {
      studio.publicApi.ui.setProjectReadOnly(secondProjectId, true)
      expect(val(secondPosition)).toBe(3)
      studio.publicApi.ui.setProjectReadOnly(secondProjectId, false)
      document.dispatchEvent(new MouseEvent('mouseup', {bubbles: true}))
    })
    expect(val(secondPosition)).toBe(3)
  } finally {
    await act(async () => {
      studio.publicApi.ui.setProjectReadOnly(firstProjectId, false)
      studio.publicApi.ui.setProjectReadOnly(secondProjectId, false)
      root.unmount()
    })
    container.remove()
  }
})

test('file input ignores a pending selection or upload from before a lock', async () => {
  const {default: ObjectDetails} = await import(
    '@dreamerbird/workbench/panels/DetailPanel/ObjectDetails'
  )
  const {setupTestSheet} = await import('./testUtils')
  const {project, sheet, studio} = await setupTestSheet({
    staticOverrides: {byObject: {}},
  })
  const object = sheet.publicApi.object('File target', {
    attachment: types.file(undefined),
  })
  const projectId = object.address.projectId
  const completedUploads: Array<(assetId: string) => void> = []
  privateAPI(project).assetStorage = {
    createAsset: () => new Promise((resolve) => completedUploads.push(resolve)),
    getAssetUrl: (assetId) => assetId,
  }
  const {container, root} = createMountedRoot()
  const file = new File(['attachment'], 'attachment.txt', {type: 'text/plain'})

  try {
    await act(async () =>
      root.render(
        <ObjectDetails nativePath={false} objects={[privateAPI(object)]} />,
      ),
    )
    const input =
      container.querySelector<HTMLInputElement>('input[type="file"]')!
    Object.defineProperty(input, 'files', {value: [file]})
    const chooseFile = () =>
      input.dispatchEvent(new Event('change', {bubbles: true}))
    const dropFile = () =>
      input.dispatchEvent(new Event('drop', {bubbles: true, cancelable: true}))

    await act(async () => input.click())
    await act(async () =>
      studio.publicApi.ui.setProjectReadOnly(projectId, true),
    )
    expect(input.disabled).toBe(true)
    await act(async () =>
      studio.publicApi.ui.setProjectReadOnly(projectId, false),
    )
    await act(async () => chooseFile())
    expect(completedUploads).toHaveLength(0)

    await act(async () =>
      studio.publicApi.ui.setProjectReadOnly(projectId, true),
    )
    expect(dropFile()).toBe(false)
    await act(async () => chooseFile())
    expect(completedUploads).toHaveLength(0)
    await act(async () =>
      studio.publicApi.ui.setProjectReadOnly(projectId, false),
    )

    await act(async () => {
      dropFile()
      chooseFile()
    })
    expect(completedUploads).toHaveLength(1)
    await act(async () => {
      studio.publicApi.ui.setProjectReadOnly(projectId, true)
      studio.publicApi.ui.setProjectReadOnly(projectId, false)
      completedUploads[0]('stale-attachment')
    })
    expect(val(object.props.attachment)).toEqual({type: 'file', id: undefined})

    await act(async () => {
      input.click()
      chooseFile()
      completedUploads[1]('current-attachment')
    })
    expect(val(object.props.attachment)).toEqual({
      type: 'file',
      id: 'current-attachment',
    })
  } finally {
    await act(async () => {
      studio.publicApi.ui.setProjectReadOnly(projectId, false)
      root.unmount()
    })
    container.remove()
  }
})
