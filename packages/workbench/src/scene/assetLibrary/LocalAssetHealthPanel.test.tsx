/** @jest-environment jsdom */
import React, {act} from 'react'
import {createRoot} from 'react-dom/client'
;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true
const getBlobUrl = jest.fn()
const localStoreFor = jest.fn()
const restoreLocalBlob = jest.fn()
const entries = [
  {
    id: 'item',
    kind: 'model',
    name: 'Broken model',
    blobId: 'missing',
    contentHash: '',
  },
]
const listEntries = jest.fn(async () => entries)
jest.doMock('./library', () => ({
  getLibrary: () => ({
    listEntries,
    localStoreFor,
    restoreLocalBlob,
    getBlobUrl,
  }),
}))
jest.doMock('@dreamerbird/workbench/i18n', () => ({
  useT: () => (key: string) => key,
}))
const {LocalAssetHealthPanel} = require('./LocalAssetHealthPanel')

test('reports unavailable local assets and retries the load', async () => {
  getBlobUrl
    .mockRejectedValueOnce(new Error('missing'))
    .mockResolvedValueOnce('blob:test')
  const fetchMock = jest
    .fn()
    .mockResolvedValue({ok: true, blob: async () => new Blob(['ok'])})
  const originalFetch = global.fetch
  global.fetch = fetchMock
  const element = document.createElement('div')
  const root = createRoot(element)
  await act(async () => root.render(<LocalAssetHealthPanel />))
  await act(async () => element.querySelector('button')!.click())
  expect(element.textContent).toContain('Broken model')
  await act(async () => [...element.querySelectorAll('button')][1].click())
  expect(element.textContent).toContain('pg.assetHealth.healthy')
  expect(getBlobUrl).toHaveBeenCalledTimes(2)
  await act(async () => root.unmount())
  global.fetch = originalFetch
})

test('a failed private restore keeps the picker available and a success rescans', async () => {
  const digest = 'a'.repeat(16)
  const entry = {...entries[0], blobId: digest, contentHash: digest}
  listEntries.mockResolvedValueOnce([entry]).mockResolvedValueOnce([])
  localStoreFor.mockReturnValueOnce({readBlob: async () => undefined})
  restoreLocalBlob
    .mockResolvedValueOnce('DIGEST_MISMATCH')
    .mockResolvedValueOnce(undefined)
  const element = document.createElement('div')
  const root = createRoot(element)
  await act(async () => root.render(<LocalAssetHealthPanel />))
  await act(async () => element.querySelector('button')!.click())
  const picker = element.querySelector('input')!
  const backup = new File(['bytes'], 'backup.glb')
  Object.defineProperty(picker, 'files', {value: [backup]})
  const select = () =>
    act(async () => {
      picker.dispatchEvent(new Event('change', {bubbles: true}))
    })
  await select()
  expect(restoreLocalBlob).toHaveBeenCalledWith(entry, backup)
  expect(element.querySelector('[role="alert"]')?.textContent).toContain(
    'DIGEST_MISMATCH',
  )
  await select()
  expect(element.textContent).toContain('pg.assetHealth.healthy')
  expect(element.querySelector('input')).toBeNull()
  await act(async () => root.unmount())
})
