/*
 * @jest-environment jsdom
 */
/**
 * 纯查看器模式的骨架族标签(终审 M-6):改名入口与导入/删除入口同套
 * canWrite 判别——纯查看器下标签仍是纯展示,点击不再弹改名 prompt
 * (修复前可点但 setRigAlias 抛 auth 被 catch 成 console-only)。
 *
 * 重依赖逐项 doMock(与 WorkbenchViewport.test.tsx 同套手法;jest-esbuild
 * 不提升 jest.mock,doMock 先行登记 + 运行时 require):
 * PlacementManager(three/r3f 重链)、importPipeline/thumbnail(导入与
 * 缩略图副作用)、useModelThumbUrl(hook)、PathPresetThumb(预设卡片)、
 * contextMenu(studio ContextMenu)。i18n 用模块级 fallback(全局
 * translate 单例,pg.* 词条已由 studio i18n 模块注册)。
 */
import React, {act} from 'react'
import ReactDOM from 'react-dom/client'
import type {ProjectId} from '@dreamerbird/core'
import {getLanguage, I18nProvider} from '@dreamerbird/workbench/i18n'
import {setProjectReadOnly} from '@dreamerbird/workbench/projectUserEditing'
import {setWorkbenchLocale} from '../i18n'
import type {WritableLibrarySource} from './source'
import {StaticCatalogSource} from './staticCatalogSource'
import type {AnimationEntry, LibraryEntry, ModelEntry} from './types'
;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

const noop = () => {}
jest.doMock('../PlacementManager', () => ({
  __esModule: true,
  countLibraryEntryUsage: () => 0,
}))
jest.doMock('./importPipeline', () => ({
  __esModule: true,
  planImport: async () => {
    throw new Error('test 未布置导入')
  },
  executeImport: async () => {},
  realImportDeps: () => ({}),
}))
jest.doMock('./thumbnail', () => ({
  __esModule: true,
  backfillModelThumbnails: async () => {},
}))
jest.doMock('./useModelThumbUrl', () => ({
  __esModule: true,
  useModelThumbUrl: () => ({
    getThumbUrl: () => undefined,
    dropThumbUrl: noop,
  }),
}))
jest.doMock('../PathPresetThumb', () => ({
  __esModule: true,
  PathPresetThumb: () => null,
}))
jest.doMock('../contextMenu', () => ({
  __esModule: true,
  CanvasContextMenu: ({
    items,
  }: {
    items: {label: string; callback: () => void}[]
  }) => (
    <div role="menu">
      {items.map(({label, callback}) => (
        <button type="button" role="menuitem" key={label} onClick={callback}>
          {label}
        </button>
      ))}
    </div>
  ),
}))

const {AssetLibraryPanel} = require('./AssetLibraryPanel') as {
  AssetLibraryPanel: (props: Record<string, unknown>) => React.ReactElement
}
const {configureLibrary} = require('./library') as {
  configureLibrary: typeof import('./library').configureLibrary
}

/** 造一个持有一条姿势条目(骨架 rig-test)的源;writable 决定查看器模式 */
function makeSource(
  writable: boolean,
  entries: LibraryEntry[] = [
    {
      id: 'pose-1',
      kind: 'pose',
      name: '姿势一',
      rig: 'rig-test',
      bones: {},
      createdAt: 1,
    },
  ],
) {
  const base = {
    id: writable ? 'idb' : 'catalog',
    listEntries: async () => entries,
    getEntry: async (id: string) => entries.find((e) => e.id === id),
    getBlobUrl: async () => '',
  }
  if (!writable) return {...base, capabilities: {writable: false}}
  return {
    ...base,
    capabilities: {writable: true},
    putEntry: async () => {},
    deleteEntry: async () => {},
    putBlob: async () => 'blob:x',
    deleteBlob: async () => {},
    getRigAliases: async () => [],
    putRigAlias: async () => {},
  } as WritableLibrarySource
}

async function renderPosePanel(writable: boolean): Promise<HTMLElement> {
  configureLibrary({sources: [makeSource(writable)]})
  const el = document.createElement('div')
  document.body.appendChild(el)
  const root = ReactDOM.createRoot(el)
  await act(async () => {
    root.render(
      React.createElement(AssetLibraryPanel, {
        kind: 'pose',
        onClose: noop,
        onApplyPose: noop,
      }),
    )
  })
  await act(async () => {}) // 冲刷库条目/别名订阅的异步 effect
  return el
}

/** 卡片上的骨架族标签:文本 = 族 id(无别名时) */
function findRigTag(el: HTMLElement): HTMLElement | undefined {
  return [...el.querySelectorAll('div')].find(
    (d) => d.textContent === 'rig-test',
  ) as HTMLElement | undefined
}

test('takeover invalidates a pending asset rename and allows a fresh rename after release', async () => {
  const entry: LibraryEntry = {
    id: 'pose-1',
    kind: 'pose',
    name: 'Original pose',
    rig: 'rig-test',
    bones: {},
    createdAt: 1,
  }
  const source = makeSource(true, [entry]) as WritableLibrarySource
  let finishLookup!: () => void
  source.getEntry = () =>
    new Promise((resolve) => {
      finishLookup = () => resolve(entry)
    })
  source.putEntry = async (updated) => {
    Object.assign(entry, updated)
  }
  configureLibrary({sources: [source]})
  const projectId = 'asset-library-takeover' as ProjectId
  const container = document.body.appendChild(document.createElement('div'))
  const root = ReactDOM.createRoot(container)
  const prompt = jest.spyOn(window, 'prompt').mockReturnValue('New name')
  try {
    await act(async () => {
      root.render(
        <AssetLibraryPanel projectId={projectId} kind="pose" onClose={noop} />,
      )
    })
    const openMenu = () =>
      container
        .querySelector('.cs-asset-card')!
        .dispatchEvent(new MouseEvent('contextmenu', {bubbles: true}))
    act(openMenu)
    act(() =>
      container.querySelector<HTMLButtonElement>('[role="menuitem"]')!.click(),
    )
    act(() => setProjectReadOnly(projectId, true))
    act(openMenu)
    expect(container.querySelector('[role="menu"]')).toBeNull()

    await act(async () => {
      setProjectReadOnly(projectId, false)
      finishLookup()
    })
    expect(entry.name).toBe('Original pose')
    expect(prompt).not.toHaveBeenCalled()
    act(openMenu)
    act(() =>
      container.querySelector<HTMLButtonElement>('[role="menuitem"]')!.click(),
    )
    await act(async () => finishLookup())
    await act(async () => finishLookup())
    expect(entry.name).toBe('New name')
  } finally {
    prompt.mockRestore()
    act(() => {
      root.unmount()
      setProjectReadOnly(projectId, false)
    })
    container.remove()
  }
})

test('纯查看器:族标签点击不弹改名 prompt(入口隐藏)', async () => {
  const promptSpy = jest.spyOn(window, 'prompt').mockReturnValue('新族名')
  try {
    const el = await renderPosePanel(false)
    const tag = findRigTag(el)
    expect(tag).toBeTruthy() // 标签本身仍在(纯展示)
    await act(async () => {
      tag!.dispatchEvent(new MouseEvent('click', {bubbles: true}))
    })
    expect(promptSpy).not.toHaveBeenCalled()
  } finally {
    promptSpy.mockRestore()
  }
})

test('可写源:族标签点击弹改名 prompt(入口仍在)', async () => {
  const promptSpy = jest.spyOn(window, 'prompt').mockReturnValue('新族名')
  try {
    const el = await renderPosePanel(true)
    const tag = findRigTag(el)
    expect(tag).toBeTruthy()
    await act(async () => {
      tag!.dispatchEvent(new MouseEvent('click', {bubbles: true}))
    })
    expect(promptSpy).toHaveBeenCalledTimes(1)
  } finally {
    promptSpy.mockRestore()
  }
})

test('模型库先展示目录，进入后只展示该目录的模型', async () => {
  const catalog = new StaticCatalogSource()
  const builtinModels = (await catalog.listEntries('model')) as ModelEntry[]
  const xBot = builtinModels.find((entry) => entry.name === 'X Bot')!
  const localModel = (id: string, name: string): ModelEntry => ({
    ...xBot,
    id,
    name,
    blobId: id,
    contentHash: id,
  })
  const legacy = [
    localModel('legacy-bot', 'X Bot (1).fbx'),
    {
      ...localModel('legacy-y-bot', 'Renamed Y Bot'),
      contentHash: '95cbcdd2192dbe68',
    },
    localModel('legacy-mixamo', 'Remy'),
    {
      ...localModel('legacy-mixamo-renamed', 'Renamed retired character'),
      contentHash: 'd5d9862207306764',
    },
    localModel('legacy-poser', 'MangaKa Posers - Poser_Male_01A_1.8m'),
    localModel('legacy-hand', 'Dummy_R_Hand_M01A_1.8m'),
  ]
  const custom = localModel('custom-model', 'Custom model.glb')
  const library = configureLibrary({
    sources: [makeSource(true, [...legacy, custom]), catalog],
  })
  const container = document.body.appendChild(document.createElement('div'))
  const root = ReactDOM.createRoot(container)
  const previousLanguage = getLanguage()
  try {
    await act(async () => {
      root.render(
        <I18nProvider>
          <AssetLibraryPanel kind="model" onClose={noop} />
        </I18nProvider>,
      )
    })
    const folders = () => [
      ...container.querySelectorAll<HTMLButtonElement>('.cs-model-folder'),
    ]
    expect(
      folders().map((folder) => folder.querySelector('strong')?.textContent),
    ).toEqual([
      'Characters',
      'Buildings',
      'Building blocks',
      'Scene blocks',
      'Furniture and props',
      'Vehicles',
      'Nature',
      'Imported models',
    ])
    const hasCard = (name: string) =>
      Boolean(container.querySelector(`[title="${name}"]`))
    const openFolder = (label: string) =>
      act(() => {
        folders()
          .find(
            (folder) => folder.querySelector('strong')?.textContent === label,
          )!
          .click()
      })
    const back = () => {
      act(() =>
        container
          .querySelector<HTMLButtonElement>('[aria-label="Back to folders"]')!
          .click(),
      )
      expect(container.querySelector('.cs-asset-card')).toBeNull()
    }
    expect(container.querySelector('.cs-asset-card')).toBeNull()
    expect(container.querySelector('[title="Import files"]')?.textContent).toBe(
      'Import files',
    )

    openFolder('Characters')
    expect(hasCard('Female')).toBe(true)
    expect(hasCard('Male')).toBe(true)
    for (const entry of legacy) {
      expect(hasCard(entry.name)).toBe(false)
      expect(await library.getEntry(entry.id)).toEqual(entry)
    }

    back()
    openFolder('Buildings')
    const cityBuilding = 'MangaKa Props - M_R_City_Building_18'
    const cityBuildingLabel = () =>
      container.querySelector(`[title="${cityBuilding}"]`)?.textContent
    expect(cityBuildingLabel()).toBe('City building 18')
    expect(hasCard('X Bot')).toBe(false)
    const search = container.querySelector<HTMLInputElement>(
      'input[type="search"]',
    )!
    const fillSearch = (value: string) =>
      act(() => {
        Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          'value',
        )!.set!.call(search, value)
        search.dispatchEvent(new Event('input', {bubbles: true}))
      })

    act(() => setWorkbenchLocale('zh-CN'))
    expect(cityBuildingLabel()).toBe('城市建筑 18')
    fillSearch('城市建筑 18')
    expect(container.querySelectorAll('.cs-model-card')).toHaveLength(1)
    expect(cityBuildingLabel()).toBe('城市建筑 18')
    fillSearch('M_R_City_Building_18')
    expect(container.querySelectorAll('.cs-model-card')).toHaveLength(1)
    expect(cityBuildingLabel()).toBe('城市建筑 18')
    act(() => setWorkbenchLocale('ja'))
    expect(cityBuildingLabel()).toBe('City building 18')
    act(() => setWorkbenchLocale('en'))

    back()
    openFolder('Scene blocks')
    expect(container.querySelectorAll('.cs-asset-card')).toHaveLength(126)
    expect(hasCard('LowPoly Modular - Wall_200')).toBe(true)
    expect(
      container.querySelector(
        '[title="LowPoly Modular - Wall_200_Block_Bevel_Empty"]',
      )?.textContent,
    ).toBe('Hollow beveled wall 200')
    back()
    openFolder('Imported models')
    expect(hasCard('Custom model')).toBe(true)
    expect(container.textContent).not.toMatch(/glb/i)
  } finally {
    await act(async () => {
      root.unmount()
      setWorkbenchLocale(previousLanguage)
    })
    container.remove()
  }
})

test('动作库按包筛选共享动作，并支持动作名搜索', async () => {
  const scrollIntoView = HTMLElement.prototype.scrollIntoView
  HTMLElement.prototype.scrollIntoView = () => {}
  const animate = (
    id: string,
    name: string,
    packs: string[],
  ): AnimationEntry => ({
    id,
    name,
    packs,
    kind: 'animation',
    rig: 'rig-test',
    blobId: id,
    contentHash: id,
    duration: 1,
    createdAt: 0,
  })
  const walk = animate('walk', 'Mixamo Locomotion - Walking', [
    'Locomotion',
    'Basic Locomotion',
  ])
  const idle = animate('idle', 'Mixamo Locomotion - Idle', [
    'Locomotion',
    'Basic Locomotion',
  ])
  const wave = animate('wave', 'Mixamo Gestures Basic - Wave', [
    'Gestures Basic',
  ])
  configureLibrary({sources: [makeSource(false, [walk, idle, wave])]})
  const host = document.body.appendChild(document.createElement('div'))
  const shadow = host.attachShadow({mode: 'open'})
  const container = shadow.appendChild(document.createElement('div'))
  const root = ReactDOM.createRoot(container)
  try {
    await act(async () => {
      root.render(<AssetLibraryPanel kind="animation" onClose={noop} />)
    })
    expect(
      Array.from(
        container.querySelectorAll('h3'),
        (heading) => heading.textContent,
      ),
    ).toEqual(expect.arrayContaining(['Locomotion', 'Gestures Basic']))

    const pack = container.querySelector<HTMLButtonElement>(
      'button[role="combobox"][aria-label="Animation pack"]',
    )!
    const search = container.querySelector<HTMLInputElement>(
      'input[type="search"]',
    )!
    const cards = () =>
      [walk, idle, wave].filter((entry) =>
        container.querySelector(`[aria-label="${entry.name}"]`),
      )
    expect(cards()).toEqual([walk, idle, wave])
    const locomotionHeading = [...container.querySelectorAll('h3')].find(
      (heading) => heading.textContent?.includes('Locomotion'),
    )
    const togglePack = locomotionHeading!.querySelector('button')!
    await act(async () => togglePack.click())
    expect(togglePack.getAttribute('aria-expanded')).toBe('false')
    expect(cards()).toEqual([wave])

    await act(async () => {
      pack.focus()
      pack.dispatchEvent(
        new KeyboardEvent('keydown', {key: 'Enter', bubbles: true}),
      )
    })
    // Base UI may mount the portal on the frame after keyboard activation.
    const packOption = () =>
      [...shadow.querySelectorAll<HTMLElement>('[role="option"]')].find(
        (candidate) => candidate.textContent === 'Basic Locomotion',
      )
    if (!packOption()) {
      await act(async () => {
        await new Promise<void>((resolve) =>
          requestAnimationFrame(() => resolve()),
        )
      })
    }
    const option = packOption()
    expect(option).toBeDefined()
    await act(async () => {
      option!.dispatchEvent(new MouseEvent('pointerdown', {bubbles: true}))
      option!.click()
    })
    expect(cards()).toEqual([walk, idle])
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      )!.set!.call(search, '  WALK  ')
      search.dispatchEvent(new Event('input', {bubbles: true}))
    })
    expect(cards()).toEqual([walk])
  } finally {
    HTMLElement.prototype.scrollIntoView = scrollIntoView
    await act(async () => root.unmount())
    host.remove()
  }
})

test('资产库姿势名称跟随语言切换，并支持译名和原文搜索', async () => {
  const entry: LibraryEntry = {
    id: 'seed-pose-stand-relaxed',
    kind: 'pose',
    name: 'Stand Relaxed',
    rig: 'rig-test',
    bones: {},
    createdAt: 1,
  }
  const custom = {...entry, id: 'user-pose', name: '我的姿势'}
  configureLibrary({sources: [makeSource(false, [entry, custom])]})
  const container = document.body.appendChild(document.createElement('div'))
  const root = ReactDOM.createRoot(container)
  const previousLanguage = getLanguage()
  try {
    act(() => setWorkbenchLocale('en'))
    await act(async () => {
      root.render(
        <I18nProvider>
          <AssetLibraryPanel kind="pose" onClose={noop} onApplyPose={noop} />
        </I18nProvider>,
      )
    })
    const labels = () =>
      Array.from(
        container.querySelectorAll('.cs-asset-card .cs-asset-label'),
      ).map((label) => label.textContent)
    expect(labels()).toEqual(['Stand Relaxed', '我的姿势'])
    act(() => setWorkbenchLocale('zh-CN'))
    expect(labels()).toEqual(['站立放松', '我的姿势'])
    const search = container.querySelector<HTMLInputElement>(
      'input[type="search"]',
    )!
    for (const query of ['站立放松', 'stand relaxed']) {
      act(() => {
        Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          'value',
        )!.set!.call(search, query)
        search.dispatchEvent(new Event('input', {bubbles: true}))
      })
      expect(labels()).toEqual(['站立放松'])
    }
    act(() => setWorkbenchLocale('ja'))
    expect(labels()).toEqual(['リラックスして立つ'])
  } finally {
    await act(async () => {
      root.unmount()
      setWorkbenchLocale(previousLanguage)
    })
    container.remove()
  }
})

test('a delegated pose card can apply without enabling local library writes', async () => {
  const projectId = 'shared-pose-card' as ProjectId
  const onApplyPose = jest.fn()
  configureLibrary({sources: [makeSource(true)]})
  const el = document.createElement('div')
  document.body.appendChild(el)
  const root = ReactDOM.createRoot(el)
  const render = async (sharedPose: boolean) => {
    await act(async () => {
      root.render(
        <AssetLibraryPanel
          kind="pose"
          projectId={projectId}
          sharedPose={sharedPose}
          onApplyPose={onApplyPose}
          onClose={noop}
        />,
      )
    })
    await act(async () => {})
  }
  try {
    act(() => setProjectReadOnly(projectId, true))
    await render(false)
    const click = () =>
      act(() => el.querySelector<HTMLElement>('.cs-asset-card')!.click())
    click()
    expect(onApplyPose).not.toHaveBeenCalled()
    await render(true)
    click()
    expect(onApplyPose).toHaveBeenCalledWith(
      expect.objectContaining({id: 'pose-1'}),
      false,
    )
    expect(findRigTag(el)?.style.cursor).not.toBe('pointer')
  } finally {
    act(() => {
      root.unmount()
      setProjectReadOnly(projectId, false)
    })
    el.remove()
  }
})
