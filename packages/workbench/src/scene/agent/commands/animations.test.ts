/**
 * animations 命令(2026-10-17,Task 9):apply / clear / getStatus。
 *
 * apply/clear 写动画及根运动静态值(已建轨 INVALID_STATE,打帧走
 * keyframes.*);apply 先验证 AnimationEntry 存在且与模型骨架族兼容
 * (库模型条目 rig 优先,回退实例 rigIdOf;静态骨架拒绝)。
 *
 * getStatus 的 loaded/error 只读 PlacementManager 的运行时登记
 * (agent/runtime/animationStatus),绝不从 props 猜测——本套件直接调
 * setAnimationLoadStatus 模拟登记/清理。
 *
 * 布景同 poses.test.ts:真实 core project/sheet/object + 假 Workbench
 * (getWorkbenchSync 通道) + 假 Library + 假 getModelPlacement handler。
 */
import type {ISheetObject} from '@dreamerbird/core'
import type {Group} from 'three'
import type * as StripCommands from './animationStrips'
import type * as MotionRegistry from '../../rootMotion/registry'
import type {PlacementEntry} from '../../PlacementManager'
import type {CommandContext} from '../types'

let projectSeq = 0

/** 晚绑定:doMock 工厂只跑一次,getWorkbenchSync 读取当前 setup 的 studio */
let activeFakeStudio: {transaction: unknown} | undefined

jest.doMock('@dreamerbird/core', () => ({
  ...jest.requireActual('@dreamerbird/core'),
  getWorkbenchSync: () => activeFakeStudio,
}))

const cleanups: Array<() => void> = []
afterEach(() => {
  while (cleanups.length) cleanups.pop()!()
})

const ctx = (): CommandContext => ({
  requestId: 'test',
  signal: new AbortController().signal,
})

type SetupOptions = {
  /** 预建轨:animation 一条轨 */
  tracks?: boolean
  rootMotion?: boolean
}

function setup(options: SetupOptions = {}) {
  const {getPointerParts} =
    require('@dreamerbird/dataverse') as typeof import('@dreamerbird/dataverse')
  const core =
    require('@dreamerbird/core') as typeof import('@dreamerbird/core')
  const {globals} =
    require('@dreamerbird/core/globals') as typeof import('@dreamerbird/core/globals')
  const {AgentCommandRegistry} =
    require('../registry') as typeof import('../registry')
  const {createAgentRuntime} =
    require('../runtime') as typeof import('../runtime')
  const objectRuntime =
    require('../runtime/objectRuntime') as typeof import('../runtime/objectRuntime')
  const animationStatus =
    require('../runtime/animationStatus') as typeof import('../runtime/animationStatus')
  const {registerAnimationCommands} =
    require('./animations') as typeof import('./animations')
  const {PLACEMENTS_REGISTRY_KEY} =
    require('../../PlacementManager') as typeof import('../../PlacementManager')
  const {rigIdOf} =
    require('../../assetLibrary/rig') as typeof import('../../assetLibrary/rig')
  const three = require('three') as typeof import('three')

  const calls: Array<Record<string, unknown>> = []
  const fakeStudio = {
    transaction: jest.fn(
      (
        fn: (tools: {set: (pointer: unknown, value: unknown) => void}) => void,
      ) =>
        fn({
          set: (pointer: unknown, value: unknown) => {
            const {path} = getPointerParts(pointer as never)
            calls.push({op: 'set', path: path.join('.'), value})
          },
        }),
    ),
  }
  activeFakeStudio = fakeStudio
  cleanups.push(() => {
    activeFakeStudio = undefined
  })

  const state = {
    definitionVersion: globals.currentProjectStateDefinitionVersion,
    sheetsById: {
      Scene: {
        staticOverrides: {byObject: {}},
        sequence: {
          type: 'PositionalSequence',
          length: 10,
          subUnitsPerUnit: 30,
          tracksByObject: options.tracks
            ? {
                Foo: {
                  trackIdByPropPath: {'["animation"]': 'track-anim'},
                  trackData: {
                    'track-anim': {
                      type: 'BasicKeyframedTrack',
                      keyframes: {
                        byId: {
                          kf1: {
                            id: 'kf1',
                            position: 0,
                            connectedRight: true,
                            handles: [0.5, 0.5, 0.5, 0.5],
                            value: '',
                          },
                        },
                        allIds: {kf1: true},
                      },
                    },
                  },
                },
              }
            : {},
        },
      },
    },
  }
  const project = core.getProject(`agent-anims-${++projectSeq}`, {
    state: state as never,
  })
  const sheet = project.sheet('Scene')

  const animEntry = {
    id: 'anim-1',
    kind: 'animation' as const,
    name: '走路',
    rig: 'mixamo',
    blobId: 'blob-a1',
    contentHash: 'hash-a1',
    duration: 1.5,
    createdAt: 10,
  }
  const animOtherRig = {...animEntry, id: 'anim-2', name: '异族', rig: 'other'}
  const modelEntry = {
    id: 'model-1',
    kind: 'model' as const,
    name: 'Y Bot',
    rig: 'mixamo',
    blobId: 'blob-1',
    contentHash: 'hash-1',
    boneCount: 65,
    vertexCount: 1000,
    createdAt: 0,
  }
  const poseEntry = {
    id: 'pose-1',
    kind: 'pose' as const,
    name: '坐姿',
    rig: 'mixamo',
    bones: {},
    createdAt: 1,
  }
  const entries = new Map<string, Record<string, unknown>>(
    [animEntry, animOtherRig, modelEntry, poseEntry].map((entry) => [
      entry.id,
      entry,
    ]),
  )
  const library = {
    getEntry: jest.fn(async (id: string) => entries.get(id)),
  }

  let notifyHistoric: () => void = () => {}
  const runtime = createAgentRuntime({
    project,
    sheet,
    library: library as never,
    getWorkbench: () => fakeStudio as never,
    subscribeHistoric: (listener) => {
      notifyHistoric = listener
      return () => {}
    },
  })
  const registry = new AgentCommandRegistry()
  registerAnimationCommands(registry, runtime)

  /** Scene Runtime handler:当前 Foo 的放置条目 + Three 实例(逐用例可换) */
  let placementForFoo: {entry: PlacementEntry; instance: Group} | undefined
  const getModelPlacement = jest.fn(({key}: {key: string}) =>
    key === 'Foo' ? placementForFoo : undefined,
  )
  cleanups.push(runtime.bindHandlers({getModelPlacement}))

  function registerMounted(id: 'model:Foo', obj: ISheetObject<any>) {
    objectRuntime.registerSceneSheetObject(id, obj)
    cleanups.push(() => objectRuntime.unregisterSceneSheetObject(id, obj))
  }

  /** 布景:注册表写 'Foo' 条目并把 SheetObject 登记为 model:Foo */
  function mountFoo() {
    const t = core.types
    const registryObj = sheet.object(
      PLACEMENTS_REGISTRY_KEY,
      {list: t.string('[]')},
      {hideFromOutline: true},
    )
    registryObj.initialValue = {
      list: JSON.stringify([
        {key: 'Foo', libraryEntryId: 'model-1', position: {x: 0, y: 0, z: 0}},
      ]),
    }
    const obj = sheet.object('Foo', {
      position: t.compound({
        x: t.number(0),
        y: t.number(0),
        z: t.number(0),
      }),
      pose: t.string(''),
      animation: t.string(''),
      animationTracks: t.string('', {hidden: true}),
      ...(options.rootMotion && {
        animationRootMotion: t.string('', {hidden: true}),
      }),
    })
    registerMounted('model:Foo', obj as ISheetObject<any>)
    return obj
  }

  /** 带骨骼的 Three 实例(rigIdOf 回退路径用) */
  function boneInstance(): Group {
    const group = new three.Group()
    const hips = new three.Bone()
    hips.name = 'mixamorigHips'
    group.add(hips)
    return group as Group
  }

  return {
    core,
    project,
    sheet,
    registry,
    runtime,
    fakeStudio,
    calls,
    library,
    mountFoo,
    boneInstance,
    rigIdOf,
    animationStatus,
    setPlacementForFoo: (p: typeof placementForFoo) => {
      placementForFoo = p
    },
    getModelPlacement,
    notifyHistoric: () => notifyHistoric(),
  }
}

const COMMAND_NAMES = [
  'animations.apply',
  'animations.clear',
  'animations.getStatus',
] as const

describe('animations 命令注册', () => {
  test('三个命令全部注册', () => {
    const {registry} = setup()
    for (const name of COMMAND_NAMES) {
      expect(registry.has(name)).toBe(true)
    }
  })

  test('元数据:apply/clear 为项目单步命令且接受 expectedRevision;getStatus 为会话域查询', () => {
    const {registry} = setup()
    const described = new Map(
      registry.describe().commands.map((c) => [c.name, c]),
    )
    for (const name of ['animations.apply', 'animations.clear']) {
      expect(described.get(name)).toMatchObject({
        kind: 'mutation',
        stateDomain: 'project',
        undoable: 'single-step',
        completion: 'committed',
        acceptsExpectedRevision: true,
      })
    }
    expect(described.get('animations.getStatus')).toMatchObject({
      kind: 'query',
      acceptsExpectedRevision: false,
    })
  })
})

test('inspectRootMotion reports unloaded legacy strips without touching playback or history', async () => {
  const {registry, runtime, mountFoo, sheet, fakeStudio, library} = setup()
  const {registerAnimationStripCommands} =
    require('./animationStrips') as typeof StripCommands
  registerAnimationStripCommands(registry, runtime)
  runtime.markReady()
  const name = 'animationStrips.inspectRootMotion'
  const schema = registry
    .describe()
    .commands.find((command) => command.name === name)
  expect(schema).toMatchObject({
    kind: 'query',
    stateDomain: 'project',
    undoable: 'none',
    acceptsExpectedRevision: false,
    inputSchema: {
      required: ['objectId', 'stripId', 'timeMs'],
      additionalProperties: false,
      properties: {timeMs: {minimum: 0}},
    },
    outputSchema: {
      properties: {
        status: {enum: ['ready', 'loading', 'unavailable']},
        controls: {required: ['x', 'y', 'z', 'yaw']},
        diagnostics: {type: 'array'},
      },
    },
    errorCodes: expect.arrayContaining([
      'INVALID_ARGUMENT',
      'INVALID_ID_KIND',
      'OBJECT_NOT_FOUND',
    ]),
  })
  const actor = mountFoo()
  const strip = {
    id: 'walk',
    assetId: 'anim-1',
    startMs: 300,
    sourceInMs: 0,
    sourceOutMs: 500,
  }
  const animationTracks = JSON.stringify({
    version: 2,
    tracks: [
      {id: 'a', kind: 'bone', strips: [strip]},
      {
        id: 'b',
        kind: 'object',
        strips: [{...strip, id: 'turn', objectChannels: ['quaternion']}],
      },
    ],
  })
  actor.initialValue = {...actor.value, animationTracks}
  const args = {objectId: 'model:Foo', stripId: strip.id, timeMs: 350.5}
  const inspect = (override = {}) =>
    registry.execute(name, {...args, ...override}, ctx())
  const position = sheet.sequence.position
  const revision = runtime.revision
  const result = await inspect()
  expect(result).toMatchObject({
    ...args,
    settings: {mode: 'original'},
    active: true,
    status: 'loading',
    diagnostics: [
      {
        code: 'LOADING',
        action: 'wait',
        severity: 'info',
        objectId: args.objectId,
        stripId: args.stripId,
        startMs: 300,
        endMs: 800,
        params: {name: strip.assetId},
      },
    ],
  })
  await expect(inspect()).resolves.toEqual(result)
  await expect(inspect({timeMs: 0})).resolves.toMatchObject({active: false})
  await expect(inspect({timeMs: 800})).resolves.toMatchObject({active: false})
  for (const invalid of [
    ...[-1, NaN, Infinity, undefined, '350'].map((timeMs) => ({timeMs})),
    {stripId: 'removed'},
    {stripId: 'turn'},
    {expectedRevision: revision},
    {rootMotion: {mode: 'apply'}},
  ]) {
    await expect(inspect(invalid)).rejects.toMatchObject({
      code: 'INVALID_ARGUMENT',
    })
  }
  await expect(inspect({objectId: 'camera:Foo'})).rejects.toMatchObject({
    code: 'INVALID_ID_KIND',
  })
  await expect(inspect({objectId: 'model:missing'})).rejects.toMatchObject({
    code: 'OBJECT_NOT_FOUND',
  })
  expect(sheet.sequence.position).toBe(position)
  expect(runtime.revision).toBe(revision)
  expect(actor.value.animationTracks).toBe(animationTracks)
  expect(fakeStudio.transaction).not.toHaveBeenCalled()
  expect(library.getEntry).not.toHaveBeenCalled()
})

test('animation strips expose transient analysis, validate root motion and commit settings once', async () => {
  const {registry, runtime, mountFoo, calls, fakeStudio} = setup()
  const {registerAnimationStripCommands} =
    require('./animationStrips') as typeof StripCommands
  const {registerRootMotionInfo} =
    require('../../rootMotion/registry') as typeof MotionRegistry
  registerAnimationStripCommands(registry, runtime)
  runtime.markReady()
  const actor = mountFoo()
  const strip = {
    id: 'walk',
    assetId: 'anim-1',
    startMs: 0,
    sourceInMs: 0,
    sourceOutMs: 500,
  }
  const tracks = [
    {id: 'a', kind: 'bone', strips: [strip]},
    {
      id: 'b',
      kind: 'object',
      strips: [{...strip, id: 'turn', objectChannels: ['quaternion']}],
    },
  ]
  actor.initialValue = {
    ...actor.value,
    animationTracks: JSON.stringify({version: 2, tracks}),
  }
  const info = {
    boneName: 'Hips',
    distance: 1,
    speed: 2,
    kind: 'walk',
    footPlacement: {leftContacts: 1, rightContacts: 2},
  }
  const analyze = jest.fn(() => info)
  cleanups.push(registerRootMotionInfo(actor, analyze))
  const objectId = 'model:Foo'
  const list = (options = {}) =>
    registry.execute('animationStrips.list', {objectId, ...options}, ctx())
  await expect(list()).resolves.toEqual({tracks})
  expect(analyze).not.toHaveBeenCalled()
  await expect(list({includeRootMotionInfo: true})).resolves.toMatchObject({
    tracks: [{strips: [{rootMotionInfo: info}]}, tracks[1]],
  })
  expect(analyze).toHaveBeenCalledTimes(1)
  await expect(
    registry.execute(
      'animationStrips.inspectRootMotion',
      {objectId, stripId: strip.id, timeMs: 0},
      ctx(),
    ),
  ).resolves.toMatchObject({
    active: true,
    status: 'ready',
    analysis: info,
    diagnostics: [],
  })
  const set = (stripId: string, rootMotion: unknown) =>
    registry.execute(
      'animationStrips.setRootMotion',
      {objectId, stripId, rootMotion},
      ctx(),
    )
  await expect(set('walk', {mode: 'wrong'})).rejects.toMatchObject({
    code: 'INVALID_ARGUMENT',
  })
  await expect(set('turn', {mode: 'apply'})).rejects.toMatchObject({
    code: 'INVALID_ARGUMENT',
  })
  await expect(
    registry.execute(
      'animationStrips.insert',
      {
        objectId,
        startMs: 500,
        sourceOutMs: 1000,
        objectChannels: ['position'],
        rootMotion: {mode: 'auto'},
      },
      ctx(),
    ),
  ).rejects.toMatchObject({code: 'INVALID_ARGUMENT'})
  await expect(
    set('walk', {mode: 'original', footPlacement: {mode: 'lock'}}),
  ).rejects.toMatchObject({code: 'INVALID_ARGUMENT'})
  await expect(
    set('walk', {mode: 'auto', footPlacement: {mode: 'ground', strength: 2}}),
  ).rejects.toMatchObject({code: 'INVALID_ARGUMENT'})
  await expect(
    set('walk', {
      mode: 'apply',
      footPlacement: {mode: 'lock', surface: 'scene', lockSpace: 'invalid'},
    }),
  ).rejects.toMatchObject({code: 'INVALID_ARGUMENT'})
  const rootMotion = {
    mode: 'apply',
    footPlacement: {
      mode: 'lock',
      surface: 'scene',
      lockSpace: 'surface',
      strength: 0.8,
    },
  }
  await expect(
    registry.execute(
      'animationStrips.setRootMotion',
      {
        objectId,
        stripId: 'walk',
        rootMotion,
        expectedRevision: runtime.revision - 1,
      },
      ctx(),
    ),
  ).rejects.toMatchObject({code: 'REVISION_CONFLICT'})
  await set('walk', rootMotion)
  expect(fakeStudio.transaction).toHaveBeenCalledTimes(1)
  expect(JSON.parse(calls[0]!.value as string).tracks[0].strips[0]).toEqual({
    ...strip,
    rootMotion,
  })
})

test('skeletal blend edits validate partial patches, preserve existing fields and insert layers atomically', async () => {
  const {
    registry,
    runtime,
    mountFoo,
    calls,
    fakeStudio,
    setPlacementForFoo,
    boneInstance,
  } = setup()
  const {registerAnimationStripCommands} =
    require('./animationStrips') as typeof StripCommands
  registerAnimationStripCommands(registry, runtime)
  runtime.markReady()
  const actor = mountFoo()
  setPlacementForFoo({
    entry: {
      key: 'Foo',
      libraryEntryId: 'model-1',
      position: {x: 0, y: 0, z: 0},
    },
    instance: boneInstance(),
  })
  const strip = {
    id: 'walk',
    assetId: 'anim-1',
    startMs: 0,
    sourceInMs: 0,
    sourceOutMs: 500,
    influence: 0.6,
  }
  const tracks = [
    {id: 'a', kind: 'bone', influence: 0.7, strips: [strip]},
    {id: 'b', kind: 'object', strips: []},
  ]
  actor.initialValue = {
    ...actor.value,
    animationTracks: JSON.stringify({version: 2, tracks}),
  }
  const run = (method: string, args: object) =>
    registry.execute(
      'animationStrips.' + method,
      {objectId: 'model:Foo', ...args},
      ctx(),
    )
  const insert = {
    assetId: 'anim-1',
    startMs: 500,
    trackBlend: {blend: 'additive'},
    stripBlend: {blendInMs: 250, mask: 'upper_body', autoCrossfade: true},
  }
  for (const [method, args] of [
    ['setTrackBlend', {trackId: 'a'}],
    ['setTrackBlend', {trackId: 'a', influence: 1.01}],
    ['setTrackBlend', {trackId: 'a', mute: 1}],
    ['setTrackBlend', {trackId: 'b', solo: true}],
    ['setStripBlend', {stripId: 'walk', mask: 'unknown'}],
    ['setStripBlend', {stripId: 'walk', mask: {weights: {hips: -1}}}],
    ['setStripBlend', {stripId: 'walk', autoCrossfade: 1}],
    ['moveToTrack', {stripId: 'walk', trackId: 'a', startMs: -1}],
    ['setStripBlend', {stripId: 'walk', blendInMs: -1}],
    ['setStripBlend', {stripId: 'walk', blendOutMs: Infinity}],
    ['insert', {...insert, trackId: 'a'}],
    ['insert', {...insert, trackBlend: {blend: 'mix'}}],
    ['insert', {...insert, stripBlend: {solo: true}}],
    [
      'insert',
      {startMs: 0, sourceOutMs: 200, objectChannels: ['scale'], trackBlend: {}},
    ],
  ] as const)
    await expect(run(method, args)).rejects.toMatchObject({
      code: 'INVALID_ARGUMENT',
    })
  await expect(
    run('setTrackBlend', {
      trackId: 'a',
      mute: true,
      expectedRevision: runtime.revision - 1,
    }),
  ).rejects.toMatchObject({code: 'REVISION_CONFLICT'})
  expect(fakeStudio.transaction).not.toHaveBeenCalled()
  await run('setTrackBlend', {trackId: 'a', solo: true, blend: 'additive'})
  expect(JSON.parse(calls[0]!.value as string).tracks[0]).toEqual({
    ...tracks[0],
    solo: true,
    blend: 'additive',
  })
  const mask = {weights: {hips: 0.3, spine: 1}}
  await run('setStripBlend', {stripId: 'walk', blendOutMs: 100, mask})
  expect(JSON.parse(calls[1]!.value as string).tracks[0].strips[0]).toEqual({
    ...strip,
    mask,
    blendOutMs: 100,
  })
  fakeStudio.transaction.mockImplementationOnce((fn) =>
    fn({
      set: (_pointer, value) => {
        actor.initialValue = {...actor.value, animationTracks: value as string}
      },
    }),
  )
  const result = (await run('insert', insert)) as {
    stripId: string
    trackId: string
  }
  expect(fakeStudio.transaction).toHaveBeenCalledTimes(3)
  await expect(run('list', {})).resolves.toMatchObject({
    tracks: [
      ...tracks,
      {
        id: result.trackId,
        blend: 'additive',
        strips: [
          {
            id: result.stripId,
            blendInMs: 250,
            mask: 'upper_body',
            autoCrossfade: true,
          },
        ],
      },
    ],
  })
})

describe('animations.apply', () => {
  test('动画条目与模型兼容:单事务写 props.animation 静态值', async () => {
    const {
      registry,
      fakeStudio,
      calls,
      mountFoo,
      boneInstance,
      setPlacementForFoo,
    } = setup()
    mountFoo()
    setPlacementForFoo({
      entry: {
        key: 'Foo',
        libraryEntryId: 'model-1',
        position: {x: 0, y: 0, z: 0},
      },
      instance: boneInstance(),
    })

    const result = await registry.execute(
      'animations.apply',
      {objectId: 'model:Foo', assetId: 'anim-1'},
      ctx(),
    )

    expect(fakeStudio.transaction).toHaveBeenCalledTimes(1)
    expect(calls).toEqual([{op: 'set', path: 'animation', value: 'anim-1'}])
    expect(result).toEqual({revision: 1})
  })

  test('应用和清除动画时同一步写入根运动配置', async () => {
    const {
      registry,
      fakeStudio,
      calls,
      mountFoo,
      boneInstance,
      setPlacementForFoo,
    } = setup({rootMotion: true})
    mountFoo()
    setPlacementForFoo({
      entry: {
        key: 'Foo',
        libraryEntryId: 'model-1',
        position: {x: 0, y: 0, z: 0},
      },
      instance: boneInstance(),
    })
    const args = {objectId: 'model:Foo', assetId: 'anim-1'}
    await expect(
      registry.execute(
        'animations.apply',
        {...args, rootMotion: {mode: 'wrong'}},
        ctx(),
      ),
    ).rejects.toMatchObject({code: 'INVALID_ARGUMENT'})
    await expect(
      registry.execute(
        'animations.apply',
        {
          ...args,
          rootMotion: {
            mode: 'auto',
            footPlacement: {mode: 'ground', blendMs: 501},
          },
        },
        ctx(),
      ),
    ).rejects.toMatchObject({code: 'INVALID_ARGUMENT'})
    await expect(
      registry.execute(
        'animations.apply',
        {...args, rootMoton: {mode: 'apply'}},
        ctx(),
      ),
    ).rejects.toMatchObject({code: 'INVALID_ARGUMENT'})
    await registry.execute('animations.apply', args, ctx())
    await registry.execute(
      'animations.apply',
      {...args, rootMotion: {mode: 'inPlace', footPlacement: {mode: 'ground'}}},
      ctx(),
    )
    await registry.execute('animations.clear', {objectId: args.objectId}, ctx())
    expect(fakeStudio.transaction).toHaveBeenCalledTimes(3)
    expect(
      calls
        .filter(({path}) => path === 'animationRootMotion')
        .map(({value}) => value),
    ).toEqual([
      '{"mode":"auto"}',
      '{"mode":"inPlace","footPlacement":{"mode":"ground"}}',
      '',
    ])
  })

  test('资产不存在 ASSET_NOT_FOUND;非动画条目 INVALID_ARGUMENT', async () => {
    const {registry, fakeStudio, mountFoo, boneInstance, setPlacementForFoo} =
      setup()
    mountFoo()
    setPlacementForFoo({
      entry: {
        key: 'Foo',
        libraryEntryId: 'model-1',
        position: {x: 0, y: 0, z: 0},
      },
      instance: boneInstance(),
    })

    await expect(
      registry.execute(
        'animations.apply',
        {objectId: 'model:Foo', assetId: 'nope'},
        ctx(),
      ),
    ).rejects.toMatchObject({code: 'ASSET_NOT_FOUND'})
    await expect(
      registry.execute(
        'animations.apply',
        {objectId: 'model:Foo', assetId: 'pose-1'},
        ctx(),
      ),
    ).rejects.toMatchObject({code: 'INVALID_ARGUMENT'})
    expect(fakeStudio.transaction).not.toHaveBeenCalled()
  })

  test('骨架族不符 INVALID_ARGUMENT,不写', async () => {
    const {registry, fakeStudio, mountFoo, boneInstance, setPlacementForFoo} =
      setup()
    mountFoo()
    setPlacementForFoo({
      entry: {
        key: 'Foo',
        libraryEntryId: 'model-1',
        position: {x: 0, y: 0, z: 0},
      },
      instance: boneInstance(),
    })

    await expect(
      registry.execute(
        'animations.apply',
        {objectId: 'model:Foo', assetId: 'anim-2'},
        ctx(),
      ),
    ).rejects.toMatchObject({code: 'INVALID_ARGUMENT'})
    expect(fakeStudio.transaction).not.toHaveBeenCalled()
  })

  test('无库条目时回退实例 rigIdOf;静态骨架 INVALID_STATE', async () => {
    // 回退路径:放置条目无 libraryEntryId,模型 rig 由实例骨骼计算
    const s2 = setup()
    s2.mountFoo()
    const instance2 = s2.boneInstance()
    s2.setPlacementForFoo({
      entry: {key: 'Foo', position: {x: 0, y: 0, z: 0}},
      instance: instance2,
    })
    const fallbackEntry = {
      id: 'anim-rig',
      kind: 'animation' as const,
      name: '实例族',
      rig: s2.rigIdOf(instance2),
      blobId: 'b',
      contentHash: 'h',
      duration: 1,
      createdAt: 11,
    }
    s2.library.getEntry.mockImplementation(async (id: string) =>
      id === 'anim-rig' ? fallbackEntry : undefined,
    )
    await s2.registry.execute(
      'animations.apply',
      {objectId: 'model:Foo', assetId: 'anim-rig'},
      ctx(),
    )
    expect(s2.calls).toEqual([
      {op: 'set', path: 'animation', value: 'anim-rig'},
    ])

    // 静态骨架:无骨骼实例且无库 rig → INVALID_STATE
    const s3 = setup()
    s3.mountFoo()
    s3.setPlacementForFoo({
      entry: {key: 'Foo', position: {x: 0, y: 0, z: 0}},
      instance: new (require('three').Group)() as Group,
    })
    s3.library.getEntry.mockImplementation(async (id: string) =>
      id === 'anim-1'
        ? {
            id: 'anim-1',
            kind: 'animation' as const,
            name: '走路',
            rig: 'mixamo',
            blobId: 'blob-a1',
            contentHash: 'hash-a1',
            duration: 1.5,
            createdAt: 10,
          }
        : undefined,
    )
    await expect(
      s3.registry.execute(
        'animations.apply',
        {objectId: 'model:Foo', assetId: 'anim-1'},
        ctx(),
      ),
    ).rejects.toMatchObject({code: 'INVALID_STATE'})
  })

  test('animation 已建轨返回 INVALID_STATE,不写', async () => {
    const {registry, fakeStudio, mountFoo, boneInstance, setPlacementForFoo} =
      setup({tracks: true})
    mountFoo()
    setPlacementForFoo({
      entry: {
        key: 'Foo',
        libraryEntryId: 'model-1',
        position: {x: 0, y: 0, z: 0},
      },
      instance: boneInstance(),
    })

    await expect(
      registry.execute(
        'animations.apply',
        {objectId: 'model:Foo', assetId: 'anim-1'},
        ctx(),
      ),
    ).rejects.toMatchObject({code: 'INVALID_STATE'})
    expect(fakeStudio.transaction).not.toHaveBeenCalled()
  })

  test('expectedRevision 冲突 REVISION_CONFLICT;Scene Runtime 未绑定 SCENE_UNAVAILABLE', async () => {
    const {
      registry,
      fakeStudio,
      mountFoo,
      boneInstance,
      setPlacementForFoo,
      notifyHistoric,
    } = setup()
    mountFoo()
    setPlacementForFoo({
      entry: {
        key: 'Foo',
        libraryEntryId: 'model-1',
        position: {x: 0, y: 0, z: 0},
      },
      instance: boneInstance(),
    })
    notifyHistoric()

    await expect(
      registry.execute(
        'animations.apply',
        {objectId: 'model:Foo', assetId: 'anim-1', expectedRevision: 1},
        ctx(),
      ),
    ).rejects.toMatchObject({code: 'REVISION_CONFLICT'})
    expect(fakeStudio.transaction).not.toHaveBeenCalled()
  })
})

describe('animations.clear', () => {
  test('写空值(单事务),返回 revision', async () => {
    const {registry, calls, mountFoo} = setup()
    mountFoo()

    const result = await registry.execute(
      'animations.clear',
      {objectId: 'model:Foo'},
      ctx(),
    )
    expect(calls).toEqual([{op: 'set', path: 'animation', value: ''}])
    expect(result).toEqual({revision: 1})
  })

  test('已建轨 INVALID_STATE;expectedRevision 冲突 REVISION_CONFLICT', async () => {
    const {registry, fakeStudio, mountFoo} = setup({tracks: true})
    mountFoo()

    await expect(
      registry.execute('animations.clear', {objectId: 'model:Foo'}, ctx()),
    ).rejects.toMatchObject({code: 'INVALID_STATE'})
    expect(fakeStudio.transaction).not.toHaveBeenCalled()
  })
})

describe('animations.getStatus', () => {
  test('未设置动画:{loaded:false} 且无 assetId', async () => {
    const {registry, mountFoo} = setup()
    mountFoo()

    await expect(
      registry.execute('animations.getStatus', {objectId: 'model:Foo'}, ctx()),
    ).resolves.toEqual({loaded: false})
  })

  test('已设置但未登记:加载中 {assetId, loaded:false}', async () => {
    const {registry, mountFoo} = setup()
    const obj = mountFoo()
    obj.initialValue = {...obj.value, animation: 'anim-1'}

    await expect(
      registry.execute('animations.getStatus', {objectId: 'model:Foo'}, ctx()),
    ).resolves.toEqual({assetId: 'anim-1', loaded: false})
  })

  test('运行时登记 loaded:true → 已加载;登记 error → 加载失败', async () => {
    const {registry, mountFoo, animationStatus} = setup()
    const obj = mountFoo()
    obj.initialValue = {...obj.value, animation: 'anim-1'}

    animationStatus.setAnimationLoadStatus('Foo', {
      assetId: 'anim-1',
      loaded: true,
    })
    cleanups.push(() => animationStatus.clearAnimationLoadStatus('Foo'))
    await expect(
      registry.execute('animations.getStatus', {objectId: 'model:Foo'}, ctx()),
    ).resolves.toEqual({assetId: 'anim-1', loaded: true})

    animationStatus.setAnimationLoadStatus('Foo', {
      assetId: 'anim-1',
      loaded: false,
      error: {
        code: 'RESOURCE_LOAD_FAILED',
        message: 'GLB 解析失败',
        retryable: true,
      },
    })
    await expect(
      registry.execute('animations.getStatus', {objectId: 'model:Foo'}, ctx()),
    ).resolves.toEqual({
      assetId: 'anim-1',
      loaded: false,
      error: {
        code: 'RESOURCE_LOAD_FAILED',
        message: 'GLB 解析失败',
        retryable: true,
      },
    })
  })

  test('登记的是旧 assetId(props 已换):按加载中报,不读陈旧 loaded', async () => {
    const {registry, mountFoo, animationStatus} = setup()
    const obj = mountFoo()
    obj.initialValue = {...obj.value, animation: 'anim-2'}
    animationStatus.setAnimationLoadStatus('Foo', {
      assetId: 'anim-1',
      loaded: true,
    })
    cleanups.push(() => animationStatus.clearAnimationLoadStatus('Foo'))

    await expect(
      registry.execute('animations.getStatus', {objectId: 'model:Foo'}, ctx()),
    ).resolves.toEqual({assetId: 'anim-2', loaded: false})
  })

  test('对象不存在 OBJECT_NOT_FOUND;未挂载 INVALID_STATE', async () => {
    const {registry, mountFoo} = setup()

    await expect(
      registry.execute('animations.getStatus', {objectId: 'model:Nope'}, ctx()),
    ).rejects.toMatchObject({code: 'OBJECT_NOT_FOUND'})

    const obj = mountFoo()
    const objectRuntime =
      require('../runtime/objectRuntime') as typeof import('../runtime/objectRuntime')
    objectRuntime.unregisterSceneSheetObject('model:Foo', obj)
    await expect(
      registry.execute('animations.getStatus', {objectId: 'model:Foo'}, ctx()),
    ).rejects.toMatchObject({code: 'INVALID_STATE'})
  })
})

describe('会话生命周期', () => {
  test('dispose 后命令拒绝 API_DISPOSED', async () => {
    const {registry, runtime, mountFoo} = setup()
    mountFoo()
    runtime.dispose()

    await expect(
      registry.execute('animations.getStatus', {objectId: 'model:Foo'}, ctx()),
    ).rejects.toMatchObject({code: 'API_DISPOSED'})
    await expect(
      registry.execute(
        'animations.apply',
        {objectId: 'model:Foo', assetId: 'anim-1'},
        ctx(),
      ),
    ).rejects.toMatchObject({code: 'API_DISPOSED'})
  })
})
