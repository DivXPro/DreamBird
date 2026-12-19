/** @jest-environment jsdom */
import React, {act} from 'react'
import {createRoot} from 'react-dom/client'
;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true
jest.doMock('@dreamerbird/workbench/i18n', () => ({
  useT: () => (key: string) => key,
}))
jest.doMock('../collaboration/assetHealth', () => ({
  scanAssetHealth: () => [
    {
      id: 'model-broken',
      code: 'MISSING',
      references: ['object:1'],
      actions: ['retry'],
    },
  ],
}))
jest.doMock('../collaboration/domainAssets', () => ({
  projectAssets: jest.fn(() => []),
}))
jest.doMock('../collaboration/boneMapping', () => ({
  previewBoneMapping: jest.fn(),
  canRemoveBoneMapping: () => true,
}))
const {AssetHealthPanel} = require('./AssetHealthPanel')

test('reports a broken asset and submits a retry at the current revision', async () => {
  const submitTarget = jest.fn().mockResolvedValue(true)
  const view = {revision: 7, snapshot: {state: {}}}
  const editor = {
    view: () => view,
    subscribe: () => () => {},
    canEdit: () => true,
    submitTarget,
  }
  const element = document.createElement('div')
  const root = createRoot(element)
  await act(async () => root.render(<AssetHealthPanel editor={editor} />))
  await act(async () => element.querySelector('button')!.click())
  expect(element.textContent).toContain('model-broken')
  expect(element.textContent).toContain('object:1')
  await act(async () =>
    [...element.querySelectorAll('button')]
      .find((button) => button.textContent === 'pg.assetHealth.action.retry')!
      .click(),
  )
  expect(submitTarget).toHaveBeenCalledWith(
    {
      uid: 'asset:model-broken',
      operation: 'repair_asset',
      args: ['{"action":"retry"}'],
    },
    7,
  )
  await act(async () => root.unmount())
})

test('joint picker keeps edits on their observed revision and can remove unused mappings', async () => {
  const {projectAssets} = require('../collaboration/domainAssets')
  const {previewBoneMapping} = require('../collaboration/boneMapping')
  projectAssets.mockReturnValue([
    {entry: {kind: 'model', id: 'model-broken', name: {invalid: true}}},
    {entry: {kind: 'model', id: 'model-1', name: 'Actor'}},
    {entry: {kind: 'pose', id: 'pose-1', name: 'Look'}},
  ])
  const bone = (id: string, node: number) => ({id, node, path: '/Arm/' + id})
  previewBoneMapping.mockImplementation(
    (
      state: {version: number},
      _target: string,
      _source: string,
      overrides = {},
    ) => ({
      version: state.version,
      overrides,
      pairs: {a: 'left', b: 'right'},
      ambiguous: [],
      unresolved: [],
      source: {bones: [bone('a', 0), bone('b', 1)]},
      target: {bones: [bone('left', 4), bone('right', 9)]},
    }),
  )
  const submitTarget = jest.fn().mockResolvedValue(true)
  let view = {revision: 8, snapshot: {state: {version: 1}}}
  let refresh = () => {}
  const editor = {
    view: () => view,
    subscribe: (fn: () => void) => {
      refresh = fn
      return () => {}
    },
    canEdit: () => true,
    submitTarget,
  }
  const element = document.createElement('div')
  const root = createRoot(element)
  await act(async () => root.render(<AssetHealthPanel editor={editor} />))
  await act(async () => element.querySelector('button')!.click())
  const button = (id: string) =>
    [...element.querySelectorAll('button')].find(
      (b) => b.textContent === 'pg.assetHealth.' + id,
    )!
  const select = async (i: number, value: string) =>
    act(async () => {
      const input = element.querySelectorAll('select')[i]
      input.value = value
      input.dispatchEvent(new Event('change', {bubbles: true}))
    })
  await select(0, 'model-1')
  await select(1, 'pose-1')
  expect(element.textContent).toContain('/Arm/a (#0)')
  await select(3, 'right')
  await select(2, 'b')
  expect(element.querySelectorAll('select')[3].options[2].disabled).toBe(true)
  await act(async () => {
    view = {revision: 9, snapshot: {state: {version: 2}}}
    refresh()
  })
  expect(button('saveMapping').disabled).toBe(true)
  expect(button('removeMapping').disabled).toBe(true)
  await act(async () => button('reloadMapping').click())
  await act(async () => button('removeMapping').click())
  expect(submitTarget).toHaveBeenCalledWith(
    {
      uid: 'asset:model-1',
      operation: 'map_bones',
      args: [JSON.stringify({sourceId: 'pose-1', version: 2, remove: true})],
    },
    9,
  )
  await act(async () => root.unmount())
})
