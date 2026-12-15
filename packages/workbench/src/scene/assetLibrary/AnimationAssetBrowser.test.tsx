/* @jest-environment jsdom */
import React, {act} from 'react'
import {createRoot} from 'react-dom/client'

jest.mock('@dreamerbird/workbench/i18n', () => ({
  useT: () => (key: string) => key,
}))
jest.mock('../ui/controls', () => ({
  Button: (props: any) => <button {...props} />,
  Input: (props: any) => <input {...props} />,
}))
jest.mock('../ui/tooltip', () => ({Tooltip: ({children}: any) => children}))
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
const summaries = new Map<string, any>()
const load = jest.fn(async (entry: any) => {
  summaries.set(entry.id, {horizontal: true, kind: 'travel', status: 'ready'})
})
jest.mock('./motionSummaryCache', () => ({
  getCachedMotionSummary: (entry: any) => summaries.get(entry.id),
  loadMotionSummary: (entry: any) => load(entry),
  subscribeMotionSummaries: () => () => {},
}))
const {
  AnimationAssetBrowser,
  AnimationAssetCard,
} = require('./AnimationAssetBrowser')
;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

const entry = (id: string) => ({
  id,
  name: id,
  rig: 'rig',
  duration: 1,
  packs: [],
})

test('horizontal filter offers explicit small batches without loading automatically', async () => {
  summaries.clear()
  load.mockClear()
  const node = document.createElement('div')
  document.body.appendChild(node)
  const root = createRoot(node)
  const entries = Array.from({length: 7}, (_, i) => entry(`item${i}`))
  summaries.set('item0', {horizontal: true})
  act(() =>
    root.render(
      <AnimationAssetBrowser
        entries={entries}
        renderCard={(e: any) => <div key={e.id}>{e.name}</div>}
      />,
    ),
  )
  const select = node.querySelector(
    'select[aria-label="pg.motion.filter"]',
  ) as HTMLSelectElement
  act(() => {
    select.value = 'moving'
    select.dispatchEvent(new Event('change', {bubbles: true}))
  })
  expect(node.querySelector('output')?.textContent).toBe('1 / 7')
  expect(node.textContent).not.toContain('pg.lib.animationNoResults')
  expect(node.textContent).toContain('item0')
  expect(node.textContent).not.toContain('item1')
  expect(load).not.toHaveBeenCalled()
  const button = [...node.querySelectorAll('button')].find(
    (b) => b.textContent === 'pg.motion.analyzePending',
  )!
  await act(async () => {
    button.click()
    await Promise.resolve()
  })
  expect(load).toHaveBeenCalledTimes(5)
  act(() => root.unmount())
  node.remove()
})

test('combining filters without a search shows an empty result and count', () => {
  summaries.clear()
  summaries.set('walk', {horizontal: true})
  summaries.set('idle', {horizontal: false})
  const node = document.createElement('div')
  const root = createRoot(node)
  const entries = [
    {...entry('walk'), packs: ['Travel']},
    {...entry('idle'), packs: ['Standing']},
  ]
  act(() =>
    root.render(
      <AnimationAssetBrowser
        entries={entries}
        renderCard={(e: any) => <div key={e.id}>{e.name}</div>}
      />,
    ),
  )
  const [motion, pack] = node.querySelectorAll('select')
  expect(node.querySelector('output')?.textContent).toBe('2')
  act(() => {
    motion.value = 'moving'
    motion.dispatchEvent(new Event('change', {bubbles: true}))
    pack.value = 'pack:Standing'
    pack.dispatchEvent(new Event('change', {bubbles: true}))
  })
  expect(node.querySelector('output')?.textContent).toBe('0 / 2')
  expect(node.querySelector('[role="status"]')?.textContent).toBe(
    'pg.lib.animationNoResults',
  )
  act(() => root.unmount())
})

test('card distinguishes unknown units from unanalysed and failed', () => {
  summaries.clear()
  summaries.set('known', {
    kind: 'unknown',
    status: 'unknownUnits',
    horizontal: false,
  })
  const node = document.createElement('div')
  document.body.appendChild(node)
  const root = createRoot(node)
  act(() =>
    root.render(
      <AnimationAssetCard entry={entry('known')} onPick={() => {}} />,
    ),
  )
  expect(
    node.querySelector('[aria-label*="pg.motion.unknownUnits"]'),
  ).not.toBeNull()
  expect(node.textContent).not.toContain('pg.motion.retry')
  act(() => root.unmount())
  node.remove()
})

test('visible card reports a failed load and can retry', async () => {
  summaries.clear()
  load.mockReset()
  load
    .mockRejectedValueOnce(new Error('offline'))
    .mockImplementationOnce(async (item: any) => {
      summaries.set(item.id, {
        kind: 'travel',
        status: 'ready',
        horizontal: true,
      })
    })
  let observerCallback: IntersectionObserverCallback
  const previous = globalThis.IntersectionObserver
  ;(globalThis as any).IntersectionObserver = class {
    constructor(callback: IntersectionObserverCallback) {
      observerCallback = callback
    }
    observe() {
      observerCallback(
        [{isIntersecting: true} as IntersectionObserverEntry],
        this as unknown as IntersectionObserver,
      )
    }
    disconnect() {}
  }
  const node = document.createElement('div')
  document.body.appendChild(node)
  const root = createRoot(node)
  await act(async () => {
    root.render(<AnimationAssetCard entry={entry('retry')} onPick={() => {}} />)
    await Promise.resolve()
  })
  expect(node.textContent).toContain('pg.motion.failed')
  const button = [...node.querySelectorAll('button')].find(
    (b) => b.textContent === 'pg.motion.retry',
  )!
  await act(async () => {
    button.click()
    await Promise.resolve()
  })
  expect(load).toHaveBeenCalledTimes(2)
  expect(node.textContent).not.toContain('pg.motion.failed')
  act(() => root.unmount())
  node.remove()
  globalThis.IntersectionObserver = previous
})
