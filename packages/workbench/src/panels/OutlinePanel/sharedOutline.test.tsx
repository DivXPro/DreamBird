/*
 * @jest-environment jsdom
 * @jest-environment-options {"customExportConditions": ["node"]}
 */
import React from 'react'
import {act} from 'react'
import ReactDOM from 'react-dom/client'
import {TextDecoder, TextEncoder} from 'node:util'
import {privateAPI} from '@dreamerbird/core'
import {
  registerOutlineEditing,
  type OutlineCommand,
} from '@dreamerbird/workbench/projectUserEditing'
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

test('connected Outline uses only authorized commands, even while legacy writes are locked', async () => {
  const {setupTestSheet} = await import('../../integration-tests/testUtils')
  const {studio, project} = await setupTestSheet({
    staticOverrides: {byObject: {}},
  })
  const sheet = privateAPI(project.sheet('Scene'))
  const obj = privateAPI(sheet.publicApi.object('Box', {amount: 1}))
  const {projectId, sheetInstanceId} = sheet.address
  const {ObjectItem} = await import('./ObjectsList/ObjectItem')
  const {CollectionItem} = await import('./ObjectsList/CollectionItem')
  const {ContextOverlay} = await import(
    '../../uiComponents/chordial/ContextOverlay'
  )
  const {useChordialCaptureEvents} = await import(
    '../../uiComponents/chordial/useChodrial'
  )
  const {createCollection} = await import('./outlineOps/stateOps')
  const {translate} = await import('../../i18n')
  createCollection(
    projectId,
    sheet.address.sheetId,
    sheetInstanceId,
    'group',
    'Group',
    ['Box'],
  )
  createCollection(
    projectId,
    sheet.address.sheetId,
    sheetInstanceId,
    'other',
    'Other',
  )
  const before = studio._store.getCommittedProjectState(projectId)
  studio.publicApi.ui.setProjectReadOnly(projectId, true)
  let base = 7
  let allowed = true
  const submit = jest.fn(
    async (_commands: OutlineCommand[], _base: number) => true,
  )
  const off = registerOutlineEditing(projectId, {
    sheetInstanceId,
    revision: () => base,
    ready: () => allowed,
    accepts: () => allowed,
    target: (key) =>
      key === 'Box'
        ? {uid: 'box', operations: ['display_name', 'delete']}
        : undefined,
    submit,
    subscribe: () => () => {},
  })
  const {container, root} = createMountedRoot()
  function Outline() {
    const ref = useChordialCaptureEvents()
    return (
      <div ref={ref as React.Ref<HTMLDivElement>}>
        <ObjectItem sheetObject={obj} depth={1} />
        <CollectionItem
          sheet={sheet}
          collection={{
            sheetId: sheet.address.sheetId,
            sheetInstanceId,
            id: 'group',
            name: 'Group',
            members: ['Box'],
          }}
          depth={1}
          members={[]}
        />
        <ContextOverlay />
      </div>
    )
  }
  async function menu(label: string, row = 0) {
    await act(async () =>
      openContextMenu(container.querySelectorAll('[data-header]')[row]),
    )
    const item = getMenuItem(label)
    expect(item).toBeDefined()
    await act(async () => item!.click())
  }
  async function rename(value: string, row = 0, stale = false) {
    await menu('Rename', row)
    const input = container.querySelector('input')!
    await setNativeInputValue(input, value)
    if (stale) base++
    await act(async () =>
      input.dispatchEvent(
        new KeyboardEvent('keydown', {key: 'Enter', bubbles: true}),
      ),
    )
  }
  try {
    await act(async () => root.render(<Outline />))
    await rename('Friendly')
    expect(submit).toHaveBeenLastCalledWith(
      [{uid: 'box', operation: 'display_name', args: ['Friendly']}],
      7,
    )
    await menu('Delete')
    expect(submit).toHaveBeenLastCalledWith(
      [{uid: 'box', operation: 'delete', args: []}],
      7,
    )
    await menu('New collection')
    const created = submit.mock.calls[2][0]
    expect(created).toEqual([
      {
        uid: expect.stringMatching(/^collection:/),
        operation: 'collection',
        args: ['create', expect.any(String), []],
      },
      {uid: created[0].uid, operation: 'collection', args: ['move', ['box']]},
    ])
    await menu(translate('outline.ctx.moveToCollection', {name: 'Other'}))
    expect(submit).toHaveBeenLastCalledWith(
      [
        {
          uid: 'collection:other',
          operation: 'collection',
          args: ['move', ['box']],
        },
      ],
      7,
    )
    await menu(translate('outline.ctx.removeFromCollection'))
    expect(submit).toHaveBeenLastCalledWith(
      [
        {
          uid: 'collection:group',
          operation: 'collection',
          args: ['remove', ['box']],
        },
      ],
      7,
    )
    await rename('Renamed', 1)
    expect(submit).toHaveBeenLastCalledWith(
      [
        {
          uid: 'collection:group',
          operation: 'collection',
          args: ['rename', 'Renamed'],
        },
      ],
      7,
    )
    await menu(translate('outline.ctx.deleteCollection'), 1)
    expect(submit).toHaveBeenLastCalledWith(
      [{uid: 'collection:group', operation: 'collection', args: ['delete']}],
      7,
    )
    await rename('Stale', 0, true)
    expect(submit).toHaveBeenCalledTimes(7)
    expect(studio._store.getCommittedProjectState(projectId)).toEqual(before)
  } finally {
    await act(async () => {
      root.unmount()
      off()
      studio.publicApi.ui.setProjectReadOnly(projectId, false)
    })
    container.remove()
  }
})
