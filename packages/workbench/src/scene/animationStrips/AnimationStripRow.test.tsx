/*
 * @jest-environment jsdom
 * @jest-environment-options {"customExportConditions":["node","node-addons"]}
 */
import {togglePropertyKeyframe} from '../../runtime'
import {samplePropertyStrips} from './actionSampling'
import {unpackTransform, packTransform} from './transformConversion'
import {samplePlacementAt} from '../rootMotion/placementSample'
import theatre, {
  getProject,
  getWorkbenchSync,
  onChange,
  types as t,
  val,
} from '@dreamerbird/core'
import {getCoreTicker} from '@dreamerbird/core'
import {globals} from '@dreamerbird/workbench/integration-tests/sceneCoreFixtures'
import {privateAPI} from '@dreamerbird/core'
import {Atom, prism} from '@dreamerbird/dataverse'
import type {Pointer} from '@dreamerbird/dataverse'
import {usePrism} from '@dreamerbird/react'
import getWorkbench from '@dreamerbird/workbench/getWorkbench'
import {I18nProvider, setLanguage, translate} from '@dreamerbird/workbench/i18n'
import {setProjectReadOnly} from '@dreamerbird/workbench/projectUserEditing'
import type {SequenceEditorPanelLayout} from '@dreamerbird/workbench/panels/SequenceEditorPanel/layout/layout'
import {calculateSequenceEditorTree} from '@dreamerbird/workbench/panels/SequenceEditorPanel/layout/tree'
import {
  getAdditionalSequenceRows,
  registerAdditionalSequenceRow,
  registerAdditionalSequenceRows,
  registerSequenceEditorView,
} from '@dreamerbird/workbench/panels/SequenceEditorPanel/additionalRows'
import type {AdditionalSequenceRow} from '@dreamerbird/workbench/panels/SequenceEditorPanel/additionalRows'
import PointerEventsHandler from '@dreamerbird/workbench/uiComponents/PointerEventsHandler'
import {ProvideLogger} from '@dreamerbird/workbench/uiComponents/useLogger'
import {createTheatreInternalLogger} from '@dreamerbird/utils/logger'
import {IDBFactory} from 'fake-indexeddb'
import React, {act} from 'react'
import {createRoot} from 'react-dom/client'
import {PortalContext} from 'reakit'
import {AnimationClip, Bone, Group, VectorKeyframeTrack} from 'three'
import {GLTFLoader, type GLTF} from 'three-stdlib'
import {rigIdOf} from '../assetLibrary/rig'
import {TextDecoder, TextEncoder} from 'util'
import '../i18n'
import {configureLibrary, getLibrary} from '../assetLibrary/library'
import {StaticCatalogSource} from '../assetLibrary/staticCatalogSource'
import {characterPathPropConfig} from '../characterPaths'
import {CharacterPathClipDialog} from '../characterPaths/CharacterPathTrackRow'
import {
  AnimationStripHeader,
  AddAnimationTrackControl,
  AnimationStripTrack,
  AnimationStripToolbar,
} from './AnimationStripRow'
import {renderAnimationStripSidebar} from './AnimationStripSidebar'
import {
  prepareAnimationStripExport,
  registerAnimationStripExport,
} from './exportSession'
import {inlineObjectActionId, parseAnimationTracks} from './model'
import type {AnimationTracks} from './model'
import {
  addAnimationTrack,
  animationTracksProp,
  appendAnimationStrip,
  insertAnimationStrip,
  insertObjectAnimationStrip,
} from './storage'
import type {AnimationTracksObject} from './storage'
import {
  animationObjectAddressKey,
  clearAnimationStripSelection,
  registerAnimationStripActionOpener,
  openAnimationStripAction,
  selectAnimationStrip,
  animationStripSelectionB,
} from './stripSelection'
import {
  prepareActionSession,
  readActionStrip,
  ActionSessionConflictError,
} from './actionSession'
import {useAnimationStrips} from './useAnimationStrips'

Object.assign(globalThis, {
  IS_REACT_ACT_ENVIRONMENT: true,
  indexedDB: new IDBFactory(),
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
  TextDecoder,
  TextEncoder,
})

test('lays out ordered management and track rows reactively and cleans up the current registration only', async () => {
  const project = getProject('animation-strip-row-layout')
  await project.ready
  const sheet = project.sheet('Scene')
  const object = sheet.object('Actor', {animationTracks: animationTracksProp})
  const row = (id: string): AdditionalSequenceRow => ({
    id,
    renderHeader: () => null,
    renderTrack: () => null,
  })
  const toolbar = {...row('toolbar'), countsAsTrack: false}
  const rows = new Atom<readonly AdditionalSequenceRow[]>([
    toolbar,
    row('first'),
  ])
  const unregisterLegacy = registerAdditionalSequenceRow(object, () =>
    row('legacy'),
  )
  const resolved = prism(() => getAdditionalSequenceRows(object))
  const tree = prism(() =>
    calculateSequenceEditorTree(privateAPI(sheet), getWorkbench()),
  )
  expect(resolved.getValue().map(({id}) => id)).toEqual(['legacy'])
  const unregister = registerAdditionalSequenceRows(object, () =>
    val(rows.pointer),
  )
  try {
    unregisterLegacy()
    expect(resolved.getValue()).toEqual([
      toolbar,
      expect.objectContaining({id: 'first'}),
    ])
    rows.set([toolbar, row('second'), row('first')])
    expect(resolved.getValue().map(({id}) => id)).toEqual([
      'toolbar',
      'second',
      'first',
    ])
    const [objectRow] = tree.getValue().children
    const firstRowTop = objectRow.top + objectRow.nodeHeight
    expect(
      objectRow.additionalRows.map(({content, top, n}) => [content.id, top, n]),
    ).toEqual([
      ['toolbar', firstRowTop, objectRow.n + 1],
      ['second', firstRowTop + objectRow.nodeHeight, objectRow.n + 2],
      ['first', firstRowTop + 2 * objectRow.nodeHeight, objectRow.n + 3],
    ])
    expect(objectRow.heightIncludingChildren).toBe(4 * objectRow.nodeHeight)
  } finally {
    unregister()
  }
  expect(resolved.getValue()).toEqual([])
  expect(tree.getValue().children).toEqual([])
})

test('hides an empty object until it is selected, then exposes its row actions', async () => {
  const project = getProject('object-row-action')
  await project.ready
  const sheet = project.sheet('Scene')
  const object = sheet.object('Actor', {animationTracks: animationTracksProp})
  const unregister = registerAdditionalSequenceRows(object, () => [
    {
      id: 'object-actions',
      isHeaderVisible: () => false,
      renderObjectHeader: (header) => header,
      renderHeader: () => null,
      renderTrack: () => null,
    },
  ])
  try {
    const readTree = () =>
      prism(() =>
        calculateSequenceEditorTree(privateAPI(sheet), getWorkbench()),
      ).getValue()

    expect(readTree().children).toEqual([])

    getWorkbench().transaction(({stateEditors}) => {
      stateEditors.studio.historic.panels.outline.selection.set([
        {...object.address, type: 'SheetObject'},
      ])
    })

    const [objectRow] = readTree().children
    expect(objectRow.additionalRows).toEqual([
      expect.objectContaining({
        shouldRender: false,
        nodeHeight: 0,
      }),
    ])
    expect(objectRow.heightIncludingChildren).toBe(objectRow.nodeHeight)
  } finally {
    unregister()
  }
})

test('shows objects with a property track and hides them when the track is removed', async () => {
  const project = getProject('object-row-property-track')
  await project.ready
  const sheet = project.sheet('Scene')
  const object = sheet.object('Actor', {value: t.number(0)})
  const stop = onChange(object.props.value, () => {})
  const readTree = () =>
    prism(() =>
      calculateSequenceEditorTree(privateAPI(sheet), getWorkbench()),
    ).getValue()
  try {
    expect(readTree().children).toEqual([])

    getWorkbenchSync()!.transaction(({sequenceProp}) =>
      sequenceProp(object.props.value),
    )
    const rows = readTree().children
    expect(rows).toHaveLength(1)
    expect(rows[0].sheetObject.address.objectKey).toBe('Actor')

    getWorkbenchSync()!.transaction(({unsequenceProp}) =>
      unsequenceProp(object.props.value),
    )
    expect(readTree().children).toEqual([])
  } finally {
    stop()
  }
})

test('keeps a selected object hidden when it has neither tracks nor row actions', async () => {
  const project = getProject('object-row-selected-empty')
  await project.ready
  const sheet = project.sheet('Scene')
  const object = sheet.object('Camera', {value: t.number(0)})
  getWorkbench().transaction(({stateEditors}) => {
    stateEditors.studio.historic.panels.outline.selection.set([
      {...object.address, type: 'SheetObject'},
    ])
  })
  const tree = prism(() =>
    calculateSequenceEditorTree(privateAPI(sheet), getWorkbench()),
  ).getValue()
  expect(tree.children).toEqual([])
})

test('does not leak selection across projects with the same sheet and object names', async () => {
  const first = getProject('object-row-selection-source')
  const second = getProject('object-row-selection-target')
  await Promise.all([first.ready, second.ready])
  const source = first.sheet('Scene').object('Actor', {
    animationTracks: animationTracksProp,
  })
  const target = second.sheet('Scene').object('Actor', {
    animationTracks: animationTracksProp,
  })
  const register = (object: typeof source) =>
    registerAdditionalSequenceRows(object, () => [
      {
        id: 'object-actions',
        isHeaderVisible: () => false,
        renderObjectHeader: (header) => header,
        renderHeader: () => null,
        renderTrack: () => null,
      },
    ])
  const unregisterSource = register(source)
  const unregisterTarget = register(target)
  try {
    getWorkbench().transaction(({stateEditors}) => {
      stateEditors.studio.historic.panels.outline.selection.set([
        {...source.address, type: 'SheetObject'},
      ])
    })
    const targetTree = prism(() =>
      calculateSequenceEditorTree(
        privateAPI(second.sheet('Scene')),
        getWorkbench(),
      ),
    ).getValue()
    expect(targetTree.children).toEqual([])
  } finally {
    unregisterSource()
    unregisterTarget()
  }
})

test('shows an object when a registered additional row has timeline content', async () => {
  const project = getProject('object-row-additional-track')
  await project.ready
  const sheet = project.sheet('Scene')
  const object = sheet.object('Actor', {animationTracks: animationTracksProp})
  const row = (id: string): AdditionalSequenceRow => ({
    id,
    renderHeader: () => null,
    renderTrack: () => null,
  })
  const unregister = registerAdditionalSequenceRows(object, () => [
    {...row('toolbar'), countsAsTrack: false, isHeaderVisible: () => false},
    row('track'),
  ])
  try {
    const tree = prism(() =>
      calculateSequenceEditorTree(privateAPI(sheet), getWorkbench()),
    ).getValue()
    expect(tree.children).toHaveLength(1)
    expect(tree.children[0].sheetObject.address.objectKey).toBe('Actor')
  } finally {
    unregister()
  }
})

test('keeps saved legacy animation without showing a timeline picker row', async () => {
  const project = getProject('animation-strip-legacy-timeline')
  await project.ready
  const actor = project.sheet('Scene').object('Actor', {
    animation: t.string('saved-action'),
    animationTracks: animationTracksProp,
    ...characterPathPropConfig,
  })
  const instance = new Group()
  const invalidate = () => {}
  function RegisterRows() {
    useAnimationStrips(actor, instance, undefined, invalidate, 'Actor', false)
    return null
  }

  const container = document.body.appendChild(document.createElement('div'))
  const root = createRoot(container)
  try {
    await act(async () => root.render(<RegisterRows />))
    const toolbar = getAdditionalSequenceRows(actor).find(
      ({id}) => id === 'animation-track-tools',
    )
    expect(toolbar?.isHeaderVisible?.()).toBe(false)
    expect(toolbar?.countsAsTrack).toBe(false)
    expect(val(actor.props.animation)).toBe('saved-action')
  } finally {
    await act(async () => root.unmount())
    container.remove()
  }
})

test('shows path travel warnings beside only the affected track names without adding a row', async () => {
  const project = getProject('animation-strip-path-warnings')
  await project.ready
  const sheet = project.sheet('Scene')
  const actor = sheet.object('Actor', {
    animationTracks: animationTracksProp,
    ...characterPathPropConfig,
  })
  const hip = new Bone()
  hip.name = 'Hip'
  const instance = new Group().add(hip)
  const library = getLibrary()
  const entry = jest
    .spyOn(library, 'getEntry')
    .mockImplementation(async (id) => ({
      id,
      kind: 'animation' as const,
      name: id,
      rig: rigIdOf(instance),
      blobId: id,
      contentHash: id,
      duration: 2,
      createdAt: 0,
    }))
  const blob = jest
    .spyOn(library, 'getBlobUrl')
    .mockImplementation(async (id) => id)
  const load = jest.spyOn(GLTFLoader.prototype, 'loadAsync').mockImplementation(
    async (name) =>
      ({
        scene: new Group(),
        animations: [
          new AnimationClip(name, 2, [
            new VectorKeyframeTrack(
              'Hip.position',
              [0, 1, 2],
              [0, 0, 0, 0, 0, 0, 1, 0, 0],
            ),
          ]),
        ],
      }) as GLTF,
  )
  const walk = {
    assetId: 'Walk',
    startMs: 0,
    sourceInMs: 1000,
    sourceOutMs: 2000,
  }
  const tracks: AnimationTracks = {
    version: 2,
    tracks: [
      {
        id: 'still',
        strips: [
          {...walk, id: 'a', startMs: 3000, sourceInMs: 0, sourceOutMs: 1000},
        ],
      },
      {
        id: 'move',
        strips: [
          {...walk, id: 'b'},
          {...walk, id: 'c', assetId: 'Run', startMs: 1000},
          {...walk, id: 'd', startMs: 2000},
        ],
      },
      {id: 'other', strips: [{...walk, id: 'e', startMs: 4000}]},
    ],
  }
  const invalidate = () => {}
  function RegisterRows() {
    useAnimationStrips(actor, instance, undefined, invalidate, 'Actor', false)
    return null
  }
  const container = document.body.appendChild(document.createElement('div'))
  const root = createRoot(container)
  const renderHeaders = async () => {
    const rows = getAdditionalSequenceRows(actor)
    await act(async () =>
      root.render(
        <I18nProvider>
          <RegisterRows />
          {tracks.tracks.map((track) => (
            <div key={track.id}>
              {rows.find((row) => row.id === track.id)?.renderHeader()}
            </div>
          ))}
        </I18nProvider>,
      ),
    )
    return Array.from(
      container.querySelectorAll('.cs-strip-row-track-name'),
      (name) => name.nextElementSibling,
    )
  }
  try {
    getWorkbenchSync(true)!.transaction(({set}) => {
      set(actor.props.animationTracks, JSON.stringify(tracks))
      set(
        actor.props.characterPathClips,
        JSON.stringify({
          version: 1,
          clips: [
            {
              id: 'clip',
              pathId: 'Path',
              pathKey: 'Path',
              startMs: 0,
              endMs: 1000,
              startProgress: 0,
              endProgress: 100,
              orient: true,
            },
          ],
        }),
      )
    })
    await act(async () =>
      root.render(
        <I18nProvider>
          <RegisterRows />
        </I18nProvider>,
      ),
    )
    const [still, move, other] = await renderHeaders()
    const message = (name: string) =>
      translate('pg.strips.pathRootConflict', {name})
    expect(still).toBeNull()
    expect(move?.getAttribute('aria-label')).toBe(
      [message('Walk'), message('Run')].join('\n'),
    )
    expect(move?.tagName).toBe('BUTTON')
    for (const stripId of ['b', 'c', 'd', 'b']) {
      await act(async () => {
        ;(move as HTMLButtonElement).click()
      })
      expect(animationStripSelectionB.prism.getValue()).toMatchObject({stripId})
    }
    expect(move?.querySelector('svg')).toBeTruthy()
    expect(other?.getAttribute('aria-label')).toBe(message('Walk'))
    expect(container.textContent).not.toContain(message('Walk'))
    const [actorRow] = prism(() =>
      calculateSequenceEditorTree(privateAPI(sheet), getWorkbench()),
    ).getValue().children
    expect(
      actorRow.additionalRows.find(
        (row) => row.content.id === 'animation-track-tools',
      ),
    ).toMatchObject({
      shouldRender: false,
      nodeHeight: 0,
    })
    await act(async () => {
      getWorkbenchSync(true)!.transaction(({set}) =>
        set(actor.props.characterPathClips, ''),
      )
      getCoreTicker().tick()
    })
    expect(await renderHeaders()).toEqual([null, null, null])
  } finally {
    await act(async () => root.unmount())
    container.remove()
    load.mockRestore()
    blob.mockRestore()
    entry.mockRestore()
  }
})

test('uses current configuration and action preview live, and samples both layers from one export snapshot', async () => {
  const project = getProject('animation-strip-frame-snapshot')
  await project.ready
  const sheet = project.sheet('Scene')
  const actor = sheet.object('Actor', {
    animationTracks: animationTracksProp,
    ...characterPathPropConfig,
  })
  const timing = {startMs: 0, sourceInMs: 0, sourceOutMs: 1000, repeat: 2}
  const documentState: AnimationTracks = {
    version: 2,
    tracks: [
      {
        id: 'object-track',
        kind: 'object',
        strips: [
          {
            ...timing,
            id: 'object-strip',
            assetId: inlineObjectActionId,
            objectChannels: ['position'],
            actionId: 'move',
          },
        ],
      },
    ],
    actions: [
      {
        id: 'move',
        channels: [
          {
            kind: 'position',
            keys: [
              {id: 'start', timeMs: 0, value: {x: 0, y: 0, z: 0}},
              {id: 'end', timeMs: 1000, value: {x: 8, y: 0, z: 0}},
            ],
          },
        ],
      },
    ],
  }
  const liveConfig = JSON.stringify(documentState)
  const setConfig = (config: string) =>
    getWorkbenchSync()!.transaction(({set}) =>
      set(actor.props.animationTracks, config),
    )
  const bone = new Bone()
  bone.name = 'Hip'
  bone.position.x = 7
  const instance = new Group().add(bone)
  const clip = new AnimationClip('Walk', 2, [
    new VectorKeyframeTrack('Hip.position', [0, 2], [0, 0, 0, 2, 0, 0]),
  ])
  const snapshotState = parseAnimationTracks(
    JSON.stringify({
      ...documentState,
      tracks: [
        ...documentState.tracks,
        {
          id: 'bone-track',
          strips: [
            {
              ...timing,
              id: 'walk',
              assetId: 'walk-asset',
              sourceInMs: 500,
              sourceOutMs: 1500,
            },
          ],
        },
      ],
    }),
  )
  expect(snapshotState.kind).toBe('tracks')
  const invalidate = () => {}
  let strips!: ReturnType<typeof useAnimationStrips>
  function RegisterRows() {
    strips = useAnimationStrips(
      actor,
      instance,
      undefined,
      invalidate,
      'Actor',
      false,
    )
    return null
  }
  const container = document.body.appendChild(document.createElement('div'))
  const root = createRoot(container)
  try {
    await act(async () => root.render(<RegisterRows />))
    await act(async () => {
      const empty = strips.frameAt(250, false, actor.value.animationTracks)
      expect(empty.hasLayer).toBe(false)
      expect(empty).toBe(
        strips.frameAt(500, false, actor.value.animationTracks),
      )
      setConfig(liveConfig)
      const current = strips.frameAt(250, false, actor.value.animationTracks)
      expect(current.sampleObject()?.position?.x).toBe(2)
      expect(current.apply(() => bone.position.setScalar(9))).toBe(false)
      expect(bone.position.toArray()).toEqual([7, 0, 0])
    })
    const {strip} = readActionStrip(actor, 'object-strip')!
    await act(async () =>
      openAnimationStripAction(animationObjectAddressKey(actor.address), strip),
    )
    expect(strips.hasBones).toBe(true)
    expect(
      strips.frameAt(250, false, liveConfig).sampleObject()?.position?.x,
    ).toBe(0)

    const unregister = registerAnimationStripExport(actor, async () => ({
      state: snapshotState,
      clips: new Map([['walk-asset', clip]]),
    }))
    try {
      const begin = await prepareAnimationStripExport(
        sheet.sequence,
        750,
        2500,
        new AbortController().signal,
      )
      const end = begin()
      try {
        await act(async () => setConfig(''))
        for (const [timeMs, boneX, objectX] of [
          [1250, 0.75, 2],
          [2500, 7, undefined],
          [750, 1.25, 6],
          [1000, 0.5, 0],
          [250, 0.75, 2],
        ] as const) {
          const frame = strips.frameAt(
            timeMs,
            true,
            actor.value.animationTracks,
          )
          expect(frame.hasLayer).toBe(true)
          expect(frame.sampleObject()?.position?.x).toBe(objectX)
          // A support sampled before the exported range must still come
          // from the frozen strip, even after clearing the live tracks.
          const past = samplePlacementAt(
            frame.placement!,
            instance,
            undefined,
            250,
          )
          expect(past.transform.elements[12]).toBeCloseTo(2)

          expect(
            frame.apply(
              () => bone.scale.setScalar(2),
              () => {
                bone.position.y = 9
              },
            ),
          ).toBe(true)
          expect(bone.position.toArray()).toEqual([boneX, 9, 0])
          expect(bone.scale.toArray()).toEqual([2, 2, 2])
        }
      } finally {
        end()
      }
    } finally {
      unregister()
    }
    expect(
      strips.frameAt(250, true, actor.value.animationTracks).sampleObject(),
    ).toBeUndefined()
    const invalid = strips.frameAt(250, false, 'malformed')
    expect(invalid.hasLayer).toBe(true)
    expect(invalid.apply(() => bone.position.setScalar(3))).toBe(true)
    expect(bone.position.toArray()).toEqual([3, 3, 3])
  } finally {
    await act(async () => root.unmount())
    container.remove()
  }
})

test('protects an open action editor from Agent edits before the first local change', async () => {
  const project = getProject('animation-strip-action-conflict')
  await project.ready
  const actor = project.sheet('Scene').object('Actor', {
    animationTracks: animationTracksProp,
    ...characterPathPropConfig,
  })
  const stripId = insertObjectAnimationStrip(
    actor,
    undefined,
    {startMs: 0, sourceInMs: 0, sourceOutMs: 500},
    ['scale'],
  )
  const {strip} = readActionStrip(actor, stripId)!
  const instance = new Group()
  const invalidate = () => {}
  function RegisterRows() {
    useAnimationStrips(actor, instance, undefined, invalidate, 'Actor', false)
    return null
  }
  const container = document.body.appendChild(document.createElement('div'))
  const root = createRoot(container)
  try {
    await act(async () => root.render(<RegisterRows />))
    await act(async () =>
      openAnimationStripAction(animationObjectAddressKey(actor.address), strip),
    )
    const create = await prepareActionSession(actor, stripId)
    const session = create()
    expect(session.setObjectPreview('scale', {x: 2, y: 2, z: 2})).toBe(true)
    expect(session.recordKey({kind: 'scale'})).toBe(true)
    expect(() => session.apply('strip')).toThrow(ActionSessionConflictError)
    expect(readActionStrip(actor, stripId)!.strip.actionId).toBeUndefined()
  } finally {
    await act(async () => root.unmount())
    container.remove()
  }
})

async function openTrackMenu(container: HTMLElement) {
  const name = container.querySelector<HTMLElement>('[data-track-menu]')!
  expect(name).toBeTruthy()
  await act(async () => {
    name.dispatchEvent(
      new MouseEvent('contextmenu', {
        button: 2,
        clientX: 16,
        clientY: 16,
        bubbles: true,
        cancelable: true,
      }),
    )
  })
  const menu = document.querySelector<HTMLElement>('[role="menu"]')!
  expect(menu).toBeTruthy()
  return menu
}

async function chooseTrackAction(menu: HTMLElement, label: string) {
  const item = Array.from(
    menu.querySelectorAll<HTMLElement>('[role="menuitem"]'),
  ).find((item) => item.textContent === label)
  expect(item).toBeDefined()
  await act(async () => {
    item!.click()
    getCoreTicker().tick()
  })
}

test('filters action cards before setting the timing of a new bone clip', async () => {
  const scrollIntoView = HTMLElement.prototype.scrollIntoView
  HTMLElement.prototype.scrollIntoView = () => {}
  const project = getProject('animation-strip-bind-asset')
  await project.ready
  const actor = project.sheet('Scene').object('Actor', {
    animation: t.string('saved-action'),
    animationTracks: animationTracksProp,
  })
  const trackId = addAnimationTrack(actor, 'bone')!
  const catalog = new StaticCatalogSource({baseUrl: 'https://example.test/'})
  const assetId = 'seed-animation-596a643bff763552'
  const entry = await catalog.getEntry(assetId)
  const actionPack = entry?.kind === 'animation' ? entry.packs?.[0] : undefined
  if (entry?.kind !== 'animation' || !actionPack)
    throw new Error('Missing test animation pack')
  const previousLibrary = getLibrary()
  configureLibrary({sources: [catalog]})
  const container = document.body.appendChild(document.createElement('div'))
  const root = createRoot(container)
  try {
    await act(async () =>
      root.render(
        <I18nProvider>
          <AnimationStripHeader
            object={actor}
            trackId={trackId}
            rig={entry.rig}
          />
        </I18nProvider>,
      ),
    )
    expect(container.querySelector('button')).toBeNull()
    await chooseTrackAction(
      await openTrackMenu(container),
      translate('pg.strips.addClip'),
    )
    const dialog = container.querySelector('dialog')!
    expect(dialog.querySelector('[name="start"]')).toBeNull()
    const pack = dialog.querySelector<HTMLButtonElement>(
      `button[role="combobox"][aria-label="${translate(
        'pg.lib.animationPack',
      )}"]`,
    )!
    const search = dialog.querySelector<HTMLInputElement>('input[type=search]')!
    const assetCard = () =>
      [...dialog.querySelectorAll('button')].find(
        (button) => button.getAttribute('aria-label') === entry.name,
      )
    const setInput = (input: HTMLInputElement, value: string) => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      )!.set!.call(input, value)
      input.dispatchEvent(new Event('input', {bubbles: true}))
    }
    const openPack = async () => {
      await act(async () => {
        pack.focus()
        pack.dispatchEvent(
          new KeyboardEvent('keydown', {key: 'Enter', bubbles: true}),
        )
      })
      // Base UI can defer mounting the portal after a keyboard event.
      if (!dialog.querySelector('[role="option"]')) {
        await act(async () => {
          await new Promise<void>((resolve) =>
            requestAnimationFrame(() => resolve()),
          )
        })
      }
    }
    await openPack()
    const otherPack = [
      ...dialog.querySelectorAll<HTMLElement>('[role="option"]'),
    ].find((option) => {
      const text = option.textContent
      return (
        text &&
        text !== translate('pg.lib.animationAllPacks') &&
        !entry.packs?.includes(text)
      )
    })
    expect(otherPack).toBeDefined()
    // Base UI only accepts a pointer click that started on this item.
    const choosePack = (item: HTMLElement) => {
      item.dispatchEvent(new MouseEvent('pointerdown', {bubbles: true}))
      item.click()
    }
    await act(async () => choosePack(otherPack!))
    expect(assetCard()).toBeUndefined()
    await openPack()
    await act(async () => {
      const option = [
        ...dialog.querySelectorAll<HTMLElement>('[role="option"]'),
      ].find((candidate) => candidate.textContent === actionPack)
      choosePack(option!)
      setInput(search, 'no such animation')
    })
    expect(assetCard()).toBeUndefined()
    await act(async () => setInput(search, entry.name))
    await act(async () => assetCard()!.click())
    expect(
      parseAnimationTracks(val(actor.props.animationTracks)),
    ).toMatchObject({
      document: {tracks: [{strips: []}]},
    })
    const selectedName = dialog.querySelector(
      '.cs-strip-selected-asset > span',
    )!
    const shortName = entry.name.startsWith(`Mixamo ${actionPack} - `)
      ? entry.name.slice(`Mixamo ${actionPack} - `.length)
      : entry.name
    expect(selectedName.textContent).toBe(shortName)
    expect(selectedName.getAttribute('title')).toBe(entry.name)
    const start = dialog.querySelector<HTMLInputElement>('[name="start"]')!
    const duration =
      dialog.querySelector<HTMLInputElement>('[name="duration"]')!
    const repeat = dialog.querySelector<HTMLInputElement>('[name="repeat"]')!
    expect(start.type).toBe('text')
    expect(Number(duration.value)).toBe(Number(entry.duration.toFixed(3)))
    const editNumber = (
      input: HTMLInputElement,
      value: string,
      key: string,
    ) => {
      input.focus()
      setInput(input, value)
      input.dispatchEvent(
        new KeyboardEvent('keydown', {key, bubbles: true, cancelable: true}),
      )
    }
    const clipLength = Math.min(0.25, entry.duration)
    await act(async () => editNumber(start, '1.5', 'Enter'))
    await act(async () => editNumber(start, '4', 'Escape'))
    await act(async () => editNumber(duration, String(clipLength), 'Tab'))
    await act(async () => editNumber(repeat, '1.5', 'Enter'))
    expect(start.value).toBe('1.5')
    expect(Number(repeat.value)).toBe(1)
    expect(dialog.isConnected).toBe(true)
    await act(async () =>
      dialog.querySelector<HTMLButtonElement>('[type="submit"]')!.click(),
    )
    expect(
      parseAnimationTracks(val(actor.props.animationTracks)),
    ).toMatchObject({
      kind: 'tracks',
      document: {
        tracks: [
          {
            id: trackId,
            kind: 'bone',
            strips: [{assetId, startMs: 1500, sourceOutMs: clipLength * 1000}],
          },
        ],
      },
    })
    expect(val(actor.props.animation)).toBe('saved-action')
  } finally {
    HTMLElement.prototype.scrollIntoView = scrollIntoView
    await act(async () => root.unmount())
    container.remove()
    configureLibrary({
      sources: previousLibrary.sources,
      writable: previousLibrary.writable,
    })
  }
})

test('converts property keys into an object strip and restores the original curve without overwriting keys', async () => {
  setLanguage('en')
  const project = getProject('animation-strip-object-editor')
  await project.ready
  const actor = project.sheet('Scene').object('Actor', {
    position: {x: t.number(0), y: t.number(0), z: t.number(0)},
    animationTracks: animationTracksProp,
    ...characterPathPropConfig,
  })
  const sequence = actor.sheet.sequence
  const x = actor.props.position.x
  const getKeys = () => sequence.getKeyframes(x)
  togglePropertyKeyframe(privateAPI(actor), x)
  sequence.position = 1
  getWorkbenchSync()!.transaction(({set}) => set(x, 10))
  const original = getKeys()
  expect(original).toHaveLength(2)
  const stop = onChange(actor.props.animationTracks, () => {})
  const container = document.body.appendChild(document.createElement('div'))
  const root = createRoot(container)
  const read = () => {
    const state = parseAnimationTracks(val(actor.props.animationTracks))
    if (state.kind !== 'tracks') throw new Error('Expected saved tracks')
    return state.document.tracks
  }
  try {
    await act(async () =>
      root.render(
        <I18nProvider>
          <AddAnimationTrackControl
            header={<div>Actor</div>}
            rig={null}
            supportsOrientation={false}
            object={actor}
            canAddBone={false}
            canAddPath
          />
        </I18nProvider>,
      ),
    )
    expect(container.querySelector('button')).toBeNull()
    const objectMenu = await openTrackMenu(container)
    expect(objectMenu.textContent).toContain(translate('pg.strips.toStrip'))
    expect(objectMenu.textContent).toContain(
      translate('pg.characterPath.addClip'),
    )
    expect(objectMenu.textContent).not.toContain(
      translate('pg.strips.addBoneTrack'),
    )
    await chooseTrackAction(objectMenu, translate('pg.strips.toStrip'))
    const [track] = read()
    expect(track.kind).toBe('object')
    expect(document.querySelector('[role="menu"]')).toBeNull()
    await act(async () =>
      root.render(
        <I18nProvider>
          <AddAnimationTrackControl
            header={<div>Actor</div>}
            object={actor}
            canAddBone
            canAddPath
            supportsOrientation={false}
            rig={null}
          />
        </I18nProvider>,
      ),
    )
    const boneMenu = await openTrackMenu(container)
    expect(boneMenu.textContent).toContain(translate('pg.strips.addBoneTrack'))
    await chooseTrackAction(boneMenu, translate('pg.strips.addBoneTrack'))
    expect(read().map(({kind}) => kind)).toEqual(['object', 'bone'])
    expect(document.querySelector('[role="menu"]')).toBeNull()
    await act(async () =>
      root.render(
        <I18nProvider>
          <AnimationStripToolbar object={actor} status="Track status" />
        </I18nProvider>,
      ),
    )
    expect(container.textContent).toContain('Track status')
    const strip = track.strips[0]!
    expect(getKeys()).toHaveLength(0)
    expect(strip.transformKeys).toEqual([
      {property: 'position', axis: 'x', keys: original},
    ])
    const sample = () =>
      samplePropertyStrips(
        parseAnimationTracks(val(actor.props.animationTracks)),
        500,
        actor,
        {position: {x: 7, y: 8, z: 9}},
      )
    expect(sample().values.position.x).toBeCloseTo(5, 3)
    expect(sample().values.position.y).toBe(8)
    togglePropertyKeyframe(privateAPI(actor), x)
    expect(sample().values.position.x).toBe(7)
    expect(unpackTransform(actor, strip)).toBe(false)
    togglePropertyKeyframe(privateAPI(actor), x)
    expect(unpackTransform(actor, strip)).toBe(true)
    expect(getKeys()).toEqual(original)
    expect(read().map((t) => t.kind)).toEqual(['bone'])
    expect(packTransform(actor, ['scale'])).toBeUndefined()
    expect(packTransform(actor, ['position', 'x'])).toBeTruthy()
    const packed = read().find((t) => t.kind === 'object')!.strips[0]!
    const loop = {...packed, repeat: 2}
    getWorkbenchSync()!.transaction(({set}) =>
      set(
        actor.props.animationTracks,
        JSON.stringify({
          version: 2,
          tracks: [{id: 'loop', kind: 'object', strips: [loop]}],
        }),
      ),
    )
    expect(unpackTransform(actor, loop)).toBe(true)
    expect(getKeys().length).toBeGreaterThan(3)
    expect(getKeys().find((key) => key.position === 1)?.value).toBe(0)
    expect(getKeys().slice(-1)[0]?.value).toBe(10)
  } finally {
    await act(async () => root.unmount())
    container.remove()
    stop()
  }
})

test('single end-frame keys restore in place and different axes can be packed independently', async () => {
  const project = getProject('animation-strip-last-frame')
  await project.ready
  const actor = project.sheet('Scene').object('Actor', {
    animationTracks: animationTracksProp,
    position: {x: t.number(4), y: t.number(2), z: t.number(0)},
  })
  const sequence = actor.sheet.sequence
  sequence.position = val(sequence.pointer.length)
  const {x, y} = actor.props.position
  togglePropertyKeyframe(privateAPI(actor), x)
  togglePropertyKeyframe(privateAPI(actor), y)
  const original = sequence.getKeyframes(x)
  expect(packTransform(actor, ['position', 'x'])).toBeTruthy()
  expect(packTransform(actor, ['position', 'y'])).toBeTruthy()
  const state = parseAnimationTracks(val(actor.props.animationTracks))
  if (state.kind !== 'tracks') throw new Error('Missing strips')
  expect(state.document.tracks).toHaveLength(2)
  const strip = state.document.tracks[0]!.strips[0]!
  expect(unpackTransform(actor, strip)).toBe(true)
  expect(sequence.getKeyframes(x)).toEqual(original)
  expect(sequence.getKeyframes(y)).toHaveLength(0)
  getWorkbench().undo()
  expect(sequence.getKeyframes(x)).toHaveLength(0)
  getWorkbench().redo()
  expect(sequence.getKeyframes(x)).toEqual(original)
})

test('opens the path clip dialog from the combined object track menu', async () => {
  setLanguage('en')
  const project = getProject('animation-strip-path-action')
  await project.ready
  const actor = project.sheet('Scene').object('Actor', {
    animationTracks: animationTracksProp,
    ...characterPathPropConfig,
  })
  const container = document.body.appendChild(document.createElement('div'))
  const root = createRoot(container)
  try {
    await act(async () =>
      root.render(
        <I18nProvider>
          <AddAnimationTrackControl
            header={<div>Actor</div>}
            rig={null}
            supportsOrientation={false}
            object={actor}
            canAddBone={false}
            canAddPath
          />
        </I18nProvider>,
      ),
    )
    await chooseTrackAction(
      await openTrackMenu(container),
      translate('pg.characterPath.addClip'),
    )
    const dialog = document.querySelector(
      `dialog[aria-label="${translate('pg.characterPath.addClip')}"]`,
    )
    expect(dialog).toBeTruthy()
    expect(dialog?.querySelector('[aria-label="Orientation"]')).toBeNull()
  } finally {
    await act(async () => root.unmount())
    container.remove()
  }
})

test('shows the model default when a path clip inherits its orientation', async () => {
  setLanguage('en')
  const project = getProject('path-clip-orientation-default')
  await project.ready
  const actor = project.sheet('Scene').object('Actor', characterPathPropConfig)
  const container = document.body.appendChild(document.createElement('div'))
  const root = createRoot(container)
  try {
    await act(async () => {
      getWorkbenchSync()!.transaction(({set}) =>
        set(actor.props.characterPathOrient, false),
      )
      root.render(
        <CharacterPathClipDialog
          object={actor}
          supportsOrientation
          onClose={() => {}}
        />,
      )
    })
    expect(container.textContent).toContain('Model default: Use model rotation')

    await act(async () => {
      getWorkbenchSync()!.transaction(({set}) =>
        set(actor.props.characterPathOrient, true),
      )
      getCoreTicker().tick()
    })
    expect(container.textContent).toContain('Model default: Orient along path')
  } finally {
    await act(async () => root.unmount())
    container.remove()
  }
})

test('edits repeats and moves a clip from the requested track, then opens the action editor', async () => {
  setLanguage('en')
  const project = getProject('animation-strip-multi-track')
  await project.ready
  const actor = project
    .sheet('Scene')
    .object('Actor', {animationTracks: animationTracksProp})
  const stop = onChange(actor.props.animationTracks, () => {})
  const firstTrackId = addAnimationTrack(actor, 'bone')!
  const secondTrackId = addAnimationTrack(actor, 'bone')!
  const objectTrackId = addAnimationTrack(actor, 'object')!
  insertAnimationStrip(actor, secondTrackId, 'walk', 1000, {
    startMs: 1000,
    sourceInMs: 0,
    sourceOutMs: 500,
  })
  const layout = new Atom({
    scaledSpace: {
      leftPadding: 10,
      toUnitSpace: (pixels: number) => pixels / 100,
    },
  }).pointer as unknown as Pointer<SequenceEditorPanelLayout>
  const container = document.body.appendChild(document.createElement('div'))
  const portal = document.body.appendChild(document.createElement('div'))
  const root = createRoot(container)
  const onEditAction = jest.fn()
  const unregisterOpener = registerAnimationStripActionOpener(
    animationObjectAddressKey(actor.address),
    onEditAction,
  )
  const read = () => {
    const state = parseAnimationTracks(val(actor.props.animationTracks))
    if (state.kind !== 'tracks') throw new Error('Expected saved tracks')
    return state.document.tracks
  }
  try {
    await act(async () =>
      root.render(
        <PortalContext.Provider value={portal}>
          <I18nProvider>
            <PointerEventsHandler>
              {[firstTrackId, secondTrackId].map((trackId) => (
                <React.Fragment key={trackId}>
                  <AnimationStripHeader
                    object={actor}
                    rig={null}
                    trackId={trackId}
                  />
                  <AnimationStripTrack
                    object={actor}
                    layout={layout}
                    statuses={new Map()}
                    trackId={trackId}
                    trackKind="bone"
                    onEditAction={onEditAction}
                  />
                </React.Fragment>
              ))}
              <StripPropertiesHarness object={actor} />
            </PointerEventsHandler>
          </I18nProvider>
        </PortalContext.Provider>,
      ),
    )
    const firstHeader =
      container.querySelector<HTMLElement>('[data-track-menu]')!
    await act(async () => firstHeader.click())
    expect(firstHeader.dataset.active).toBe('true')
    const trackProperties = () =>
      container.querySelector<HTMLElement>('[data-animation-track-properties]')!
    expect(trackProperties().dataset.trackId).toBe(firstTrackId)
    expect(container.querySelector('[data-studio-strip-properties]')).toBeNull()
    const weight = trackProperties().querySelector<HTMLInputElement>(
      '[name=trackInfluence]',
    )!
    await act(async () => weight.focus())
    await setNumber(weight, '0.5')
    await act(async () => {
      weight.blur()
      getCoreTicker().tick()
    })
    expect(read()[0].influence).toBe(0.5)

    const walk = container.querySelector<HTMLElement>('[aria-label^="walk"]')!
    expect(walk).toBeTruthy()
    await act(async () =>
      walk.dispatchEvent(
        new KeyboardEvent('keydown', {key: 'Enter', bubbles: true}),
      ),
    )
    const form = container.querySelector<HTMLFormElement>(
      'form[data-studio-strip-properties]',
    )!
    expect(form).toBeTruthy()
    expect(firstHeader.dataset.active).toBeUndefined()
    expect(trackProperties().dataset.trackId).toBe(secondTrackId)
    expect(form.previousElementSibling).toBe(trackProperties())
    expect(container.querySelector('dialog')).toBeNull()
    expect(
      Array.from(
        form.querySelectorAll('summary'),
        (summary) => summary.textContent,
      ),
    ).toEqual([
      'Time',
      'Blending',
      'Bone mask',
      'Root motion',
      'Quick actions',
      expect.stringContaining('Current controls'),
      'Foot placement',
      'Advanced extraction',
    ])
    expect(
      trackProperties().querySelector<HTMLInputElement>('[name=trackInfluence]')
        ?.value,
    ).toBe('1')
    expect(
      form.querySelector<HTMLInputElement>('[name=stripInfluence]')?.value,
    ).toBe('1')
    expect(form.querySelector<HTMLInputElement>('[name=blendIn]')?.value).toBe(
      '0',
    )
    expect(form.querySelector<HTMLInputElement>('[name=blendOut]')?.value).toBe(
      '0',
    )
    // Base UI forwards activation to its input with a PointerEvent in browsers.
    window.PointerEvent ??= MouseEvent as typeof PointerEvent
    const autoCrossfade = form.querySelector<HTMLElement>(
      '[role="switch"][aria-label="Auto crossfade"]',
    )!
    expect(autoCrossfade.getAttribute('aria-checked')).toBe('false')
    expect(form.querySelector('[aria-label="Bone mask"]')).not.toBeNull()
    await act(async () => autoCrossfade.click())
    expect(
      read()
        .flatMap((track) => track.strips)
        .find((strip) => strip.assetId === 'walk')!.autoCrossfade,
    ).toBe(true)
    await act(async () => autoCrossfade.click())
    expect(
      read()
        .flatMap((track) => track.strips)
        .find((strip) => strip.assetId === 'walk')!.autoCrossfade ?? false,
    ).toBe(false)
    expect(
      trackProperties().querySelector('[aria-label="Blend mode"]'),
    ).not.toBeNull()
    expect(
      trackProperties().querySelector('button[aria-pressed="false"]'),
    ).not.toBeNull()
    const [clipFields, actionFields] = form.querySelectorAll('fieldset')
    expect(
      Array.from(clipFields.querySelectorAll('input'), ({name}) => name),
    ).toEqual(['start', 'end'])
    expect(
      Array.from(actionFields.querySelectorAll('input'), ({name}) => name),
    ).toEqual(['sourceIn', 'sourceOut', 'repeat'])
    expect(form.querySelector('[type=submit]')).toBeNull()
    const repeat = form.querySelector<HTMLInputElement>('[name=repeat]')!
    await act(async () => repeat.focus())
    await setNumber(repeat, '2')
    await setNumber(repeat, '3')
    await act(async () => {
      getCoreTicker().tick()
    })
    expect(read()[1].strips[0].repeat).toBe(3)
    expect(form.querySelector<HTMLInputElement>('[name="end"]')!.value).toBe(
      '2.5',
    )
    await act(async () => {
      repeat.blur()
      getCoreTicker().tick()
    })
    const destination = container.querySelector<HTMLButtonElement>(
      '[data-name="track"]',
    )!
    await act(async () => {
      destination.focus()
      destination.dispatchEvent(
        new MouseEvent('mousedown', {button: 0, bubbles: true}),
      )
      destination.click()
    })
    expect(destination.getAttribute('aria-expanded')).toBe('true')
    const options = [...document.querySelectorAll<HTMLElement>('[role=option]')]
    expect(options.map((option) => option.dataset.value)).toEqual([
      firstTrackId,
      secondTrackId,
    ])
    expect(
      options.some((option) => option.dataset.value === objectTrackId),
    ).toBe(false)
    await act(async () => {
      options[0]!.dispatchEvent(new MouseEvent('pointerdown', {bubbles: true}))
      options[0]!.click()
      getCoreTicker().tick()
    })
    expect(read()[1].strips).toEqual([])
    const [moved] = read()[0].strips
    expect(moved.repeat).toBe(3)
    const movedNode = container.querySelector<HTMLElement>(
      '[aria-label^="walk"]',
    )!
    expect(movedNode.getAttribute('aria-pressed')).toBe('true')
    await act(async () =>
      movedNode.dispatchEvent(new MouseEvent('dblclick', {bubbles: true})),
    )
    expect(onEditAction).toHaveBeenCalledWith(moved)
    await act(async () =>
      movedNode.dispatchEvent(
        new KeyboardEvent('keydown', {key: 'Enter', bubbles: true}),
      ),
    )
    const edit = Array.from(
      container.querySelectorAll<HTMLButtonElement>('form button'),
    ).find((button) => button.textContent === translate('pg.strips.editAction'))
    expect(edit).toBeDefined()
    await act(async () => edit!.click())
    expect(onEditAction).toHaveBeenCalledTimes(2)
    const firstLane = container.querySelector<HTMLElement>(
      `[data-strip-track-id="${firstTrackId}"]`,
    )!
    const trackPanel = trackProperties()
    await act(async () => firstLane.click())
    expect(firstLane.dataset.active).toBe('true')
    expect(trackProperties()).toBe(trackPanel)
    expect(container.querySelector('[data-studio-strip-properties]')).toBeNull()
    expect(movedNode.getAttribute('aria-pressed')).toBe('false')
  } finally {
    await act(async () => root.unmount())
    container.remove()
    portal.remove()
    unregisterOpener()
    clearAnimationStripSelection()
    stop()
  }
})

async function setNumber(input: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )!.set!.call(input, value)
    input.dispatchEvent(new Event('input', {bubbles: true}))
  })
}
require('@dreamerbird/workbench/registration').registerStudio()
void theatre.init({workbench: true, usePersistentStorage: false})

function StripPropertiesHarness({object}: {object: AnimationTracksObject}) {
  return usePrism(
    () =>
      renderAnimationStripSidebar(
        object,
        parseAnimationTracks(val(object.props.animationTracks)),
      ),
    [object],
  )
}

test('opens clip properties inside the timeline and collapses the sidebar on close', async () => {
  jest.doMock('identity-obj-proxy', () => 'asset.svg')
  jest.doMock(
    '@dreamerbird/workbench/panels/SequenceEditorPanel/DopeSheet/DopeSheet',
    () => ({__esModule: true, default: () => null}),
  )
  jest.doMock(
    '@dreamerbird/workbench/panels/SequenceEditorPanel/RightOverlay/RightOverlay',
    () => ({__esModule: true, default: () => null}),
  )
  const {default: SequenceEditorPanel} = await import(
    '@dreamerbird/workbench/panels/SequenceEditorPanel/SequenceEditorPanel'
  )
  const project = getProject('animation-strip-docked-sidebar')
  await project.ready
  const actor = project
    .sheet('Scene')
    .object('Actor', {animationTracks: animationTracksProp})
  appendAnimationStrip(actor, 'seed-animation-a2fe5381c78cfd7c', 1000, 1000)
  const state = parseAnimationTracks(val(actor.props.animationTracks))
  if (state.kind !== 'tracks') throw new Error('Expected saved tracks')
  const strip = state.document.tracks[0].strips[0]
  const unregisterRows = registerAdditionalSequenceRows(actor, () => [
    {
      id: 'walk',
      renderHeader: () => null,
      renderTrack: () => null,
      renderSidebar: () => renderAnimationStripSidebar(actor, state),
    },
  ])
  const container = document.body.appendChild(document.createElement('div'))
  const root = createRoot(container)
  const logger = createTheatreInternalLogger().getLogger()
  const previousLibrary = getLibrary()
  configureLibrary({
    sources: [
      new StaticCatalogSource({baseUrl: 'https://example.test/assets/'}),
    ],
  })
  try {
    await act(async () => {
      getWorkbenchSync()!.setSelection([actor])
      selectAnimationStrip(actor.address, strip.id)
      root.render(
        <PortalContext.Provider value={container}>
          <I18nProvider>
            <ProvideLogger logger={logger}>
              <PointerEventsHandler>
                <SequenceEditorPanel />
              </PointerEventsHandler>
            </ProvideLogger>
          </I18nProvider>
        </PortalContext.Provider>,
      )
    })
    const timeline = container.querySelector('[data-panel-id="sequenceEditor"]')
    expect(timeline).toBeTruthy()
    const sidebar = timeline!.querySelector('[data-sequence-editor-sidebar]')
    expect(
      sidebar?.querySelector('form[data-studio-strip-properties]'),
    ).toBeTruthy()
    expect(sidebar?.querySelector('strong')?.textContent).toBe(
      'Mixamo Locomotion - Walking',
    )
    let closeView: (() => void) | undefined
    try {
      await act(async () => {
        closeView = registerSequenceEditorView(actor.sheet.sequence, {
          timeline: <div>Local action timeline</div>,
          sidebar: <div>Action inspector</div>,
        })
        getWorkbenchSync()!.setSelection([actor.sheet])
      })
      expect(closeView).toBeDefined()
      expect(
        timeline!.querySelector('[data-sequence-editor-tracks]')?.textContent,
      ).toBe('Local action timeline')
      expect(
        timeline!.querySelector('[data-sequence-editor-sidebar]')?.textContent,
      ).toBe('Action inspector')
    } finally {
      await act(async () => {
        closeView?.()
        getWorkbenchSync()!.setSelection([actor])
      })
    }
    expect(
      timeline!.querySelector('form[data-studio-strip-properties]'),
    ).toBeTruthy()
    await act(async () => {
      timeline!.querySelector<HTMLButtonElement>('.close')!.click()
    })
    expect(timeline!.querySelector('[data-sequence-editor-sidebar]')).toBeNull()
  } finally {
    await act(async () => root.unmount())
    container.remove()
    unregisterRows()
    clearAnimationStripSelection()
    configureLibrary({
      sources: previousLibrary.sources,
      writable: previousLibrary.writable,
    })
  }
})

test('selects a strip, edits its duration, and shows a guide only while snapped', async () => {
  setLanguage('en')
  const project = getProject('animation-strip-editor', {
    state: {
      definitionVersion: globals.currentProjectStateDefinitionVersion,
      revisionHistory: [],
      sheetsById: {
        Scene: {
          staticOverrides: {byObject: {}},
          sequence: {
            type: 'PositionalSequence',
            length: 10,
            subUnitsPerUnit: 24,
            tracksByObject: {},
          },
        },
      },
    },
  })
  await project.ready
  const sheet = project.sheet('Scene')
  sheet.sequence.position = 3
  const actor = sheet.object('Actor', {animationTracks: animationTracksProp})
  const stop = onChange(actor.props.animationTracks, () => {})
  appendAnimationStrip(actor, 'walk', 1000, 1000)
  appendAnimationStrip(actor, 'wave', 1000, 4000)
  const trackId = JSON.parse(val(actor.props.animationTracks)).tracks[0].id
  const layout = new Atom({
    scaledSpace: {
      leftPadding: 10,
      toUnitSpace: (pixels: number) => pixels / 100,
    },
  }).pointer as unknown as Pointer<SequenceEditorPanelLayout>
  const container = document.body.appendChild(document.createElement('div'))
  const portal = document.body.appendChild(document.createElement('div'))
  const root = createRoot(container)
  const windowFocus = jest.spyOn(window, 'focus').mockImplementation(() => {})
  const mouse = (
    target: EventTarget,
    type: string,
    x: number,
    movement = 0,
  ) => {
    const event = new MouseEvent(type, {
      bubbles: true,
      cancelable: true,
      screenX: x,
    })
    Object.defineProperties(event, {
      movementX: {value: movement},
      movementY: {value: 0},
    })
    target.dispatchEvent(event)
  }
  try {
    await act(async () =>
      root.render(
        <PortalContext.Provider value={portal}>
          <I18nProvider>
            <PointerEventsHandler>
              <AnimationStripTrack
                object={actor}
                layout={layout}
                statuses={new Map([['walk', 'ready']])}
                trackId={trackId}
              />
              <StripPropertiesHarness object={actor} />
            </PointerEventsHandler>
          </I18nProvider>
        </PortalContext.Provider>,
      ),
    )
    const walk = container.querySelector<HTMLElement>('[aria-label^="walk"]')!
    await act(async () => {
      mouse(walk, 'mousedown', 150)
      mouse(document, 'mouseup', 150)
    })
    expect(walk.getAttribute('aria-pressed')).toBe('true')
    const form = container.querySelector<HTMLFormElement>(
      'form[data-studio-strip-properties]',
    )!
    expect(form).toBeTruthy()
    const end = form.querySelector<HTMLInputElement>('[name="end"]')!
    await act(async () => end.focus())
    await setNumber(end, '1.75')
    await act(async () => {
      end.blur()
      getCoreTicker().tick()
    })
    expect(
      JSON.parse(val(actor.props.animationTracks)).tracks[0].strips[0],
    ).toMatchObject({
      startMs: 1000,
      sourceOutMs: 750,
    })
    expect(walk.getAttribute('aria-pressed')).toBe('true')

    await act(async () => {
      container
        .querySelector<HTMLFormElement>('form[data-studio-strip-properties]')!
        .querySelector<HTMLButtonElement>('.close')!
        .click()
      getCoreTicker().tick()
    })
    expect(
      container.querySelector('form[data-studio-strip-properties]'),
    ).toBeNull()

    await act(async () => mouse(walk, 'mousedown', 150))
    await act(async () => mouse(document, 'mousemove', 347, 30))
    expect(container.querySelector('[data-snap-guide]')).toBeTruthy()
    expect(
      container.querySelector('form[data-studio-strip-properties]'),
    ).toBeNull()
    await act(async () => {
      mouse(document, 'mouseup', 347)
      getCoreTicker().tick()
    })
    expect(container.querySelector('[data-snap-guide]')).toBeNull()
    expect(
      JSON.parse(val(actor.props.animationTracks)).tracks[0].strips[0],
    ).toMatchObject({
      startMs: 3000,
      sourceOutMs: 750,
    })

    await act(async () => mouse(walk, 'mousedown', 350))
    await act(async () => mouse(document, 'mousemove', 48, -30))
    expect(container.querySelector('[data-snap-guide]')).toBeTruthy()
    await act(async () => {
      setProjectReadOnly(project.address.projectId, true)
      mouse(document, 'mouseup', 48)
      getCoreTicker().tick()
    })
    expect(container.querySelector('[data-snap-guide]')).toBeNull()
    expect(
      JSON.parse(val(actor.props.animationTracks)).tracks[0].strips[0].startMs,
    ).toBe(3000)

    const wave = container.querySelector<HTMLElement>('[aria-label^="wave"]')!
    await act(async () => wave.click())
    expect(wave.getAttribute('aria-pressed')).toBe('true')
    const waveProperties = container.querySelector<HTMLFormElement>(
      'form[data-studio-strip-properties]',
    )!
    expect(waveProperties.querySelector('fieldset')!.disabled).toBe(true)
    await act(async () => {
      wave.dispatchEvent(
        new KeyboardEvent('keydown', {key: 'Delete', bubbles: true}),
      )
      getCoreTicker().tick()
    })
    expect(container.querySelector('[aria-label^="wave"]')).toBe(wave)
  } finally {
    await act(async () => root.unmount())
    setProjectReadOnly(project.address.projectId, false)
    container.remove()
    portal.remove()
    stop()
    windowFocus.mockRestore()
    clearAnimationStripSelection()
  }
})
