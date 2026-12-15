/*
 * @jest-environment jsdom
 * @jest-environment-options {"customExportConditions": ["node"]}
 */
import React from 'react'
import {act} from 'react'
import ReactDOM from 'react-dom/client'
import {TextDecoder, TextEncoder} from 'node:util'
import type {
  SequenceEditorTree_PrimitiveProp,
  SequenceEditorTree_PropWithChildren,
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

function findPrimitiveProp(
  rows: Array<
    SequenceEditorTree_PropWithChildren | SequenceEditorTree_PrimitiveProp
  >,
  pathToProp: string[],
): SequenceEditorTree_PrimitiveProp | undefined {
  for (const row of rows) {
    if (row.type === 'primitiveProp') {
      if (row.pathToProp.join('.') === pathToProp.join('.')) return row
      continue
    }
    const found = findPrimitiveProp(row.children, pathToProp)
    if (found) return found
  }
  return undefined
}

test('right-clicking a property row removes it from the timeline and keeps its current value', async () => {
  const {prism, val} =
    require('@dreamerbird/dataverse') as typeof import('@dreamerbird/dataverse')
  const {calculateSequenceEditorTree} =
    require('@dreamerbird/workbench/panels/SequenceEditorPanel/layout/tree') as typeof import('@dreamerbird/workbench/panels/SequenceEditorPanel/layout/tree')
  const {togglePropertyKeyframe} =
    require('@dreamerbird/workbench/propEditors/propertyKeyframes') as typeof import('@dreamerbird/workbench/propEditors/propertyKeyframes')
  const {setupTestSheet} =
    require('@dreamerbird/workbench/integration-tests/testUtils') as typeof import('@dreamerbird/workbench/integration-tests/testUtils')
  const PrimitivePropRow = require('./PrimitivePropRow')
    .default as typeof import('./PrimitivePropRow').default

  const {obj, objPublicAPI, sheet, studio} = await setupTestSheet({
    staticOverrides: {byObject: {}},
  })
  const pointer = objPublicAPI.props.position.x
  const sequence = objPublicAPI.sheet.sequence

  await act(async () => {
    studio.transaction(({set}) => set(pointer, 7))
    sequence.position = 0
    togglePropertyKeyframe(obj, pointer)
  })
  expect(sequence.getKeyframes(pointer)).toHaveLength(1)

  const tree = prism(() =>
    calculateSequenceEditorTree(sheet, studio),
  ).getValue()
  const objectRow = tree.children[0]!
  const leaf = findPrimitiveProp(objectRow.children, ['position', 'x'])
  expect(leaf).toBeDefined()

  const container = document.body.appendChild(document.createElement('div'))
  const root = ReactDOM.createRoot(container)
  try {
    await act(async () => root.render(<PrimitivePropRow leaf={leaf!} />))
    const label = container.querySelector<HTMLElement>('[title]')!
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

    expect(sequence.getKeyframes(pointer)).toEqual([])
    expect(val(obj.template.getMapOfValidSequenceTracks_forStudio())).toEqual(
      {},
    )
    expect(objPublicAPI.value.position.x).toBe(7)
  } finally {
    await act(async () => root.unmount())
    container.remove()
  }
})
