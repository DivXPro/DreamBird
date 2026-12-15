/*
 * @jest-environment jsdom
 */
/**
 * 顶栏分组与变换模式组(移动/旋转/缩放)的测试:
 * 四组连体容器带间隔排列;模式组互斥单选(当前模式带 selected 高亮),
 * 点击把对应 mode 传给 onSelectGizmoMode(与 G/R/S、右键菜单同源)。
 * 漫画模式用一个开关切换原始/线稿两种状态，阴影网点由宿主配置。
 * jsdom 直渲(无 testing-library),与 App.hostFlows.test.tsx 同一套手法。
 */
import React from 'react'
import {act} from 'react'
import ReactDOM from 'react-dom/client'
import type * as ToolbarModule from './TopToolbar'
import type {GizmoMode} from './PlacementManager'
import type {ViewportRenderMode} from './mangaViewport'
// 模块加载即把 pg.* 词条注入 i18n 单例;tips 断言依赖英文词典
import './i18n'
import {
  clearPoseSession,
  enterPoseSession,
  enterDraftPoseSession,
  getPoseManipulatorMode,
  setPoseManipulatorMode,
  setPoseSelectionModes,
} from './poseMode/poseSession'

// studio 的 ToolbarIconButton 依赖 react-merge-refs,jest 把它映射成了
// identity-obj-proxy(纯 ESM,transform 覆盖不到),这里补一个真实现。
// jest-esbuild 不提升 jest.mock,doMock 先行登记、再运行时 require。
jest.doMock('react-merge-refs', () => ({
  mergeRefs: (refs: Array<React.Ref<unknown> | undefined>) => (el: unknown) => {
    for (const ref of refs) {
      if (!ref) continue
      if (typeof ref === 'function') ref(el)
      else (ref as React.MutableRefObject<unknown>).current = el
    }
  },
}))
const {TopToolbar} = require('./TopToolbar') as typeof ToolbarModule

it('shows a separate pose mode tray and defaults to local on each session', () => {
  const {el, unmount} = renderToolbar({})
  try {
    act(() => enterDraftPoseSession('character', {onCapture: () => {}}))
    const local = modeButton(el, 'Local')
    const tray = local.closest('[role="group"]')!
    const editing = el.querySelector('[role="group"][aria-label="Editing"]')
    expect(tray.nextElementSibling).toBe(editing)
    expect(tray.contains(modeButton(el, 'Full body'))).toBe(true)
    expect(local.querySelector('svg')).not.toBeNull()
    expect(modeButton(el, 'Full body').querySelector('svg')).not.toBeNull()
    expect(el.querySelector('[aria-label="Done"]')).toBeNull()
    expect(modeButton(el, 'Local').getAttribute('aria-pressed')).toBe('true')
    act(() => modeButton(el, 'Full body').click())
    expect(modeButton(el, 'Full body').getAttribute('aria-pressed')).toBe(
      'true',
    )
    act(() => enterPoseSession('character'))
    expect(modeButton(el, 'Local').getAttribute('aria-pressed')).toBe('true')
    act(() => clearPoseSession())
    expect(el.querySelector('[aria-label="Local"]')).toBeNull()
  } finally {
    act(() => clearPoseSession())
    unmount()
  }
})

function renderToolbar(overrides: {
  gizmoMode?: GizmoMode
  onSelectGizmoMode?: (mode: GizmoMode) => void
  renderMode?: ViewportRenderMode
  onSelectRenderMode?: (mode: ViewportRenderMode) => void
  characterNamesVisible?: boolean
  onToggleCharacterNames?: () => void
  headerActions?: React.ReactNode
}) {
  const el = document.createElement('div')
  document.body.appendChild(el)
  const root = ReactDOM.createRoot(el)
  const render = (next: typeof overrides) => {
    const props = {
      onToggleModelLibrary: () => {},
      onTogglePathLibrary: () => {},
      onAddCamera: () => {},
      onAddAnchor: () => {},
      exporting: false,
      exportDisabled: false,
      onExportImage: () => {},
      onExportVideo: () => {},
      onStopExport: () => {},
      shotView: false,
      onToggleShotView: () => {},
      hasCamera: true,
      viewLocked: false,
      gizmoMode: next.gizmoMode ?? 'select',
      onSelectGizmoMode: next.onSelectGizmoMode ?? (() => {}),
      renderMode: next.renderMode ?? 'original',
      onSelectRenderMode: next.onSelectRenderMode ?? (() => {}),
      characterNamesVisible: next.characterNamesVisible ?? false,
      onToggleCharacterNames: next.onToggleCharacterNames ?? (() => {}),
      headerActions: next.headerActions,
    } as const
    act(() => {
      root.render(<TopToolbar {...props} />)
    })
  }
  render(overrides)
  return {
    el,
    rerender: (next: typeof overrides) => render(next),
    unmount: () => {
      act(() => root.unmount())
      el.remove()
    },
  }
}

/** Locate the transform control by its accessible name. */
function modeButton(el: HTMLElement, tip: string): HTMLButtonElement {
  const btn = [...el.querySelectorAll('button')].find(
    (b) => b.getAttribute('aria-label') === tip,
  )
  if (!btn) throw new Error(`mode button "${tip}" not found`)
  return btn
}

describe('TopToolbar 分组', () => {
  it('puts transforms, creation, rendering, and export in one toolbar', () => {
    const {el, unmount} = renderToolbar({})
    const actions = el.querySelector(
      '[role="toolbar"][aria-label="Viewport actions"]',
    )!
    expect(actions).not.toBeNull()
    for (const name of [
      'Select',
      'Move',
      'Rotate',
      'Scale',
      'Add',
      'Manga mode',
      'Character names',
      'Camera view',
      'Export',
    ]) {
      expect(actions.contains(modeButton(el, name))).toBe(true)
    }
    expect(actions.querySelector('[data-tool-menu="modeling"]')).toBeNull()
    expect(el.querySelector('[data-selection-bar]')).toBeNull()
    unmount()
  })

  it('places host navigation alongside export in the output group', () => {
    const {el, unmount} = renderToolbar({
      headerActions: <a href="/projects">Projects</a>,
    })
    const toolbar = el.querySelector('[role="toolbar"]')!
    const editing = toolbar.querySelector(
      '[role="group"][aria-label="Editing"]',
    )!
    const output = toolbar.querySelector('[role="group"][aria-label="Output"]')!
    expect(editing?.nextElementSibling).toBe(output)
    expect(editing?.contains(modeButton(el, 'Rotate'))).toBe(true)
    expect(output?.contains(modeButton(el, 'Export'))).toBe(true)
    expect(output?.querySelector('a[href="/projects"]')).toBeInstanceOf(
      HTMLElement,
    )
    unmount()
  })
})

it('uses the global transform buttons for pose manipulation and restores object mode', () => {
  const onSelectGizmoMode = jest.fn()
  const {el, unmount} = renderToolbar({gizmoMode: 'scale', onSelectGizmoMode})
  try {
    act(() => {
      setPoseSelectionModes({move: true, rotate: true})
      setPoseManipulatorMode('move')
      enterPoseSession('character')
    })
    expect(modeButton(el, 'Move').getAttribute('aria-pressed')).toBe('true')
    expect(modeButton(el, 'Scale').disabled).toBe(true)
    expect(modeButton(el, 'Select').disabled).toBe(true)
    act(() => modeButton(el, 'Rotate').click())
    expect(getPoseManipulatorMode()).toBe('rotate')
    expect(modeButton(el, 'Rotate').getAttribute('aria-pressed')).toBe('true')
    expect(onSelectGizmoMode).not.toHaveBeenCalled()
    act(() => setPoseManipulatorMode('move'))
    expect(modeButton(el, 'Move').getAttribute('aria-pressed')).toBe('true')
    act(() => setPoseManipulatorMode('rotate'))
    act(() => setPoseSelectionModes({move: false, rotate: true}))
    expect(modeButton(el, 'Move').disabled).toBe(true)
    act(() => clearPoseSession())
    expect(modeButton(el, 'Scale').getAttribute('aria-pressed')).toBe('true')
    expect(modeButton(el, 'Scale').disabled).toBe(false)
  } finally {
    act(() => {
      clearPoseSession()
      setPoseManipulatorMode('move')
      setPoseSelectionModes({move: true, rotate: true})
    })
    unmount()
  }
})

it('toggles character names independently of manga mode', () => {
  const onToggleCharacterNames = jest.fn()
  const {el, rerender, unmount} = renderToolbar({onToggleCharacterNames})
  try {
    const toggle = () =>
      el.querySelector<HTMLButtonElement>(
        'button[role="switch"][aria-label="Character names"]',
      )!
    expect(toggle()?.getAttribute('aria-checked')).toBe('false')
    act(() => toggle().click())
    expect(onToggleCharacterNames).toHaveBeenCalledTimes(1)

    rerender({
      renderMode: 'line',
      characterNamesVisible: true,
      onToggleCharacterNames,
    })
    expect(toggle().getAttribute('aria-checked')).toBe('true')
    act(() => toggle().click())
    expect(onToggleCharacterNames).toHaveBeenCalledTimes(2)
  } finally {
    unmount()
  }
})

it('switches directly from the original render to line art', () => {
  const onSelectRenderMode = jest.fn()
  const {el, unmount} = renderToolbar({
    onSelectRenderMode,
  })
  const toggle = el.querySelector<HTMLButtonElement>(
    'button[role="switch"][aria-label="Manga mode"]',
  )!
  expect(toggle.getAttribute('aria-checked')).toBe('false')
  act(() => toggle.click())
  expect(onSelectRenderMode).toHaveBeenLastCalledWith('line')
  unmount()
})

it('turns manga mode off and leaves shadow controls to the host', () => {
  const onSelectRenderMode = jest.fn()
  const {el, unmount} = renderToolbar({
    renderMode: 'line',
    onSelectRenderMode,
  })

  try {
    const toggle = modeButton(el, 'Manga mode')
    expect(toggle.getAttribute('aria-checked')).toBe('true')
    expect(el.querySelector('[aria-label="Cast shadow"]')).toBeNull()
    expect(el.querySelector('[aria-label="Halftone shading"]')).toBeNull()
    act(() => toggle.click())
    expect(onSelectRenderMode).toHaveBeenLastCalledWith('original')
  } finally {
    unmount()
  }
})

describe('变换模式组', () => {
  it('当前模式的按钮带 selected 高亮,其余不带', () => {
    const {el, unmount} = renderToolbar({gizmoMode: 'rotate'})
    expect(modeButton(el, 'Select').classList.contains('selected')).toBe(false)
    expect(modeButton(el, 'Move').classList.contains('selected')).toBe(false)
    expect(modeButton(el, 'Rotate').classList.contains('selected')).toBe(true)
    expect(modeButton(el, 'Scale').classList.contains('selected')).toBe(false)
    unmount()
  })

  it('点击模式按钮传出对应 mode', () => {
    const onSelectGizmoMode = jest.fn()
    const {el, unmount} = renderToolbar({onSelectGizmoMode})
    for (const [tip, mode] of [
      ['Select', 'select'],
      ['Move', 'translate'],
      ['Rotate', 'rotate'],
      ['Scale', 'scale'],
    ] as const) {
      act(() => {
        modeButton(el, tip).dispatchEvent(
          new MouseEvent('click', {bubbles: true}),
        )
      })
      expect(onSelectGizmoMode).toHaveBeenLastCalledWith(mode)
    }
    expect(onSelectGizmoMode).toHaveBeenCalledTimes(4)
    unmount()
  })
})
