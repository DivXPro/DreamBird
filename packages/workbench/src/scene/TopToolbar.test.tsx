/*
 * @jest-environment jsdom
 */
/**
 * 顶栏分组与变换模式组(移动/旋转/缩放)的测试:
 * 导出与退出固定在最右侧;模式组互斥单选(当前模式带 selected 高亮),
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
  beginInteraction,
  registerOperator,
  setInteractionContext,
} from './interaction'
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
Object.assign(globalThis, {IS_REACT_ACT_ENVIRONMENT: true})
const {TopToolbar} = require('./TopToolbar') as typeof ToolbarModule

it('shows a separate pose mode tray and defaults to local on each session', () => {
  const {el, unmount} = renderToolbar({})
  try {
    act(() => enterDraftPoseSession('character', {onCapture: () => {}}))
    const local = modeButton(el, 'Local')
    const tray = local.closest('[role="group"]')!
    const editing = el.querySelector('[role="group"][aria-label="Editing"]')
    expect(tray.closest('[data-selection-bar]')).not.toBeNull()
    expect(editing?.closest('.cs-toolbar-bar')).not.toBeNull()
    expect(tray.contains(modeButton(el, 'Full body'))).toBe(true)
    expect(local.querySelector('svg')).not.toBeNull()
    expect(modeButton(el, 'Full body').querySelector('svg')).not.toBeNull()
    expect(el.querySelector('[aria-label="Done"]')).toBeNull()
    expect(modeButton(el, 'Local').getAttribute('aria-pressed')).toBe('true')
    act(() => modeButton(el, 'Full body').click())
    expect(modeButton(el, 'Full body').getAttribute('aria-pressed')).toBe(
      'true',
    )
    act(() => modeButton(el, 'Forward kinematics (FK)').click())
    expect(
      modeButton(el, 'Forward kinematics (FK)').getAttribute('aria-pressed'),
    ).toBe('true')
    expect(
      modeButton(el, 'Limit joint rotation').getAttribute('aria-pressed'),
    ).toBe('false')
    expect(tray.contains(modeButton(el, 'Mirror pose'))).toBe(true)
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
  onEnterPose?: () => void
  viewport?: {canvas: null}
  readOnly?: boolean
  shotView?: boolean
  gizmoMode?: GizmoMode
  onSelectGizmoMode?: (mode: GizmoMode) => void
  renderMode?: ViewportRenderMode
  onSelectRenderMode?: (mode: ViewportRenderMode) => void
  characterNamesVisible?: boolean
  onToggleCharacterNames?: () => void
  exporting?: boolean
  onCloseScene?: () => void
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
      exporting: next.exporting ?? false,
      onCloseScene: next.onCloseScene,
      exportDisabled: false,
      onExportImage: () => {},
      onExportVideo: () => {},
      onStopExport: () => {},
      viewport: next.viewport,
      onEnterPose: next.onEnterPose,
      readOnly: next.readOnly,
      shotView: next.shotView ?? false,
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
      'Display',
      'Camera view',
      'Export',
    ]) {
      expect(actions.contains(modeButton(el, name))).toBe(true)
    }
    for (const name of ['Add', 'Display', 'Export']) {
      const trigger = modeButton(el, name)
      expect(trigger.textContent).toBe('')
      expect(trigger.querySelectorAll('svg')).toHaveLength(1)
    }
    expect(actions.querySelector('[data-tool-menu="modeling"]')).toBeNull()
    expect(el.querySelector('[data-selection-bar]')).toBeNull()
    unmount()
  })

  it('keeps export and close after host actions even during export', () => {
    const host = {
      headerActions: <a href="/projects">Projects</a>,
      onCloseScene: jest.fn(),
    }
    const {el, rerender, unmount} = renderToolbar(host)
    try {
      const toolbar = el.querySelector('[role="toolbar"]')!
      const output = toolbar.querySelector(
        '[role="group"][aria-label="Output"]',
      )!
      expect(toolbar.lastElementChild).toBe(output)
      expect(
        output.previousElementSibling!.querySelector('a[href="/projects"]'),
      ).not.toBeNull()
      expect(output.firstElementChild).toBe(modeButton(el, 'Export'))
      expect(output.lastElementChild).toBe(modeButton(el, 'Close scene'))
      rerender({...host, exporting: true})
      expect(output.firstElementChild).toBe(modeButton(el, 'Stop & save'))
      expect(output.lastElementChild).toBe(modeButton(el, 'Close scene'))
      act(() => modeButton(el, 'Close scene').click())
      expect(host.onCloseScene).toHaveBeenCalledTimes(1)
    } finally {
      unmount()
    }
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

it('keeps independent manga and name toggles in one display menu', async () => {
  const callbacks = {
    onToggleCharacterNames: jest.fn(),
    onSelectRenderMode: jest.fn(),
  }
  const {el, rerender, unmount} = renderToolbar(callbacks)
  try {
    expect(el.querySelector('[role="switch"]')).toBeNull()
    await act(async () => modeButton(el, 'Display').click())
    const menu = document.querySelector('[data-tool-menu-content="display"]')!
    const toggle = (label: string) =>
      menu.querySelector<HTMLElement>(
        `[role="menuitemcheckbox"][aria-label="${label}"]`,
      )!
    const manga = toggle('Manga mode')
    const names = toggle('Show character names')
    expect(menu.querySelectorAll('[role="menuitemcheckbox"]')).toHaveLength(3)
    expect(manga.getAttribute('aria-checked')).toBe('false')
    expect(names.getAttribute('aria-checked')).toBe('false')
    await act(async () => manga.click())
    expect(callbacks.onSelectRenderMode).toHaveBeenLastCalledWith('line')
    expect(callbacks.onToggleCharacterNames).not.toHaveBeenCalled()
    rerender({...callbacks, renderMode: 'line'})
    expect(manga.getAttribute('aria-checked')).toBe('true')
    expect(names.getAttribute('aria-checked')).toBe('false')
    await act(async () => names.click())
    expect(callbacks.onToggleCharacterNames).toHaveBeenCalledTimes(1)
    expect(callbacks.onSelectRenderMode).toHaveBeenCalledTimes(1)
    rerender({...callbacks, renderMode: 'line', characterNamesVisible: true})
    expect(names.getAttribute('aria-checked')).toBe('true')
    await act(async () => manga.click())
    expect(callbacks.onSelectRenderMode).toHaveBeenLastCalledWith('original')
    await act(async () => names.click())
    expect(callbacks.onToggleCharacterNames).toHaveBeenCalledTimes(2)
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

it('keeps the main row stable and hands shortcuts back after each tool', () => {
  const viewport = {canvas: null}
  const {el, unmount, rerender} = renderToolbar({viewport})
  const row = el.querySelector('[role=toolbar]')!
  const hint = () => el.querySelector('.cs-context-status')?.textContent
  const cleanup: Array<() => void> = []
  const enter = (mode: string, operators: string[], selectionCount = 0) => {
    act(() => {
      cleanup.push(setInteractionContext({mode, operators, selectionCount}))
    })
    expect(el.querySelectorAll('[role=toolbar]')).toHaveLength(
      mode === 'path' ? 2 : 1,
    )
    expect(el.querySelector('[role=toolbar]')).toBe(row)
  }
  try {
    expect(row.getAttribute('data-context')).toBe('idle')
    expect(hint()).toBe('Click an object to select it')
    const run = jest.fn()
    for (const id of [
      'transform.move',
      'path.draw',
      'path.finish',
      'path.exit',
      'camera.toggleView',
    ])
      cleanup.push(registerOperator({id, run: () => run(id)}))
    enter('object', ['transform.move'], 2)
    expect(row.getAttribute('data-context')).toBe('selection')
    expect(hint()).toBe('Selected: 2 · G Move')
    act(() => modeButton(el, 'Move').click())
    expect(run).toHaveBeenLastCalledWith('transform.move')
    enter('path', ['path.draw', 'path.exit'])
    expect(modeButton(el, 'Move').disabled).toBe(false)
    act(() => modeButton(el, 'Draw points').click())
    expect(run).toHaveBeenLastCalledWith('path.draw')
    act(() => {
      const owner = beginInteraction({
        mode: 'path',
        tool: 'path.draw',
        operators: ['path.finish'],
      })!
      cleanup.push(owner.end)
    })
    rerender({})
    expect(modeButton(el, 'Draw points').getAttribute('aria-pressed')).toBe(
      'true',
    )
    expect(hint()).toContain('Enter')
    expect(modeButton(el, 'Camera view').disabled).toBe(true)
    act(() => modeButton(el, 'Draw points').click())
    expect(run).toHaveBeenLastCalledWith('path.finish')
    act(() => cleanup.pop()!())
    rerender({viewport})
    act(() => modeButton(el, 'Exit editing (Tab)').click())
    expect(run).toHaveBeenLastCalledWith('path.exit')
    enter('mesh', [])
    expect(hint()).toContain('Shift')
    enter('pose', ['pose.exit'])
    expect(hint()).toBe('Esc to finish')
    enter('camera', ['camera.toggleView'])
    rerender({shotView: true})
    expect(hint()).toContain('Numpad 0')
    expect(modeButton(el, 'Move').disabled).toBe(true)
    act(() => modeButton(el, 'Camera view').click())
    expect(run).toHaveBeenLastCalledWith('camera.toggleView')
    rerender({viewport, readOnly: true})
    expect(hint()).toBeUndefined()
    expect(modeButton(el, 'Move').disabled).toBe(true)
  } finally {
    unmount()
    cleanup.reverse().forEach((fn) => fn())
  }
})

it('shows local IK for a selected character and starts the requested mode on click', () => {
  const onEnterPose = jest.fn(() => enterPoseSession('character'))
  const {el, unmount} = renderToolbar({onEnterPose})
  try {
    expect(
      modeButton(el, 'Local').closest('[data-selection-bar]'),
    ).not.toBeNull()
    expect(modeButton(el, 'Local').getAttribute('aria-pressed')).toBe('true')
    expect(modeButton(el, 'Object mode').disabled).toBe(false)
    expect(onEnterPose).not.toHaveBeenCalled()
    act(() => modeButton(el, 'Full body').click())
    expect(onEnterPose).toHaveBeenCalledTimes(1)
    expect(modeButton(el, 'Pose mode').disabled).toBe(false)
    expect(modeButton(el, 'Full body').getAttribute('aria-pressed')).toBe(
      'true',
    )
    act(() => clearPoseSession())
    expect(modeButton(el, 'Local').getAttribute('aria-pressed')).toBe('true')
  } finally {
    act(() => clearPoseSession())
    unmount()
  }
})

it('limits the mode menu to object and pose for a rig and enters local IK', async () => {
  const {el, unmount} = renderToolbar({
    onEnterPose: () => enterPoseSession('character'),
  })
  const item = (id: string) =>
    document.querySelector<HTMLElement>(
      `[data-tool-menu-content="mode"] [data-command="mode.${id}"]`,
    )
  try {
    await act(async () => modeButton(el, 'Object mode').click())
    expect(item('edit')).toBeNull()
    await act(async () => item('pose')!.click())
    expect(modeButton(el, 'Local').getAttribute('aria-pressed')).toBe('true')
    await act(async () => modeButton(el, 'Pose mode').click())
    await act(async () => item('object')!.click())
    expect(modeButton(el, 'Object mode').disabled).toBe(false)
  } finally {
    act(() => clearPoseSession())
    unmount()
  }
})
