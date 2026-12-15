/*
 * @jest-environment jsdom
 * @jest-environment-options {"customExportConditions": ["node"]}
 */
import React from 'react'
import {act} from 'react'
import ReactDOM from 'react-dom/client'
import {TextDecoder, TextEncoder} from 'node:util'
import type {
  SequenceEditorTree_PropWithChildren,
  SequenceEditorTree_PrimitiveProp,
} from '@dreamerbird/workbench/panels/SequenceEditorPanel/layout/tree'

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

function findCompoundProp(
  rows: Array<
    SequenceEditorTree_PropWithChildren | SequenceEditorTree_PrimitiveProp
  >,
  pathToProp: string[],
): SequenceEditorTree_PropWithChildren | undefined {
  for (const row of rows) {
    if (row.type !== 'propWithChildren') continue
    if (row.pathToProp.join('.') === pathToProp.join('.')) return row
    const found = findCompoundProp(row.children, pathToProp)
    if (found) return found
  }
  return undefined
}

test('right-clicking an empty folder track removes all of its descendant tracks', async () => {
  const {prism, val} =
    require('@dreamerbird/dataverse') as typeof import('@dreamerbird/dataverse')
  const {getWorkbenchSync} =
    require('@dreamerbird/core') as typeof import('@dreamerbird/core')
  const {calculateSequenceEditorTree} =
    require('@dreamerbird/workbench/panels/SequenceEditorPanel/layout/tree') as typeof import('@dreamerbird/workbench/panels/SequenceEditorPanel/layout/tree')
  const {setupTestSheet} =
    require('@dreamerbird/workbench/integration-tests/testUtils') as typeof import('@dreamerbird/workbench/integration-tests/testUtils')
  const PropWithChildrenRow = require('./PropWithChildrenRow')
    .default as typeof import('./PropWithChildrenRow').default

  const {obj, objPublicAPI, sheet, studio} = await setupTestSheet({
    staticOverrides: {byObject: {}},
  })

  getWorkbenchSync()!.transaction(({sequenceProp}) => {
    sequenceProp(objPublicAPI.props.position.x)
    sequenceProp(objPublicAPI.props.position.y)
  })
  expect(val(obj.template.getMapOfValidSequenceTracks_forStudio())).toEqual({
    position: {
      x: expect.any(String),
      y: expect.any(String),
    },
  })

  const tree = prism(() =>
    calculateSequenceEditorTree(sheet, studio),
  ).getValue()
  const folder = findCompoundProp(tree.children[0]!.children, ['position'])
  expect(folder).toBeDefined()

  const container = document.body.appendChild(document.createElement('div'))
  const root = ReactDOM.createRoot(container)
  try {
    await act(async () => root.render(<PropWithChildrenRow leaf={folder!} />))
    const label = container.querySelector<HTMLElement>('[title="position"]')!
    const rowHead = label.parentElement!

    await act(async () => {
      rowHead.dispatchEvent(
        new MouseEvent('contextmenu', {
          bubbles: true,
          cancelable: true,
          button: 2,
        }),
      )
    })

    const item = Array.from(
      document.querySelectorAll<HTMLElement>('[role="menuitem"]'),
    ).find((menuItem) => menuItem.textContent === 'Clear property animation')
    expect(item).toBeDefined()

    await act(async () => item!.click())

    expect(val(obj.template.getMapOfValidSequenceTracks_forStudio())).toEqual(
      {},
    )
    expect(objPublicAPI.value.position.x).toBe(0)
    expect(objPublicAPI.value.position.y).toBe(0)
  } finally {
    await act(async () => root.unmount())
    container.remove()
  }
})
