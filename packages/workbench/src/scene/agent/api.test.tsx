/*
 * @jest-environment jsdom
 */
/**
 * 公开 JS API 门面与启动生命周期(2026-10-19,Task 15,spec §7):
 *
 * suite 1 命名空间转发:fake runtime + stub registry,遍历 spec §9 全部
 *   75 条命令对应的门面方法,断言转发到同名命令、参数原样透传(同引用)、
 *   返回原始领域结果(绝不包装 {ok,result}),错误以 AgentApiError 原样抛出;
 *   另用真实 registerAllAgentCommands 断言注册清单与 spec 命令面一致、
 *   门面映射与注册表零漂移。
 * suite 2 ready/dispose/remount:handlers 未绑定不 ready;绑定后 resolve;
 *   dispose 拒绝 pending ready/在途调用/placement·camera·anchor waiter,
 *   在途任务硬取消;解绑使代次就绪失效(旧 unsettled ready 以
 *   API_NOT_READY 拒绝不悬挂),重绑产出新代次;会话拆解后重激活可重新
 *   ready,旧代次 promise 不写入新 runtime。
 * suite 3 公开导出与全局暴露:useWorkbench 首帧与后续 render 返回同一
 *   api(模块级单例);window.__workbenchApi 仅在 agent.exposeGlobal:true
 *   且场景 ready 后出现,dispose 时删除;WorkbenchFlows 八方法签名不变、
 *   onFlows 只触发一次、卸载不错误调用新 host;WorkbenchViewport 生产绑定全量
 *   Scene Runtime handlers,且 createCamera 不自动设活动相机(Task 10
 *   决策:create/setActive 是两条显式命令)。
 *
 * mock 手法同 WorkbenchViewport.test.tsx / session.test.tsx:jest-esbuild 不提升
 * jest.mock,doMock 先行登记 + 运行时 require;核心替身盒在两文件基础上合并
 * (bootstrap 需要 default.init/getWorkbench/initState/privateAPIs,组件渲染
 * 需要 getWorkbenchSync/val 与 Canvas 替身)。
 */
import React from 'react'
import {act} from 'react-dom/test-utils'
import ReactDOM from 'react-dom/client'
import type {WorkbenchConfig, WorkbenchHandle} from '../config'
import type {WorkbenchFlows} from '../hostFlows'
import type {AgentRuntime} from './runtime'
import type {WorkbenchApi} from './api'
import {AgentApiError} from './errors'
;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true
;(URL as any).createObjectURL = jest.fn(() => 'blob:mock-url')
;(URL as any).revokeObjectURL = jest.fn()
// viewportLayout 的 effect 用 ResizeObserver(jsdom 无此 API),补空实现
;(globalThis as any).ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
}

// ── core 替身盒(bootstrap + 组件渲染两套需求合并) ─────────────
const initSpy = jest.fn(async (_opts?: unknown) => {})
const fakeSheet = {
  object: () => ({value: {layout: ''}, onValuesChange: () => () => {}}),
  address: {projectId: 'proj-x', sheetId: 'Scene', sheetInstanceId: 'default'},
  sequence: {pointer: {playing: {}}},
}
const getProjectSpy = jest.fn((name?: string, _opts?: unknown) => ({
  address: {projectId: name ?? 'Space'},
  sheet: () => fakeSheet,
}))
const uiBox = {
  bindWorkspace: jest.fn(() => jest.fn()),
  isHidden: false,
  hide: jest.fn(() => {
    uiBox.isHidden = true
  }),
  restore: jest.fn(() => {
    uiBox.isHidden = false
  }),
  setLeftStripHidden: jest.fn(),
}
const studioBox = {ui: uiBox, initialized: Promise.resolve()}
const unsubSpy = jest.fn()
const onChangeSpy = jest.fn((_pointer: unknown, _cb: unknown) => unsubSpy)
/** 模拟 core 的 initState:init 首次调用翻转(与真 core 行为一致) */
const initStateBox: {
  called: boolean
  optsDeferred: {promise: Promise<unknown>}
} = {
  called: false,
  optsDeferred: {promise: new Promise(() => {})},
}
initSpy.mockImplementation(async (opts?: unknown) => {
  if (!initStateBox.called) {
    initStateBox.called = true
    initStateBox.optsDeferred = {promise: Promise.resolve(opts)}
  }
})

jest.doMock('@dreamerbird/core', () => {
  const actual = jest.requireActual('@dreamerbird/core')
  return {
    ...actual,
    __esModule: true,
    // default 与 named 双写:esbuild 互操作在无 __esModule 标记时会把整个
    // 模块命名空间当作 default,theatre.init 会落到 actual 的真 init 上
    // (实测栈:core/src/index.ts:51 optsDeferred.resolve 不是函数)
    init: initSpy,
    default: {init: initSpy},
    getProject: getProjectSpy,
    getWorkbench: () => studioBox,
    getWorkbenchSync: () => undefined,
    onChange: onChangeSpy,
    val: (x: unknown) => x,
  }
})
jest.doMock('@dreamerbird/core/initState', () => ({
  __esModule: true,
  initState: initStateBox,
}))
// getObject 探测恒 undefined = 注册表均未创建(scene.getSnapshot 端到端
// 据此拿到空清单);historic 指针供 bootstrap 的 revision/state 订阅
jest.doMock('@dreamerbird/core/privateAPIs', () => ({
  __esModule: true,
  privateAPI: () => ({
    pointers: {historic: {}},
    getObject: () => undefined,
  }),
}))
jest.doMock('@dreamerbird/workbench/registration', () => ({
  registerStudio: jest.fn(),
  __esModule: true,
}))
jest.doMock('../../runtime', () => ({
  ...jest.requireActual('../../runtime'),
  getWorkbench: () => ({
    ...studioBox,
    _store: {subscribeToProjectState: () => unsubSpy},
  }),
}))
jest.doMock('@dreamerbird/workbench/propEditors/customPropEditors', () => ({
  __esModule: true,
  registerCustomPropEditor: jest.fn(),
  unregisterCustomPropEditor: jest.fn(),
}))
jest.doMock('../poseMode/PosePropEditor', () => ({
  __esModule: true,
  default: () => null,
  DefaultPosePropEditor: () => null,
  ScenePosePropEditor: () => null,
}))
jest.doMock('../gesturePropsEditor', () => ({
  __esModule: true,
  GesturePropEditorLeft: () => null,
  GesturePropEditorRight: () => null,
}))
jest.doMock('@dreamerbird/react', () => ({
  __esModule: true,
  usePrism: (fn: () => unknown) => fn(),
  useVal: () => undefined,
}))
// Canvas 替身:丢弃子树(Canvas 内组件不进 jsdom);断言全在 Canvas 外
jest.doMock('@react-three/fiber', () => ({
  __esModule: true,
  Canvas: () => React.createElement('div', {'data-testid': 'canvas-fake'}),
  useFrame: () => {},
  useThree: () => ({}),
}))
jest.doMock('../TopToolbar', () => ({
  __esModule: true,
  TopToolbar: () => null,
}))
jest.doMock('../scene.glb?url', () => 'scene.glb')
jest.doMock('three/examples/jsm/environments/RoomEnvironment.js', () => ({
  RoomEnvironment: class RoomEnvironment {},
}))
const noop = () => {}
const noopComponent = () => null
jest.doMock('../PlacementManager', () => ({
  __esModule: true,
  PlacementRig: noopComponent,
  PlacementRigErrorBoundary: class extends React.Component<{
    children?: React.ReactNode
  }> {
    render() {
      return this.props.children
    }
  },
  PlacedModels: noopComponent,
  SelectionGizmo: noopComponent,
  deletePlacement: noop,
  getPlacementEntryForObject: () => undefined,
  getPlacementInstanceForObject: () => undefined,
  isSelectSuppressed: () => false,
  readPlacementEntries: () => [],
  readPlacementPositions: () => [],
  useGizmoMode: () => ['translate', noop],
  usePlacementController: () => ({
    placing: null,
    getPlacing: () => null,
    pendingEntries: [],
    startPlacingFromLibrary: async () => {},
    // 与生产形状一致:Agent createModel handler 的 {key, persisted} 契约
    placeLibraryEntryAt: () => ({key: 'm1', persisted: Promise.resolve()}),
    placePrimitiveAt: () => ({key: 'box', persisted: Promise.resolve()}),
    cancelPlacing: noop,
    confirmPlacing: noop,
    clearPending: noop,
  }),
  usePlacementSurface: noop,
  useSelectionGizmoTarget: noop,
}))
// 相机清单可变:cam-new 预先在清单里——若 createCamera 绑定自动设活动,
// 活动推导会解析到 cam-new(决策断言据此可区分两种行为)
const cameraList: Array<{cameraKey: string}> = [
  {cameraKey: 'cam-1'},
  {cameraKey: 'cam-new'},
]
const addCameraToRegistrySpy = jest.fn()
jest.doMock('../cameraRegistry', () => ({
  __esModule: true,
  addCameraToRegistry: (...args: unknown[]) => addCameraToRegistrySpy(...args),
  cameraDisplayName: (key: string) => key,
  getCamerasRegistry: () => ({}),
  nextCameraEntry: () => ({cameraKey: 'cam-new'}),
  readCameraEntries: () => [],
  removeCamera: noop,
  // 与真实现同语义:活动 key 在清单里取之,否则顺位第一台,空清单 null
  resolveActiveCamera: (
    cameras: Array<{cameraKey: string}>,
    key: string | null,
  ) => cameras.find((e) => e.cameraKey === key) ?? cameras[0] ?? null,
  useCamerasList: () => cameraList,
}))
jest.doMock('../anchorsRegistry', () => ({
  __esModule: true,
  addAnchorToRegistry: noop,
  nextAnchorKey: () => 'Anchor 1',
  removeAnchor: noop,
  useAnchorsList: () => [],
}))
jest.doMock('../pathRegistry', () => ({
  __esModule: true,
  addPathToRegistry: noop,
  nextPathEntry: () => ({pathKey: 'path-1'}),
  readPathEntries: () => [],
  getPathsRegistry: () => ({}),
  removePathFromRegistry: noop,
  usePathsList: () => [],
}))
jest.doMock('../CameraPath', () => ({
  __esModule: true,
  addPathPoint: noop,
  CameraPath: noopComponent,
  deletePathPoint: () => false,
  getPathMeta: () => null,
  pathExists: () => false,
  POS_PATH_KEY: 'Pos Path',
  readPathPoints: () => [],
  samplePathPoint: () => false,
  usePathExists: () => false,
}))
jest.doMock('../poseMode/poseSession', () => ({
  __esModule: true,
  enterPoseSession: noop,
  getPoseSession: () => null,
  isModelDoubleClick: () => false,
  onPoseSessionChange: () => () => {},
  poseHitTest: () => false,
  requestPoseExit: noop,
  usePoseSessionKey: () => null,
  useFullbodyAvailable: () => false,
}))
jest.doMock('../videoExport/sinks', () => ({
  __esModule: true,
  listSinks: () => [],
}))

jest.doMock('../sceneOutline', () => ({
  ...jest.requireActual('../sceneOutline'),
  bindSceneOutline: () => () => {},
}))

const {createWorkbenchApi} = require('./api') as typeof import('./api')
const {createAgentRuntime} = require('./runtime') as typeof import('./runtime')
const {AgentCommandRegistry} =
  require('./registry') as typeof import('./registry')
const {registerAllAgentCommands} =
  require('./registerCommands') as typeof import('./registerCommands')
const {createPlacementWaiter} =
  require('./runtime/placementLifecycle') as typeof import('./runtime/placementLifecycle')
const {createCameraWaiter, createAnchorWaiter} =
  require('./runtime/cameraLifecycle') as typeof import('./runtime/cameraLifecycle')
const {useWorkbench} =
  require('../useWorkbench') as typeof import('../useWorkbench')
const {WorkbenchViewport} =
  require('../WorkbenchViewport') as typeof import('../WorkbenchViewport')
const {getHostFlowsHandle} =
  require('../hostFlows') as typeof import('../hostFlows')
const apiInternals = require('./api') as typeof import('./api')

/** spec §9 命令面:facade 路径 → 命令名(poses.session/paths.session 为嵌套命名空间) */
const FACADE_COMMANDS: ReadonlyArray<{
  path: string
  command: string
  args?: unknown
}> = [
  {
    path: 'motion.autoKey',
    command: 'motion.autoKey',
    args: {objectId: 'model:M'},
  },
  {
    path: 'motion.pending',
    command: 'motion.pending',
    args: {objectId: 'model:M'},
  },
  {
    path: 'motion.status',
    command: 'motion.status',
    args: {objectId: 'model:M'},
  },
  {
    path: 'motion.contact',
    command: 'motion.contact',
    args: {objectId: 'model:M'},
  },
  {
    path: 'motion.contacts',
    command: 'motion.contacts',
    args: {objectId: 'model:M'},
  },
  {path: 'motion.bake', command: 'motion.bake', args: {objectId: 'model:M'}},
  {path: 'motion.align', command: 'motion.align', args: {objectId: 'model:M'}},
  {
    path: 'motion.trajectory',
    command: 'motion.trajectory',
    args: {objectId: 'model:M'},
  },
  {
    path: 'motion.pathDisplay',
    command: 'motion.pathDisplay',
    args: {objectId: 'model:M'},
  },
  {
    path: 'motion.movePoint',
    command: 'motion.movePoint',
    args: {objectId: 'model:M'},
  },
  {
    path: 'motion.refine',
    command: 'motion.refine',
    args: {objectId: 'model:M'},
  },
  {path: 'context.inspect', command: 'context.inspect'},
  {path: 'scene.getSnapshot', command: 'scene.getSnapshot'},
  {
    path: 'keyframes.setCurve',
    command: 'keyframes.setCurve',
    args: {
      objectId: 'model:M',
      propPath: ['position', 'x'],
      from: 0,
      to: 1,
      curve: 'hold',
    },
  },
  {
    path: 'keyframes.inspect',
    command: 'keyframes.inspect',
    args: {objectId: 'model:M', propPath: ['position', 'x']},
  },
  {
    path: 'animationStrips.unpackTransform',
    command: 'animationStrips.unpackTransform',
    args: {objectId: 'model:M', stripId: 'strip'},
  },
  {
    path: 'animationStrips.packTransform',
    command: 'animationStrips.packTransform',
    args: {objectId: 'model:M'},
  },
  {path: 'view.setWorkspace', command: 'view.setWorkspace', args: {snap: true}},
  {path: 'view.getWorkspace', command: 'view.getWorkspace'},
  {
    path: 'selection.box',
    command: 'selection.box',
    args: {x: 0, y: 0, width: 1, height: 1},
  },
  {path: 'selection.pick', command: 'selection.pick', args: {x: 0.5, y: 0.5}},
  {
    path: 'selection.selectObjects',
    command: 'selection.selectObjects',
    args: {objectIds: ['model:M']},
  },
  {
    path: 'geometry.measureSeatContact',
    command: 'geometry.measureSeatContact',
    args: {characterId: 'model:Person', seatId: 'model:Chair'},
  },
  {
    path: 'animationStrips.list',
    command: 'animationStrips.list',
    args: {objectId: 'model:M'},
  },
  {
    path: 'animationStrips.createTrack',
    command: 'animationStrips.createTrack',
    args: {objectId: 'model:M', kind: 'bone'},
  },
  {
    path: 'animationStrips.removeTrack',
    command: 'animationStrips.removeTrack',
    args: {objectId: 'model:M', trackId: 'track'},
  },
  {
    path: 'animationStrips.insert',
    command: 'animationStrips.insert',
    args: {
      objectId: 'model:M',
      trackId: 'track',
      assetId: 'clip',
      startMs: 100,
      sourceInMs: 0,
      sourceOutMs: 500,
    },
  },
  {
    path: 'animationStrips.inspectRootMotion',
    command: 'animationStrips.inspectRootMotion',
    args: {objectId: 'model:M', stripId: 'strip', timeMs: 100},
  },
  {
    path: 'animationStrips.setTrackBlend',
    command: 'animationStrips.setTrackBlend',
    args: {objectId: 'model:M', trackId: 'track', solo: true},
  },
  {
    path: 'animationStrips.setStripBlend',
    command: 'animationStrips.setStripBlend',
    args: {objectId: 'model:M', stripId: 'strip', blendInMs: 100},
  },
  {
    path: 'animationStrips.setRootMotion',
    command: 'animationStrips.setRootMotion',
    args: {objectId: 'model:M', stripId: 'strip', rootMotion: {mode: 'apply'}},
  },
  {
    path: 'animationStrips.updateTiming',
    command: 'animationStrips.updateTiming',
    args: {
      objectId: 'model:M',
      stripId: 'strip',
      startMs: 200,
      sourceInMs: 10,
      sourceOutMs: 400,
    },
  },
  {
    path: 'animationStrips.moveToTrack',
    command: 'animationStrips.moveToTrack',
    args: {objectId: 'model:M', stripId: 'strip', trackId: 'track'},
  },
  {
    path: 'animationStrips.remove',
    command: 'animationStrips.remove',
    args: {objectId: 'model:M', stripId: 'strip'},
  },
  {
    path: 'actions.get',
    command: 'actions.get',
    args: {
      objectId: 'model:M',
      stripId: 'strip',
      channel: {kind: 'scale'},
      timeMs: 0,
    },
  },
  {
    path: 'actions.setKeyframe',
    command: 'actions.setKeyframe',
    args: {
      objectId: 'model:M',
      stripId: 'strip',
      channel: {kind: 'scale'},
      timeMs: 0,
      value: {x: 1, y: 1, z: 1},
    },
  },
  {
    path: 'actions.duplicateKeyframe',
    command: 'actions.duplicateKeyframe',
    args: {
      objectId: 'model:M',
      stripId: 'strip',
      channel: {kind: 'scale'},
      timeMs: 0,
      toTimeMs: 10,
    },
  },
  {
    path: 'actions.setInterpolation',
    command: 'actions.setInterpolation',
    args: {
      objectId: 'model:M',
      stripId: 'strip',
      channel: {kind: 'scale'},
      timeMs: 0,
      interpolation: 'hold',
    },
  },
  {
    path: 'actions.moveKeyframe',
    command: 'actions.moveKeyframe',
    args: {
      objectId: 'model:M',
      stripId: 'strip',
      channel: {kind: 'scale'},
      timeMs: 0,
      toTimeMs: 10,
    },
  },
  {
    path: 'actions.deleteKeyframe',
    command: 'actions.deleteKeyframe',
    args: {
      objectId: 'model:M',
      stripId: 'strip',
      channel: {kind: 'scale'},
      timeMs: 0,
    },
  },
  {
    path: 'actions.moveKeyframes',
    command: 'actions.moveKeyframes',
    args: {
      objectId: 'model:M',
      stripId: 'strip',
      keys: [{channel: {kind: 'scale'}, timeMs: 0}],
      deltaMs: 10,
    },
  },
  {
    path: 'actions.duplicateKeyframes',
    command: 'actions.duplicateKeyframes',
    args: {
      objectId: 'model:M',
      stripId: 'strip',
      keys: [{channel: {kind: 'scale'}, timeMs: 0}],
      deltaMs: 10,
    },
  },
  {
    path: 'actions.scaleKeyframes',
    command: 'actions.scaleKeyframes',
    args: {
      objectId: 'model:M',
      stripId: 'strip',
      keys: [{channel: {kind: 'scale'}, timeMs: 0}],
      factor: 2,
      pivotMs: 10,
    },
  },
  {
    path: 'actions.copyKeyframes',
    command: 'actions.copyKeyframes',
    args: {
      objectId: 'model:M',
      stripId: 'strip',
      keys: [{channel: {kind: 'scale'}, timeMs: 0}],
      toTimeMs: 10,
    },
  },
  {
    path: 'actions.deleteKeyframes',
    command: 'actions.deleteKeyframes',
    args: {
      objectId: 'model:M',
      stripId: 'strip',
      keys: [{channel: {kind: 'scale'}, timeMs: 0}],
    },
  },
  {
    path: 'actions.setKeyComponent',
    command: 'actions.setKeyComponent',
    args: {
      objectId: 'model:M',
      stripId: 'strip',
      channel: {kind: 'scale'},
      timeMs: 0,
      component: 'scale.x',
      value: 2,
    },
  },
  {
    path: 'actions.setComponentCurve',
    command: 'actions.setComponentCurve',
    args: {
      objectId: 'model:M',
      stripId: 'strip',
      channel: {kind: 'scale'},
      timeMs: 0,
      component: 'scale.x',
      curve: null,
    },
  },
  {
    path: 'characterPaths.get',
    command: 'characterPaths.get',
    args: {objectId: 'model:M'},
  },
  {
    path: 'characterPaths.bind',
    command: 'characterPaths.bind',
    args: {objectId: 'model:M', pathId: 'path:P', orient: true},
  },
  {
    path: 'characterPaths.unbind',
    command: 'characterPaths.unbind',
    args: {objectId: 'model:M'},
  },
  {
    path: 'characterPathClips.list',
    command: 'characterPathClips.list',
    args: {objectId: 'model:M'},
  },
  {
    path: 'characterPathClips.insert',
    command: 'characterPathClips.insert',
    args: {objectId: 'model:M', pathId: 'path:P', startMs: 0, durationMs: 1000},
  },
  {
    path: 'characterPathClips.update',
    command: 'characterPathClips.update',
    args: {objectId: 'model:M', clipId: 'clip', orient: null},
  },
  {
    path: 'characterPathClips.remove',
    command: 'characterPathClips.remove',
    args: {objectId: 'model:M', clipId: 'clip'},
  },
  {path: 'poses.session.getSettings', command: 'poses.session.getSettings'},
  {
    path: 'poses.session.setSettings',
    command: 'poses.session.setSettings',
    args: {mode: 'local', limits: true},
  },
  {path: 'poses.session.listFkJoints', command: 'poses.session.listFkJoints'},
  {
    path: 'poses.session.setFkRotation',
    command: 'poses.session.setFkRotation',
    args: {jointId: 'armL', quaternion: {x: 0, y: 0, z: 0, w: 1}},
  },
  {
    path: 'poses.session.mirror',
    command: 'poses.session.mirror',
    args: {direction: 'swap'},
  },
  {path: 'poses.session.listIkPoints', command: 'poses.session.listIkPoints'},
  {
    path: 'poses.session.setIkTarget',
    command: 'poses.session.setIkTarget',
    args: {pointId: 'armL', position: {x: 0, y: 1, z: 2}},
  },
  {path: 'view.getRendering', command: 'view.getRendering'},
  {
    path: 'view.setRendering',
    command: 'view.setRendering',
    args: {
      mode: 'line',
      castShadow: true,
      shadingPreset: 'medium',
      characterNamesVisible: true,
    },
  },
  {path: 'selection.get', command: 'selection.get'},
  {
    path: 'selection.selectObject',
    command: 'selection.selectObject',
    args: {objectId: 'model:Y Bot'},
  },
  {path: 'selection.clear', command: 'selection.clear'},
  {path: 'objects.list', command: 'objects.list'},
  {path: 'objects.get', command: 'objects.get', args: {objectId: 'model:M'}},
  {
    path: 'objects.update',
    command: 'objects.update',
    args: {objectId: 'model:M', props: {position: {x: 1, y: 0, z: 0}}},
  },
  {
    path: 'objects.delete',
    command: 'objects.delete',
    args: {objectId: 'model:M'},
  },
  {
    path: 'objects.rename',
    command: 'objects.rename',
    args: {objectId: 'model:M', name: 'Aisle'},
  },
  {path: 'collections.list', command: 'collections.list'},
  {
    path: 'collections.create',
    command: 'collections.create',
    args: {name: 'Row', objectIds: ['model:M', 'model:N']},
  },
  {
    path: 'collections.update',
    command: 'collections.update',
    args: {id: 'row', name: 'Front row'},
  },
  {
    path: 'collections.delete',
    command: 'collections.delete',
    args: {id: 'row'},
  },
  {
    path: 'collections.transform',
    command: 'collections.transform',
    args: {id: 'row', translation: {x: 1, y: 0, z: 0}},
  },
  {
    path: 'models.create',
    command: 'models.create',
    args: {assetId: 'asset-1', position: {x: 0, y: 0, z: 0}},
  },
  {
    path: 'models.retry',
    command: 'models.retry',
    args: {objectId: 'model:M'},
  },
  {
    path: 'models.replace',
    command: 'models.replace',
    args: {objectId: 'model:M', assetId: 'asset-2'},
  },
  {
    path: 'primitives.create',
    command: 'primitives.create',
    args: {kind: 'box', position: {x: 0, y: 0, z: 0}},
  },
  {path: 'pipe.validate', command: 'pipe.validate', args: {script: 'play()'}},
  {path: 'pipe.execute', command: 'pipe.execute', args: {script: 'play()'}},
  {
    path: 'spatial.query',
    command: 'spatial.query',
    args: {operation: 'bounds', input: {objectId: 'model:M'}},
  },
  {
    path: 'spatial.solve',
    command: 'spatial.solve',
    args: {operation: 'dropToGround', input: {objectId: 'model:M'}},
  },
  {
    path: 'spatial.apply',
    command: 'spatial.apply',
    args: {proposal: {}, expectedRevision: 1},
  },
  {path: 'spatial.commit', command: 'spatial.commit'},
  {path: 'spatial.cancel', command: 'spatial.cancel'},
  {path: 'spatial.recover', command: 'spatial.recover'},
  {path: 'modeling.capabilities', command: 'modeling.capabilities'},
  {
    path: 'modeling.create',
    command: 'modeling.create',
    args: {
      base: {id: 'box', kind: 'box', size: [1, 1, 1], anchor: 'bottomCenter'},
    },
  },
  {
    path: 'modeling.inspect',
    command: 'modeling.inspect',
    args: {objectId: 'model:M'},
  },
  {
    path: 'modeling.features',
    command: 'modeling.features',
    args: {objectId: 'model:M', query: {kind: 'edge', role: 'front'}},
  },
  {
    path: 'modeling.preflight',
    command: 'modeling.preflight',
    args: {
      objectId: 'model:M',
      expectedRevision: 1,
      expectedInputHash: 'hash',
      ops: [{op: 'setParam', id: 'box', field: 'width', value: 2}],
    },
  },
  {
    path: 'modeling.apply',
    command: 'modeling.apply',
    args: {
      objectId: 'model:M',
      expectedRevision: 1,
      expectedInputHash: 'hash',
      ops: [{op: 'setParam', id: 'box', field: 'width', value: 2}],
    },
  },
  {
    path: 'modeling.applyMulti',
    command: 'modeling.applyMulti',
    args: {
      expectedRevision: 2,
      targets: ['model:1', 'model:2'].map((objectId) => ({
        objectId,
        expectedInputHash: 'hash',
        expectedGeneration: 0,
        ops: [{op: 'bevel', edges: [4], amount: 0.1}],
      })),
    },
  },
  {
    path: 'modeling.bakeAsset',
    command: 'modeling.bakeAsset',
    args: {objectId: 'model:M', name: 'Wall', frame: 0},
  },
  {
    path: 'materials.list',
    command: 'materials.list',
    args: {objectId: 'model:M'},
  },
  {
    path: 'materials.update',
    command: 'materials.update',
    args: {
      objectId: 'model:M',
      slotId: 'root:0',
      values: {roughness: 0.5},
    },
  },
  {path: 'assets.list', command: 'assets.list'},
  {path: 'assets.get', command: 'assets.get', args: {assetId: 'asset-1'}},
  {
    path: 'assets.importModel',
    command: 'assets.importModel',
    args: {file: {name: 'm.glb'}},
  },
  {
    path: 'assets.importModels',
    command: 'assets.importModels',
    args: {files: [{name: 'm.gltf'}, {name: 'm.bin'}]},
  },
  {
    path: 'assets.saveModel',
    command: 'assets.saveModel',
    args: {
      name: 'Triangle',
      meshes: [{positions: [0, 0, 0, 1, 0, 0, 0, 0, 1]}],
    },
  },
  {
    path: 'assets.rename',
    command: 'assets.rename',
    args: {assetId: 'asset-1', name: '新名字'},
  },
  {path: 'assets.delete', command: 'assets.delete', args: {assetId: 'asset-1'}},
  {
    path: 'poses.apply',
    command: 'poses.apply',
    args: {objectId: 'model:M', assetId: 'pose-1'},
  },
  {
    path: 'poses.applyCustom',
    command: 'poses.applyCustom',
    args: {objectId: 'model:M', bones: {}},
  },
  {path: 'poses.clear', command: 'poses.clear', args: {objectId: 'model:M'}},
  {
    path: 'poses.saveCurrent',
    command: 'poses.saveCurrent',
    args: {objectId: 'model:M', name: 'p'},
  },
  {
    path: 'poses.setGesture',
    command: 'poses.setGesture',
    args: {objectId: 'model:M', side: 'left', assetId: null},
  },
  {
    path: 'poses.session.start',
    command: 'poses.session.start',
    args: {objectId: 'model:M'},
  },
  {path: 'poses.session.commit', command: 'poses.session.commit'},
  {path: 'poses.session.cancel', command: 'poses.session.cancel'},
  {
    path: 'animations.apply',
    command: 'animations.apply',
    args: {objectId: 'model:M', assetId: 'anim-1'},
  },
  {
    path: 'animations.clear',
    command: 'animations.clear',
    args: {objectId: 'model:M'},
  },
  {
    path: 'animations.getStatus',
    command: 'animations.getStatus',
    args: {objectId: 'model:M'},
  },
  {path: 'cameras.create', command: 'cameras.create', args: {}},
  {
    path: 'cameras.setActive',
    command: 'cameras.setActive',
    args: {objectId: 'camera:C'},
  },
  {
    path: 'cameras.navigate',
    command: 'cameras.navigate',
    args: {objectId: 'camera:C', motion: 'dolly', delta: 1},
  },
  {
    path: 'cameras.setAimTarget',
    command: 'cameras.setAimTarget',
    args: {objectId: 'camera:C', target: ''},
  },
  {
    path: 'cameras.getPath',
    command: 'cameras.getPath',
    args: {objectId: 'camera:C'},
  },
  {
    path: 'cameras.bindPath',
    command: 'cameras.bindPath',
    args: {objectId: 'camera:C', pathId: 'path:P'},
  },
  {
    path: 'cameras.unbindPath',
    command: 'cameras.unbindPath',
    args: {objectId: 'camera:C'},
  },
  {path: 'anchors.create', command: 'anchors.create', args: {}},
  {
    path: 'anchors.setParent',
    command: 'anchors.setParent',
    args: {objectId: 'anchor:A', parent: ''},
  },
  {
    path: 'anchors.clearParent',
    command: 'anchors.clearParent',
    args: {objectId: 'anchor:A'},
  },
  {path: 'paths.get', command: 'paths.get', args: {pathId: 'path:P'}},
  {path: 'paths.listPresets', command: 'paths.listPresets'},
  {path: 'paths.create', command: 'paths.create', args: {}},
  {
    path: 'paths.createPreset',
    command: 'paths.createPreset',
    args: {preset: 'line'},
  },
  {path: 'paths.addPoint', command: 'paths.addPoint', args: {pathId: 'path:P'}},
  {
    path: 'paths.insertPoint',
    command: 'paths.insertPoint',
    args: {pathId: 'path:P', pointKey: 'k1'},
  },
  {
    path: 'paths.updatePoint',
    command: 'paths.updatePoint',
    args: {pathId: 'path:P', pointKey: 'k1'},
  },
  {
    path: 'paths.setClosed',
    command: 'paths.setClosed',
    args: {pathId: 'path:P', closed: true},
  },
  {
    path: 'paths.deletePoint',
    command: 'paths.deletePoint',
    args: {pathId: 'path:P', pointKey: 'k1'},
  },
  {
    path: 'paths.setPointTiming',
    command: 'paths.setPointTiming',
    args: {pathId: 'path:P', pointKey: 'k1'},
  },
  {
    path: 'paths.sample',
    command: 'paths.sample',
    args: {pathId: 'path:P', u: 0.5},
  },
  {
    path: 'paths.session.startEditing',
    command: 'paths.session.startEditing',
    args: {pathId: 'path:P'},
  },
  {path: 'paths.session.exitEditing', command: 'paths.session.exitEditing'},
  {
    path: 'paths.session.selectPoint',
    command: 'paths.session.selectPoint',
    args: {pathId: 'path:P', pointKey: 'k1'},
  },
  {path: 'sequence.getView', command: 'sequence.getView'},
  {
    path: 'sequence.setView',
    command: 'sequence.setView',
    args: {useTimecode: false},
  },
  {
    path: 'sequence.frameView',
    command: 'sequence.frameView',
    args: {target: 'scene'},
  },
  {path: 'sequence.getState', command: 'sequence.getState'},
  {path: 'sequence.play', command: 'sequence.play'},
  {path: 'sequence.pause', command: 'sequence.pause'},
  {
    path: 'sequence.seekFrame',
    command: 'sequence.seekFrame',
    args: {frame: 45},
  },
  {path: 'sequence.seek', command: 'sequence.seek', args: {position: 1.5}},
  {
    path: 'sequence.setLength',
    command: 'sequence.setLength',
    args: {length: 8},
  },
  {
    path: 'keyframes.list',
    command: 'keyframes.list',
    args: {objectId: 'model:M', propPath: ['position']},
  },
  {
    path: 'keyframes.set',
    command: 'keyframes.set',
    args: {objectId: 'model:M', propPath: ['position'], at: 0, value: 1},
  },
  {
    path: 'keyframes.move',
    command: 'keyframes.move',
    args: {objectId: 'model:M', propPath: ['position'], from: 0, to: 1},
  },
  {
    path: 'keyframes.delete',
    command: 'keyframes.delete',
    args: {objectId: 'model:M', propPath: ['position'], at: 0},
  },
  {path: 'history.undo', command: 'history.undo'},
  {path: 'history.redo', command: 'history.redo'},
  {path: 'view.getState', command: 'view.getState'},
  {path: 'view.setCameraLock', command: 'view.setCameraLock', args: {on: true}},
  {path: 'view.setShotView', command: 'view.setShotView', args: {on: true}},
  {
    path: 'view.setPipVisible',
    command: 'view.setPipVisible',
    args: {visible: false},
  },
  {
    path: 'view.orbit',
    command: 'view.orbit',
    args: {deltaTheta: 0.1, deltaPhi: 0},
  },
  {path: 'view.pan', command: 'view.pan', args: {deltaX: 1, deltaY: 2}},
  {path: 'view.dolly', command: 'view.dolly', args: {delta: 0.5}},
  {path: 'view.reset', command: 'view.reset'},
  {path: 'ui.hide', command: 'ui.hide'},
  {path: 'ui.restore', command: 'ui.restore'},
  {
    path: 'ui.setLeftStripHidden',
    command: 'ui.setLeftStripHidden',
    args: {hidden: true},
  },
  {path: 'ui.openPanel', command: 'ui.openPanel', args: {panel: 'model'}},
  {path: 'ui.closePanel', command: 'ui.closePanel', args: {panel: 'model'}},
  {
    path: 'ui.setGizmoMode',
    command: 'ui.setGizmoMode',
    args: {mode: 'rotate'},
  },
  {path: 'project.exportState', command: 'project.exportState'},
  {
    path: 'exports.captureFrame',
    command: 'exports.captureFrame',
    args: {camera: {key: 'Cam 2'}, timeMs: 500},
  },
  {
    path: 'exports.createCaptureTask',
    command: 'exports.createCaptureTask',
    args: {camera: {position: {x: 0, y: 1, z: 2}, target: {x: 0, y: 0, z: 0}}},
  },
  {
    path: 'exports.updateCaptureTask',
    command: 'exports.updateCaptureTask',
    args: {taskId: 'capture-1', camera: {fov: 35}},
  },
  {
    path: 'exports.orbitCaptureTask',
    command: 'exports.orbitCaptureTask',
    args: {taskId: 'capture-1', deltaTheta: 0.1, deltaPhi: -0.2},
  },
  {
    path: 'exports.panCaptureTask',
    command: 'exports.panCaptureTask',
    args: {taskId: 'capture-1', deltaX: 1, deltaY: -2},
  },
  {
    path: 'exports.dollyCaptureTask',
    command: 'exports.dollyCaptureTask',
    args: {taskId: 'capture-1', delta: 0.5},
  },
  {
    path: 'exports.releaseCaptureTask',
    command: 'exports.releaseCaptureTask',
    args: {taskId: 'capture-1'},
  },
  {path: 'exports.captureStill', command: 'exports.captureStill'},
  {path: 'exports.startVideo', command: 'exports.startVideo'},
  {path: 'jobs.get', command: 'jobs.get', args: {jobId: 'job-1'}},
  {path: 'jobs.cancel', command: 'jobs.cancel', args: {jobId: 'job-1'}},
]

/** WorkbenchViewport 生产绑定必须提供的完整 handler 集(命令侧 SCENE_UNAVAILABLE 的依据) */
const HANDLER_KEYS = [
  'createModel',
  'createPrimitive',
  'createCamera',
  'setActiveCamera',
  'createAnchor',
  'getModelPlacement',
  'openPanel',
  'closePanel',
  'setGizmoMode',
  'getViewState',
  'navigateCamera',
  'setCameraLock',
  'setShotView',
  'setPipVisible',
  'startPathEditing',
  'exitPathEditing',
  'selectPathPoint',
  'getPathEditingState',
  'clearPathPointSelection',
  'afterSceneObjectDeleted',
] as const

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

/** 断言 promise 在一个 macrotask 后仍未 settle */
async function expectPending(promise: Promise<unknown>): Promise<void> {
  let settled = false
  void promise.then(
    () => {
      settled = true
    },
    () => {
      settled = true
    },
  )
  await tick()
  expect(settled).toBe(false)
}

/** 最小会话 deps:project/sheet/library 不被注册路径触达 */
function makeRuntime(): AgentRuntime {
  return createAgentRuntime({
    project: {} as never,
    sheet: {} as never,
    library: {} as never,
    getWorkbench: () => undefined,
    subscribeHistoric: () => () => {},
  })
}

/** stub 注册表工厂:execute 回显命令名与参数(转发断言用) */
function stubRegistryFactory(execute: jest.Mock) {
  return () =>
    ({
      execute,
      describe: () => ({apiVersion: 1 as const, commands: []}),
    }) as unknown as import('./registry').AgentCommandRegistry
}

function callFacade(
  api: WorkbenchApi,
  path: string,
  args: unknown,
): Promise<unknown> {
  let target: unknown = api
  for (const part of path.split('.')) {
    target = (target as Record<string, unknown>)[part]
  }
  return (target as (a?: unknown) => Promise<unknown>)(args)
}

afterEach(() => {
  jest.clearAllMocks()
  initStateBox.called = false
  initStateBox.optsDeferred = {promise: new Promise(() => {})}
  uiBox.isHidden = false
  delete (window as any).__workbenchApi
})

// ── suite 1:命名空间转发与结果形状 ─────────────────────────────
describe('命名空间转发', () => {
  test('每个门面方法转发到同名命令:参数同引用透传,结果原样返回(无 {ok,result} 包装)', async () => {
    const execute = jest.fn(async (name: string, args: unknown) => ({
      echo: name,
      received: args,
    }))
    const controller = createWorkbenchApi({
      buildRegistry: stubRegistryFactory(execute),
    })
    const runtime = makeRuntime()
    controller.activate(runtime)
    const unbind = controller.bindSceneHandlers({})!
    await controller.api.ready

    for (const {path, command, args} of FACADE_COMMANDS) {
      const result = await callFacade(controller.api, path, args)
      // 原始领域结果,不是信封
      expect(result).toEqual({echo: command, received: args})
    }
    expect(execute).toHaveBeenCalledTimes(FACADE_COMMANDS.length)
    const requestIds = new Set<string>()
    FACADE_COMMANDS.forEach(({command, args}, i) => {
      const [name, passedArgs, context] = execute.mock.calls[i] as unknown as [
        string,
        unknown,
        {requestId: string; signal: AbortSignal},
      ]
      expect(name).toBe(command)
      // 参数原样透传(同引用;expectedRevision 等字段保留在 args 内)
      expect(passedArgs).toBe(args)
      // 每次调用生成新的 requestId 与 AbortSignal
      expect(typeof context.requestId).toBe('string')
      requestIds.add(context.requestId)
      expect(context.signal).toBeInstanceOf(AbortSignal)
    })
    expect(requestIds.size).toBe(FACADE_COMMANDS.length)
    unbind()
    controller.dispose()
  })

  test('参数错误与领域错误以同一个 AgentApiError 抛出(实例原样透传)', async () => {
    const domainError = new AgentApiError('REVISION_CONFLICT', 'revision 冲突')
    const execute = jest.fn(async () => {
      throw domainError
    })
    const controller = createWorkbenchApi({
      buildRegistry: stubRegistryFactory(execute),
    })
    controller.activate(makeRuntime())
    const unbind = controller.bindSceneHandlers({})!
    await controller.api.ready
    await expect(controller.api.objects.list()).rejects.toBe(domainError)
    unbind()
    controller.dispose()
  })

  test('真实注册表:validate 参数错误以 AgentApiError(INVALID_ARGUMENT)抛出', async () => {
    const controller = createWorkbenchApi()
    controller.activate(makeRuntime())
    const unbind = controller.bindSceneHandlers({})!
    await controller.api.ready
    // objects.get 缺 objectId:validate 阶段失败,不触达 execute/副作用
    await expect(controller.api.objects.get({} as never)).rejects.toMatchObject(
      {code: 'INVALID_ARGUMENT'},
    )
    unbind()
    controller.dispose()
  })

  test('registerAllAgentCommands 注册清单与 spec §9 命令面一致,门面映射零漂移', () => {
    const registry = new AgentCommandRegistry()
    // 注册路径不触达 runtime(全部闭包到 execute 才用)
    registerAllAgentCommands(registry, {} as never)
    const names = registry.describe().commands.map((c) => c.name)
    const specNames = FACADE_COMMANDS.map((row) => commandOf(row)).sort()
    expect(names).toEqual(specNames)
    // 无重复(registry.register 已按名拒重,这里复核一次)
    expect(new Set(names).size).toBe(names.length)
  })
})

function commandOf(row: {command: string}): string {
  return row.command
}

test('subscribe receives historic and selection changes and stops after unsubscribe', () => {
  let notifyHistoric = () => {}
  let notifySelection = () => {}
  const unsubscribeSelection = jest.fn(() => {
    notifySelection = () => {}
  })
  const runtime = createAgentRuntime({
    project: {} as never,
    sheet: {} as never,
    library: {} as never,
    getWorkbench: () =>
      ({
        onSelectionChange: (listener: () => void) => {
          notifySelection = listener
          return unsubscribeSelection
        },
      }) as never,
    subscribeHistoric: (listener) => {
      notifyHistoric = listener
      return () => {
        notifyHistoric = () => {}
      }
    },
  })
  const controller = createWorkbenchApi()
  controller.activate(runtime)
  const listener = jest.fn()
  const unsubscribe = controller.api.subscribe(listener)

  notifyHistoric()
  notifySelection()
  expect(listener).toHaveBeenCalledTimes(2)

  listener.mockClear()
  unsubscribe()
  notifyHistoric()
  notifySelection()
  expect(listener).not.toHaveBeenCalled()
  expect(unsubscribeSelection).toHaveBeenCalledTimes(1)
  controller.dispose()
})

// ── suite 2:ready / dispose / remount ──────────────────────────
describe('生命周期', () => {
  test('handlers 未绑定时不 ready:ready 与调用都挂起;绑定后 resolve,挂起调用继续执行', async () => {
    const execute = jest.fn(async (name: string, args: unknown) => ({
      echo: name,
      received: args,
    }))
    const controller = createWorkbenchApi({
      buildRegistry: stubRegistryFactory(execute),
    })
    controller.activate(makeRuntime())
    await expectPending(controller.api.ready)
    const inflight = callFacade(controller.api, 'scene.getSnapshot', undefined)
    await expectPending(inflight)
    const unbind = controller.bindSceneHandlers({})!
    await controller.api.ready
    await expect(inflight).resolves.toEqual({
      echo: 'scene.getSnapshot',
      received: undefined,
    })
    unbind()
    controller.dispose()
  })

  test('dispose:拒绝 pending ready 与在途调用;后续调用与 ready 以 API_DISPOSED 失败;describe 同', async () => {
    const execute = jest.fn(async () => ({}))
    const controller = createWorkbenchApi({
      buildRegistry: stubRegistryFactory(execute),
    })
    controller.activate(makeRuntime())
    // 始终未绑定 handlers:ready 挂起中
    const readyRejection = expect(controller.api.ready).rejects.toMatchObject({
      code: 'API_DISPOSED',
    })
    const inflight = callFacade(controller.api, 'objects.list', undefined)
    const inflightRejection = expect(inflight).rejects.toMatchObject({
      code: 'API_DISPOSED',
    })
    controller.dispose()
    await readyRejection
    await inflightRejection
    await expect(
      callFacade(controller.api, 'objects.list', undefined),
    ).rejects.toMatchObject({code: 'API_DISPOSED'})
    await expect(controller.api.ready).rejects.toMatchObject({
      code: 'API_DISPOSED',
    })
    expect(() => controller.api.describe()).toThrow(
      expect.objectContaining({code: 'API_DISPOSED'}) as never,
    )
    expect(execute).not.toHaveBeenCalled()
  })

  test('dispose 收尾:pending placement/camera/anchor waiter 以 API_DISPOSED 拒绝,在途任务硬取消为 cancelled', async () => {
    const controller = createWorkbenchApi()
    const runtime = makeRuntime()
    controller.activate(runtime)
    const persisted = createPlacementWaiter('m1')
    const cameraMounted = createCameraWaiter('c1')
    const anchorMounted = createAnchorWaiter('a1')
    const persistedRejection = expect(persisted).rejects.toMatchObject({
      code: 'API_DISPOSED',
    })
    const cameraRejection = expect(cameraMounted).rejects.toMatchObject({
      code: 'API_DISPOSED',
    })
    const anchorRejection = expect(anchorMounted).rejects.toMatchObject({
      code: 'API_DISPOSED',
    })
    // 在途任务:execute 监听 signal(生产 exporter 同款),dispose abort 后收尾
    const {done} = runtime.jobs.start<never>({
      kind: 'test',
      cancelable: true,
      execute: ({signal}) =>
        new Promise<never>((_resolve, reject) => {
          signal.addEventListener('abort', () =>
            reject(new AgentApiError('JOB_CANCELLED', '已中止')),
          )
        }),
    })
    controller.dispose()
    await persistedRejection
    await cameraRejection
    await anchorRejection
    const snapshot = await done
    expect(snapshot.state).toBe('cancelled')
    expect(snapshot.error?.code).toBe('API_DISPOSED')
  })

  test('代次替换:旧代次未 settle 的 ready 以 API_NOT_READY 拒绝(不悬挂)', async () => {
    const runtime = makeRuntime()
    const rejection = expect(runtime.ready).rejects.toMatchObject({
      code: 'API_NOT_READY',
    })
    runtime.activate()
    await rejection
  })

  test('handler 解绑使就绪失效:api.ready 换新 promise 并挂起;间隙中的调用挂起,重绑后继续', async () => {
    const execute = jest.fn(async (name: string, args: unknown) => ({
      echo: name,
      received: args,
    }))
    const controller = createWorkbenchApi({
      buildRegistry: stubRegistryFactory(execute),
    })
    controller.activate(makeRuntime())
    const unbind1 = controller.bindSceneHandlers({})!
    const ready1 = controller.api.ready
    await ready1

    // 解绑(WorkbenchViewport 卸载路径):旧代次失效,api.ready 换新 promise
    unbind1()
    const ready2 = controller.api.ready
    expect(ready2).not.toBe(ready1)
    await expectPending(ready2)
    // 间隙中的调用捕获新代次并挂起
    const inflight = callFacade(controller.api, 'scene.getSnapshot', undefined)
    await expectPending(inflight)
    expect(execute).not.toHaveBeenCalled()

    // 重绑(WorkbenchViewport 重挂载):新代次 ready,挂起调用继续
    const unbind2 = controller.bindSceneHandlers({})!
    await ready2
    await expect(inflight).resolves.toEqual({
      echo: 'scene.getSnapshot',
      received: undefined,
    })
    unbind2()
    controller.dispose()
  })

  // Fix round 1:ready 兑现后撞上 unbind→rebind 间隙的调用,经 ready 复核命中
  // superseded 代次——必须映射为可重试的 API_NOT_READY,而非永久 API_DISPOSED
  test('ready 复核命中 superseded 代次(unbind 间隙):API_NOT_READY + retryable:true;dispose 后仍是 API_DISPOSED + retryable:false', async () => {
    const execute = jest.fn(async () => 'ok')
    const controller = createWorkbenchApi({
      buildRegistry: stubRegistryFactory(execute),
    })
    controller.activate(makeRuntime())
    const unbind1 = controller.bindSceneHandlers({})!
    await controller.api.ready
    // 调用捕获旧代次并通过 ready(已 settle);unbind 同步换代后,
    // invoke 的 assertCurrent 复核命中 superseded
    const gapCall = callFacade(controller.api, 'scene.getSnapshot', undefined)
    unbind1()
    await expect(gapCall).rejects.toMatchObject({
      code: 'API_NOT_READY',
      retryable: true,
    })
    expect(execute).not.toHaveBeenCalled()
    // 重绑后新代次恢复正常服务
    const unbind2 = controller.bindSceneHandlers({})!
    await controller.api.ready
    await expect(
      callFacade(controller.api, 'scene.getSnapshot', undefined),
    ).resolves.toBe('ok')
    unbind2()
    controller.dispose()
    // dispose 路径:同间隙命中仍是永久 API_DISPOSED(retryable:false)
    const controller2 = createWorkbenchApi({
      buildRegistry: stubRegistryFactory(execute),
    })
    controller2.activate(makeRuntime())
    controller2.bindSceneHandlers({})
    await controller2.api.ready
    const doomedInflight = callFacade(
      controller2.api,
      'scene.getSnapshot',
      undefined,
    )
    controller2.dispose()
    await expect(doomedInflight).rejects.toMatchObject({
      code: 'API_DISPOSED',
      retryable: false,
    })
    await expect(
      callFacade(controller2.api, 'scene.getSnapshot', undefined),
    ).rejects.toMatchObject({code: 'API_DISPOSED', retryable: false})
  })

  test('会话拆解后重激活(initPromise 复用的 remount):新代次重新 ready,旧代次 promise 不写入新 runtime', async () => {
    const execute = jest.fn(async (name: string) => ({echo: name}))
    const controller = createWorkbenchApi({
      buildRegistry: stubRegistryFactory(execute),
    })
    controller.activate(makeRuntime())
    // 旧代次已捕获的 promise(未绑定,挂起中)
    const oldReady = controller.api.ready
    const oldRejection = expect(oldReady).rejects.toMatchObject({
      code: 'API_DISPOSED',
    })
    controller.dispose()
    await oldRejection

    // 重挂:新 runtime、新代次
    controller.activate(makeRuntime())
    const newReady = controller.api.ready
    expect(newReady).not.toBe(oldReady)
    await expectPending(newReady)
    const unbind = controller.bindSceneHandlers({})!
    await newReady
    // 旧 promise 保持已拒绝状态,未被新 runtime 改写
    await expect(oldReady).rejects.toMatchObject({code: 'API_DISPOSED'})
    // 新代次命令可用
    await expect(
      callFacade(controller.api, 'scene.getSnapshot', undefined),
    ).resolves.toEqual({echo: 'scene.getSnapshot'})
    unbind()
    controller.dispose()
  })

  test('未激活(首 boot 进行中):ready 挂起,describe 以 API_NOT_READY 失败', async () => {
    const controller = createWorkbenchApi()
    await expectPending(controller.api.ready)
    expect(() => controller.api.describe()).toThrow(
      expect.objectContaining({code: 'API_NOT_READY'}) as never,
    )
  })
})

// ── suite 3:公开导出、全局暴露与 WorkbenchFlows 兼容 ───────────────
function mountHost(
  config: WorkbenchConfig,
  probe: (handle: WorkbenchHandle) => void,
) {
  const el = document.createElement('div')
  document.body.appendChild(el)
  const root = ReactDOM.createRoot(el)
  const Harness = () => {
    const handle = useWorkbench(config)
    probe(handle)
    return handle.ready ? <WorkbenchViewport {...handle.sceneProps} /> : null
  }
  return {
    async mount() {
      await act(async () => {
        root.render(<Harness />)
      })
      await act(async () => {}) // 冲刷 boot 微任务与库条目等异步 effect
    },
    async unmount() {
      await act(async () => {
        root.unmount()
      })
      el.remove()
    },
  }
}

test('宿主集成:api 首帧即稳定,ready 后挂 window,dispose 删除;WorkbenchFlows 八方法兼容且 onFlows 只触发一次', async () => {
  const seenApis: WorkbenchApi[] = []
  const onFlows = jest.fn()
  const host = mountHost(
    {
      storage: false,
      agent: {exposeGlobal: true},
      flows: {onFlows},
      scene: {
        viewportRendering: {
          initialMode: 'line',
          castShadow: true,
          shadingPreset: 'dark',
        },
      },
    },
    (handle) => {
      seenApis.push(handle.api)
    },
  )
  await host.mount()

  // 模块级单例:首帧与后续 render 同一 api 对象
  expect(seenApis.length).toBeGreaterThan(0)
  expect(seenApis.every((api) => api === seenApis[0])).toBe(true)
  const api = seenApis[0]

  await act(async () => {
    await api.ready
  })
  // exposeGlobal:true 且场景 ready → 挂载 window 全局
  expect((window as any).__workbenchApi).toBe(api)
  // 真实注册表 + 真实运行时端到端:facade → 命令 → 无副作用查询
  await expect(api.scene.getSnapshot()).resolves.toEqual({
    revision: 1,
    objects: [],
  })
  await expect(api.view.getRendering()).resolves.toEqual({
    mode: 'line',
    castShadow: true,
    shadingPreset: 'dark',
    characterNamesVisible: false,
  })
  expect(
    api
      .describe()
      .commands.map((c) => c.name)
      .sort(),
  ).toEqual(FACADE_COMMANDS.map((row) => row.command).sort())

  // WorkbenchFlows 兼容:八方法签名不变,onFlows 只触发一次
  expect(onFlows).toHaveBeenCalledTimes(1)
  const flows = onFlows.mock.calls[0][0] as WorkbenchFlows
  for (const key of [
    'startPlacingModel',
    'placeModelAt',
    'addPresetPath',
    'addCamera',
    'addAnchor',
    'cancelPlacing',
    'importModel',
    'dropPointFromClient',
  ] as const) {
    expect(typeof flows[key]).toBe('function')
  }
  // 场景未捕获 drop context 时返回 null(既有语义)
  expect(flows.dropPointFromClient(0, 0)).toBeNull()
  expect(getHostFlowsHandle()).toBe(flows)

  // WorkbenchViewport 生产绑定:完整 handler 集绑进当前代次
  const runtime = apiInternals.getActiveAgentRuntime()
  expect(runtime).toBeDefined()
  for (const key of HANDLER_KEYS) {
    expect(typeof runtime!.handlers[key]).toBe('function')
  }

  // Task 10 决策(生产绑定复核):createCamera 不自动设活动相机,
  // 显式 setActiveCamera 才切换;清单里 cam-1 顺位为初始活动
  expect(runtime!.handlers.getViewState!().activeCameraKey).toBe('cam-1')
  await act(async () => {
    runtime!.handlers.createCamera!({})
  })
  expect(addCameraToRegistrySpy).toHaveBeenCalledWith(
    fakeSheet,
    {cameraKey: 'cam-new'},
    undefined,
  )
  expect(runtime!.handlers.getViewState!().activeCameraKey).toBe('cam-1')
  await act(async () => {
    runtime!.handlers.setActiveCamera!({cameraKey: 'cam-new'})
  })
  expect(runtime!.handlers.getViewState!().activeCameraKey).toBe('cam-new')

  // 卸载:window 全局删除、flows 注册表清空、onFlows 不重发、调用 API_DISPOSED
  await host.unmount()
  expect((window as any).__workbenchApi).toBeUndefined()
  expect(getHostFlowsHandle()).toBeNull()
  expect(onFlows).toHaveBeenCalledTimes(1)
  await expect(api.scene.getSnapshot()).rejects.toMatchObject({
    code: 'API_DISPOSED',
  })
})

test('exposeGlobal 缺省/关闭:场景 ready 后 window 上也没有 __workbenchApi', async () => {
  const controller = createWorkbenchApi()
  controller.activate(makeRuntime(), {exposeGlobal: false})
  const unbind = controller.bindSceneHandlers({})!
  await controller.api.ready
  await tick()
  expect((window as any).__workbenchApi).toBeUndefined()
  unbind()
  controller.dispose()
})

test('exposeGlobal 开启但拆解先于 ready:window 永不挂载', async () => {
  const controller = createWorkbenchApi()
  controller.activate(makeRuntime(), {exposeGlobal: true})
  controller.dispose()
  await tick()
  expect((window as any).__workbenchApi).toBeUndefined()
})
