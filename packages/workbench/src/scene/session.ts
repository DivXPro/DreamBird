/**
 * 装配入口(spec §4/§7):theatre.init 检测复用、词典显式注册、
 * 数据源聚合接线、编辑器注册、状态通道、sync 透传。
 * init 挂共享 promise——StrictMode 双跑/重复触发只复用,不重复执行。
 *
 * 生命周期分层(R14):
 * - boot 级(一次性,initPromise 保留):Library 单例、IDB 连接、词典、
 *   theatre.init、project 解析、节流机械。重挂幂等复用,dispose 不拆;
 *   显式场景切换可在全部消费者卸载后经 resetWorkbench 清空重 boot。
 * - 会话级(每次挂载 acquire,dispose 拆解):4 个自定义属性编辑器注册、
 *   state 通道订阅、studio.ui 显隐。picker 注册表与宿主句柄由各自模块
 *   自管(WorkbenchViewport 组件挂载时接线),这里不碰。
 */
import {startWorkbench} from '../animation'
import {getProject, getWorkbench, getWorkbenchSync} from '@dreamerbird/core'
import type {
  IProject,
  IWorkbenchUI,
  InitOpts,
  OnDiskState,
} from '@dreamerbird/core'
import {projectsSingleton} from '@dreamerbird/core'
import {
  hasPendingPlacements,
  settlePendingPlacements,
} from './agent/runtime/placementLifecycle'
import {
  getWorkbench as getStudioInternal,
  registerCustomPropEditor,
  unregisterCustomPropEditor,
} from '../runtime'
import type {WorkbenchViewportProps, WorkbenchConfig} from './config'
import {trackHumanActivity} from './humanActivity'
import {createWorkbenchObservers} from './collaboration'
import type {SceneObserver} from './collaboration'
import {studioErrorFromLibrary, studioErrorFromUnknown} from './errors'
import {registerSceneMessages} from './i18n'
import {configureLibrary} from './assetLibrary/library'
import {ensureBuiltinRigAlias} from './assetLibrary/library'
import type {Library} from './assetLibrary/library'
import {IndexedDBBackend} from './assetLibrary/indexedDBBackend'
import {StaticCatalogSource} from './assetLibrary/staticCatalogSource'
import {isWritableSource} from './assetLibrary/source'
import type {LibrarySource} from './assetLibrary/source'
import {cleanupLegacySeeds} from './assetLibrary/legacySeedCleanup'
import {setUiConfig} from './uiConfig'
import {observeStudioColorMode} from './styles/theme'
import {mountStudioRoot} from './studioRoot'
import {
  DefaultPosePropEditor,
  ScenePosePropEditor,
} from './poseMode/PosePropEditor'
import {
  GesturePropEditorLeft,
  GesturePropEditorRight,
} from './gesturePropsEditor'
import {bindSceneOutline} from './sceneOutline'
import {createAgentRuntime} from './agent/runtime'
import {clearSceneSheetObjects} from './agent/runtime/objectRuntime'
import {
  activateWorkbenchApi,
  disposeWorkbenchApi,
  getActiveAgentRegistry,
  getWorkbenchApi,
} from './agent/api'
import type {WorkbenchApi} from './agent/api'
import {createAgentBridgeClient} from './agent/bridgeClient'
import type {AgentBridgeClient} from './agent/bridgeClient'

/** 内置 IDB 缺省库名(与现状一字不差,硬约束:老用户浏览器里的库零迁移) */
const DEFAULT_IDB_NAME = 'toybox-asset-library'

export interface WorkbenchSession {
  config: WorkbenchConfig
  library: Library
  /** 节流通道手动 flush:dispose 时调用,尾部变更不丢 */
  flushState: () => Promise<void>
  setReadOnly: (readOnly: boolean) => Promise<void>
  openObserver(actorId: string): SceneObserver
  getCommittedSceneState: () => OnDiskState
  applySceneState: (content: unknown) => void
  /** 是否存在尚未提交的临时编辑（拖拽等编辑预览）。 */
  hasTemporaryChanges: () => boolean
  isUserEditing(): boolean
  sceneProps: WorkbenchViewportProps
  /** Agent JS API 门面(模块级单例,与 useWorkbench 返回的同一对象) */
  api: WorkbenchApi
}

interface RetainedWorkspace extends Omit<WorkbenchSession, 'openObserver'> {
  unregisterEditors(): void
  releaseReadOnly(): void
  notifyStateChange(content: unknown): void
}

let initPromise: Promise<RetainedWorkspace> | undefined
let opening: Promise<WorkbenchSession> | undefined
let activeSession: WorkbenchSession | undefined
/** 首次 boot 使用的 config;重挂漂移告警与 hook 占位解析的依据 */
let bootConfig: WorkbenchConfig | undefined
/** 漂移告警只发一次(同页多次重挂不同 config 不刷屏) */
let warnedConfigDrift = false
let resetPromise: Promise<void> | undefined
/** 会话拆解函数;undefined = 当前无活跃会话(acquire 幂等守卫) */
let sessionTeardown: (() => Promise<void>) | undefined
/** 正在执行的拆解;reset 必须等它结束,不能与 dispose 的异步收尾赛跑 */
let sessionTeardownInFlight: Promise<void> | undefined
/** 消费者计数由 hook 管(acquire/release 成对);dispose 据此做末位守卫 */
let activeConsumers = 0

/**
 * 消费者占位/还位(hook 与 StrictMode 双跑对称用;不经 index.ts 公开)。
 * 已有消费者时返回 false，拒绝的实例无需释放占位。
 */
export function acquireWorkbenchConsumer(): boolean {
  if (activeConsumers > 0) return false
  activeConsumers++
  return true
}
export function releaseWorkbenchConsumer(): number {
  return --activeConsumers
}

/** project 解析:字符串 → getProject(initialState 透传);IProject 实例 → 直接用 */
function resolveProject(config: WorkbenchConfig): IProject {
  if (config.project && typeof config.project !== 'string') {
    if (config.state?.initialState !== undefined) {
      console.warn(
        '[studio] config.project 传了 IProject 实例,' +
          'state.initialState 被忽略(实例的状态由创建方负责)',
      )
    }
    return config.project
  }
  const name = config.project ?? 'Space'
  const initialState = config.state?.initialState
  const projectStorage = config.assets?.projectStorage
  return getProject(name, {
    ...(initialState === undefined ? {} : {state: initialState}),
    ...(projectStorage === undefined
      ? {}
      : {assets: {storage: projectStorage}}),
    ...(config.ui?.projectName === undefined
      ? {}
      : {name: config.ui.projectName}),
  })
}

/** sceneProps 同步解析(hook 首帧就要返回;getProject 渲染期调用安全,App 既有先例) */
export function resolveSceneProps(
  config: WorkbenchConfig,
): WorkbenchViewportProps {
  return {
    project: resolveProject(config),
    ...(config.modeling ? {modeling: config.modeling} : {}),
    onFlows: config.flows?.onFlows,
    onError: config.onError,
    onSaveExport: config.onSaveExport,
    objectContextMenu: config.objectContextMenu,
    ...(config.scene?.includeDemoModel === undefined
      ? {}
      : {includeDemoModel: config.scene.includeDemoModel}),
    ...(config.scene?.viewportRendering === undefined
      ? {}
      : {viewportRendering: config.scene.viewportRendering}),
    ...(config.scene?.captureOnly ? {captureOnly: true} : {}),
  }
}

/** 参与漂移比对的顶层配置键(flows 回调引用每次渲染都新,不比) */
const DRIFT_KEYS = [
  'project',
  'storage',
  'state',
  'sync',
  'ui',
  'scene',
  'modeling',
  'assets',
  'agent',
] as const

function shallowEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (
    typeof a !== 'object' ||
    typeof b !== 'object' ||
    a === null ||
    b === null
  ) {
    return false
  }
  const ka = Object.keys(a)
  const kb = Object.keys(b)
  if (ka.length !== kb.length) return false
  return ka.every((k) =>
    Object.is(
      (a as Record<string, unknown>)[k],
      (b as Record<string, unknown>)[k],
    ),
  )
}

/** 本次 config 与首 boot config 的差异键(浅比较;无差异返回空数组) */
function diffConfigKeys(
  booted: WorkbenchConfig,
  incoming: WorkbenchConfig,
): string[] {
  return DRIFT_KEYS.filter((k) => !shallowEqual(booted[k], incoming[k]))
}

/**
 * 已 boot 且本次 config 与首 boot 不一致(hook 据此跳过占位解析,
 * 不为新 config 调 getProject 造闲置 IProject——终审 I-1(b)③)
 */
export function isBootedWithDifferentConfig(config: WorkbenchConfig): boolean {
  return (
    bootConfig !== undefined && diffConfigKeys(bootConfig, config).length > 0
  )
}

/** 首 boot 的 config;未 boot 时 undefined(hook 占位解析沿用首次配置) */
export function getBootConfig(): WorkbenchConfig | undefined {
  return bootConfig
}

/** config → theatre.init 期望 opts:键缺省就不带(不覆盖 theatre 自身缺省) */
function desiredInitOpts(config: WorkbenchConfig): Omit<InitOpts, 'studio'> {
  const opts: Omit<InitOpts, 'studio'> = {}
  if (config.sync) opts.serverUrl = config.sync.serverUrl
  // state 通道传了 = 宿主接管状态持久化,关掉 theatre 本地持久化
  if (config.state || config.scene?.captureOnly)
    opts.usePersistentStorage = false
  return opts
}

/** storage 三分支:实例直接用 / 「namespace」或缺省 → 内置 IDB / false → 纯查看器 */
function resolveSources(config: WorkbenchConfig): {
  sources: LibrarySource[]
  /** 解析出的内置 IDB 库名;非内置 IDB 分支为 undefined */
  idbName: string | undefined
} {
  const storage = config.storage
  if (
    storage === false ||
    (storage === undefined && (config.state || config.scene?.captureOnly))
  ) {
    return {sources: [], idbName: undefined}
  }
  if (storage) {
    // 可写源实例(putEntry 等方法签名判别) vs 「namespace」简写
    const asSource = storage as LibrarySource
    if (isWritableSource(asSource)) {
      return {sources: [asSource], idbName: undefined}
    }
  }
  const namespace = (storage as {namespace?: string} | undefined)?.namespace
  const dbName = namespace
    ? `${DEFAULT_IDB_NAME}-${namespace}`
    : DEFAULT_IDB_NAME
  return {sources: [new IndexedDBBackend({dbName})], idbName: dbName}
}

async function boot(config: WorkbenchConfig): Promise<RetainedWorkspace> {
  if ((config.state || config.scene?.captureOnly) && config.sync) {
    throw new Error('[studio] 宿主管理场景状态时，请关闭 sync')
  }
  await startWorkbench(desiredInitOpts(config))
  // 0. UI 装配可配(T9:portal 容器 / z-index 基准 / 语言):boot 级一次
  // 写入,dispose 不复位——与 R14 boot 级保留语义一致,重挂幂等复用
  setUiConfig(config.ui ?? {})

  if (config.scene?.captureOnly) await withStudioUi((ui) => ui.hide())

  // 1. 数据源:可写源(若有) + 内置目录,聚合进 Library 单例
  const {sources, idbName} = resolveSources(config)
  const catalog = new StaticCatalogSource({
    baseUrl: config.assets?.baseUrl,
    includeBuiltinPoses: config.assets?.includeBuiltinPoses,
    // 运行时缩略图渲染器:动态 import 保持模块图轻(避免 library ⇄
    // poseThumbnail 环),jest 下只有真实渲染路径才求值——与 getLibrary
    // 缺省接线同款
    renderPoseThumb: (entry): Promise<string | undefined> =>
      import('./assetLibrary/catalogThumbs').then((m) =>
        m.renderCatalogPoseThumb(catalog, entry),
      ),
    renderModelThumb: (entry): Promise<string | undefined> =>
      import('./assetLibrary/catalogThumbs').then((m) =>
        m.renderCatalogModelThumb(catalog, entry),
      ),
  })
  const writable = sources.find(isWritableSource)
  const library = configureLibrary({
    sources: writable ? [writable, catalog] : [catalog],
    writable,
    // 宿主错误提示接口:库错误转成 WorkbenchError;不传则保持库层
    // 现有语义(未配置 onError 时静默/调用方自行 console.warn)
    onError: config.onError
      ? (err) => config.onError?.(studioErrorFromLibrary(err))
      : undefined,
  })
  const reportStartupError = (message: string, err: unknown): void => {
    if (config.onError) {
      config.onError(studioErrorFromUnknown('library', message, err))
    } else {
      console.warn(`[studio] ${message}`, err)
    }
  }
  // 旧播种条目启动清理(一次性迁移):只在缺省库名的内置 IDB 上跑——
  // 历史播种只写过缺省库,带 namespace 的库从未有种子;纯查看器无可写源
  if (idbName === DEFAULT_IDB_NAME) {
    void cleanupLegacySeeds(library).catch((err) => {
      reportStartupError('旧播种条目清理失败', err)
    })
    // 两个启动清理(T8 评审遗留)并列进缺省分支,失败不阻断 boot。
    // 时序:清扫调度在 cleanupLegacySeeds 之后——旧种子条目先被删,
    // 它们的孤儿 blob 本轮即可被收走(并发竞态下留待下次启动,无害)
    void library.sweepOrphanBlobs().catch((err) => {
      reportStartupError('孤儿 blob 清扫失败', err)
    })
    void ensureBuiltinRigAlias(library).catch((err) => {
      reportStartupError('内置骨架族别名保底失败', err)
    })
  }

  // 2. 词典显式注册(模块加载副作用已注册一次;registerMessages 合并语义,重复安全)
  registerSceneMessages()

  const onStateChange = config.state?.onStateChange
  const throttleMs = config.state?.throttleMs ?? 1000
  let pending: {content: unknown} | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let inFlight: Promise<void> | undefined
  const flushState = (): Promise<void> => {
    if (timer !== undefined) {
      clearTimeout(timer)
      timer = undefined
    }
    if (inFlight) return inFlight
    if (!pending || !onStateChange) return Promise.resolve()

    inFlight = Promise.resolve().then(async () => {
      try {
        while (pending) {
          const next = pending
          pending = undefined
          try {
            await onStateChange(next.content)
          } catch (cause) {
            pending ??= next
            const message =
              cause instanceof Error
                ? `场景保存失败：${cause.message}`
                : '场景保存失败'
            if (config.onError)
              config.onError(studioErrorFromUnknown('state', message, cause))
            else console.error(`[studio] ${message}`, cause)
            throw cause
          }
        }
      } finally {
        inFlight = undefined
      }
    })
    return inFlight
  }
  const notifyStateChange = (content: unknown): void => {
    if (!onStateChange) return
    pending = {content}
    if (timer !== undefined || inFlight) return
    if (throttleMs === 0) {
      void flushState().catch(() => {})
    } else {
      timer = setTimeout(() => {
        void flushState().catch(() => {})
      }, throttleMs)
    }
  }

  // 5. project 解析(initialState 透传)与对外 sceneProps
  const sceneProps = resolveSceneProps(config)
  if (config.state || config.scene?.captureOnly) await sceneProps.project.ready

  const projectId = sceneProps.project.address.projectId
  let restoreReadOnly: (() => void) | undefined
  const hasLocalChanges = () =>
    !!pending ||
    !!inFlight ||
    hasPendingPlacements() ||
    getStudioInternal()._store.hasTemporaryChanges()
  const getCommittedState = (): OnDiskState => {
    const state = getStudioInternal()._store.getCommittedProjectState(projectId)
    if (!state) throw new Error('Workbench scene state is not ready')
    return state
  }

  return {
    config,
    library,
    unregisterEditors: () => {
      unregisterCustomPropEditor('defaultPose')
      unregisterCustomPropEditor('pose')
      unregisterCustomPropEditor('gestureL')
      unregisterCustomPropEditor('gestureR')
    },
    flushState,
    async setReadOnly(readOnly) {
      const studio = getWorkbenchSync(true)
      if (!studio) throw new Error('Workbench scene is not ready')
      const {ui} = studio
      if (!restoreReadOnly) {
        const previous = ui.isProjectReadOnly(projectId)
        restoreReadOnly = () => ui.setProjectReadOnly(projectId, previous)
      }
      ui.setProjectReadOnly(projectId, readOnly)
      if (readOnly) {
        await settlePendingPlacements()
        await flushState()
      }
    },
    releaseReadOnly() {
      restoreReadOnly?.()
      restoreReadOnly = undefined
    },
    getCommittedSceneState: getCommittedState,
    applySceneState(content) {
      if (!config.state && !config.scene?.captureOnly) {
        throw new Error(
          'Applying scene state requires host-managed persistence',
        )
      }
      if (hasLocalChanges()) {
        throw new Error(
          'Finish local changes and flush saves before applying scene state',
        )
      }
      if (!isSceneState(content, getCommittedState().definitionVersion)) {
        throw new Error('Invalid Workbench scene state')
      }
      getStudioInternal()._store.applyCommittedProjectState(projectId, content)
    },
    notifyStateChange,
    isUserEditing: () =>
      hasLocalChanges() ||
      (getWorkbenchSync(true)?.ui.isProjectReadOnly(projectId) ?? true),
    hasTemporaryChanges: () => {
      try {
        return getStudioInternal()._store.hasTemporaryChanges()
      } catch {
        return false
      }
    },
    sceneProps,
    api: getWorkbenchApi(),
  }
}

function isSceneState(
  content: unknown,
  definitionVersion: string,
): content is OnDiskState {
  if (typeof content !== 'object' || content === null) return false
  const state = content as Partial<OnDiskState>
  return (
    state.definitionVersion === definitionVersion &&
    typeof state.sheetsById === 'object' &&
    state.sheetsById !== null &&
    !Array.isArray(state.sheetsById) &&
    Array.isArray(state.revisionHistory) &&
    state.revisionHistory.every((revision) => typeof revision === 'string')
  )
}

/** studio.ui 显隐操作:studio 未挂载(宿主以 studio:false init 等)时静默降级 */
function withStudioUi(fn: (ui: IWorkbenchUI) => void): Promise<void> {
  return Promise.resolve()
    .then(() => getWorkbench())
    .then(async (studio) => {
      // 必须等 studio 初始化收尾(持久化/同步状态恢复落库)再读写显隐:
      // 读早一步拿到的是恢复前快照——曾致 restore-check 漏判 hidden,
      // 上次 dispose 隐去的 UI 经同步服务播到每个后续加载且永不恢复
      await studio.initialized
      fn(studio.ui)
    })
    .catch(() => {
      /* studio 不存在时显隐无从谈起,静默 */
    })
}

/** 会话级装配(幂等:已有活跃会话时直接复用) */
function acquireSession(ctx: RetainedWorkspace) {
  let observers: ReturnType<typeof createWorkbenchObservers> | undefined
  const project = ctx.sceneProps.project
  const subscribeHistoric = (listener: () => void) =>
    getStudioInternal()._store.subscribeToProjectState(
      project.address.projectId,
      listener,
    )
  const openObserver = (actorId: string) => {
    observers ??= createWorkbenchObservers(
      ctx.getCommittedSceneState,
      subscribeHistoric,
    )
    return observers.openObserver(actorId)
  }
  let bridgeClient: AgentBridgeClient | undefined
  let unsubState: (() => void) | undefined
  let stopOutline: (() => void) | undefined
  let stopObservingTheme: (() => void) | undefined
  let unbindWorkspace: (() => void) | undefined
  const sheet = project.sheet('Scene')
  const activity = trackHumanActivity(sheet)
  const disconnect = () => {
    activity.dispose()
    observers?.dispose()
    unbindWorkspace?.()
    stopObservingTheme?.()
    stopOutline?.()
    // 先断开桥接，防止取消任务时向关闭中的连接发送事件。
    bridgeClient?.close()
    disposeWorkbenchApi()
    ctx.unregisterEditors()
    unsubState?.()
  }
  try {
    // 姿势和手势属性编辑器随工作区挂载。
    registerCustomPropEditor('defaultPose', DefaultPosePropEditor)
    registerCustomPropEditor('pose', ScenePosePropEditor)
    registerCustomPropEditor('gestureL', GesturePropEditorLeft)
    registerCustomPropEditor('gestureR', GesturePropEditorRight)
    // Agent JS API 会话(Task 15,spec §7):每次挂载新建 runtime——
    // historic 订阅随 dispose 断开,revision 从 1 重计(新会话不复用旧
    // revision,spec 8.4);激活模块级门面后,WorkbenchViewport 挂载绑定完整
    // handlers 才让 api.ready 兑现。exposeGlobal 只在显式开启时挂
    // window.__workbenchApi(浏览器默认不挂全局、不连桥接)
    const agentRuntime = createAgentRuntime({
      project,
      sheet,
      library: ctx.library,
      getWorkbench: () => getWorkbenchSync(),
      subscribeHistoric,
    })
    activateWorkbenchApi(agentRuntime, {
      exposeGlobal: ctx.config.agent?.exposeGlobal === true,
    })
    stopOutline = ctx.config.scene?.captureOnly
      ? undefined
      : bindSceneOutline(agentRuntime.sheet)
    // 桥接客户端(Task 6,spec §10.3):浏览器默认不连桥接,宿主显式配置
    // agent.bridge 才启动。在 API/runtime 激活之后启动,命令经会话自身
    // 注册表执行(与门面同一注册表,不重复注册);拆解时先关客户端
    // (停重连/退订任务/拒绝新执行)再 dispose runtime
    const bridgeConfig = ctx.config.agent?.bridge
    const bridgeRegistry = bridgeConfig ? getActiveAgentRegistry() : undefined
    if (bridgeConfig && bridgeRegistry) {
      bridgeClient = createAgentBridgeClient({
        registry: bridgeRegistry,
        runtime: agentRuntime,
        config: bridgeConfig,
      })
    }
    if (ctx.config.state?.onStateChange) {
      unsubState = getStudioInternal()._store.subscribeToProjectState(
        project.address.projectId,
        ctx.notifyStateChange,
        {includeExternalChanges: false},
      )
    }
    const themeSource =
      ctx.config.ui?.portalContainer ??
      (typeof document === 'undefined' ? undefined : document.body)
    stopObservingTheme =
      themeSource && typeof MutationObserver !== 'undefined'
        ? observeStudioColorMode(themeSource)
        : undefined
    // 上次 dispose 隐去的 studio UI 随重挂恢复;仅在确实隐去时调 restore——
    // restore 带一次 render + 事务,首挂(本就可见)不白跑
    if (!ctx.config.scene?.captureOnly) {
      const options = ctx.config.ui
      unbindWorkspace = getStudioInternal().ui.bindWorkspace((root) =>
        mountStudioRoot(root, options?.portalContainer),
      )
      withStudioUi((ui) => {
        if (activeSession?.sceneProps !== ctx.sceneProps) return
        if (options?.hideLeftStrip) ui.setLeftStripHidden(true)
        if (options?.panels) ui.setPanelVisibility(options.panels)
        if (ui.isHidden) ui.restore()
      })
    }
  } catch (error) {
    disconnect()
    throw error
  }

  const teardown = async () => {
    disconnect()
    // 先断订阅再 flush:尾部变更带给宿主,不丢
    try {
      await ctx.flushState()
    } finally {
      ctx.releaseReadOnly()
      await withStudioUi((ui) => {
        if (!sessionTeardown) ui.hide()
      })
    }
  }
  return {openObserver, teardown, activity}
}

export function createWorkbench(
  config: WorkbenchConfig = {},
): Promise<WorkbenchSession> {
  if (resetPromise) return resetPromise.then(() => createWorkbench(config))
  if (sessionTeardownInFlight)
    return sessionTeardownInFlight.then(() => createWorkbench(config))
  if (!initPromise) {
    bootConfig = config
    const p = boot(config)
    initPromise = p
    // 启动失败允许下次重试;成功则永久保留(重挂幂等复用)
    p.catch(() => {
      if (initPromise === p) {
        initPromise = undefined
        bootConfig = undefined
      }
    })
  } else if (bootConfig && !warnedConfigDrift) {
    // 重挂换配置(R14 boot 级资源按首 boot 复用,不一致也不热更):
    // 告警一次并点名差异键,提示重置工作区——不静默沿用(终审 I-1(b))
    const drifted = diffConfigKeys(bootConfig, config)
    if (drifted.length > 0) {
      warnedConfigDrift = true
      console.warn(
        `[studio] config 与首次 boot 不一致(${drifted.join(', ')}),` +
          '沿用首次配置;请在卸载后调用 resetWorkbench() 再换配置',
      )
    }
  }
  if (opening) return opening
  const pending = initPromise.then(async (workspace) => {
    try {
      if (workspace.config.scene?.captureOnly) await workspace.setReadOnly(true)
      const mounted = acquireSession(workspace)
      sessionTeardown = mounted.teardown
      // A new handle owns each mount. Late callbacks cannot edit or close a successor.
      const assertActive = () => {
        if (activeSession !== session)
          throw new Error('Workbench session has ended')
      }
      const session: WorkbenchSession = {
        config: workspace.config,
        library: workspace.library,
        sceneProps: workspace.sceneProps,
        api: workspace.api,
        async flushState() {
          assertActive()
          await workspace.flushState()
        },
        async setReadOnly(value) {
          assertActive()
          await workspace.setReadOnly(value)
        },
        openObserver(actorId) {
          assertActive()
          return mounted.openObserver(actorId)
        },
        getCommittedSceneState() {
          assertActive()
          return structuredClone(workspace.getCommittedSceneState())
        },
        applySceneState(content) {
          assertActive()
          workspace.applySceneState(content)
        },
        isUserEditing() {
          if (activeSession !== session) return true
          try {
            return workspace.isUserEditing() || mounted.activity.isEditing()
          } catch {
            // Missing studio state cannot establish that the scene is idle.
            return true
          }
        },
        hasTemporaryChanges() {
          assertActive()
          return workspace.hasTemporaryChanges()
        },
      }
      activeSession = session
      return session
    } catch (error) {
      workspace.releaseReadOnly()
      throw error
    }
  })
  opening = pending
  void pending.catch(() => {
    if (opening === pending) opening = undefined
  })
  return pending
}

export async function disposeWorkbench(ctx?: WorkbenchSession): Promise<void> {
  if (activeConsumers > 0) return
  if (!activeSession && opening) ctx ??= await opening
  if (activeConsumers > 0 || (ctx && activeSession !== ctx)) return
  await runSessionTeardown()
}

function runSessionTeardown(): Promise<void> {
  if (sessionTeardownInFlight) return sessionTeardownInFlight
  const teardown = sessionTeardown
  if (!teardown) return Promise.resolve()
  sessionTeardown = undefined
  opening = undefined
  activeSession = undefined
  let promise: Promise<void>
  promise = teardown().finally(() => {
    if (sessionTeardownInFlight === promise) sessionTeardownInFlight = undefined
  })
  sessionTeardownInFlight = promise
  return promise
}

export function resetWorkbench(): Promise<void> {
  if (resetPromise) return resetPromise
  const previousInit = initPromise
  const previousOpening = opening
  resetPromise = (async () => {
    if (activeConsumers > 0) {
      throw new Error(
        'resetWorkbench requires all Workbench consumers to be unmounted',
      )
    }
    await previousOpening?.catch(() => undefined)
    const previousCtx = previousInit
      ? await previousInit.catch(() => undefined)
      : undefined
    if (activeConsumers > 0) {
      throw new Error(
        'resetWorkbench requires all Workbench consumers to be unmounted',
      )
    }
    await runSessionTeardown()
    await previousCtx?.flushState()
    clearSceneSheetObjects()
    if (previousCtx) {
      const projectId = previousCtx.sceneProps.project.address.projectId
      projectsSingleton.remove(projectId)
      getStudioInternal().releaseProject(projectId)
    }
    initPromise = undefined
    bootConfig = undefined
    warnedConfigDrift = false
  })().finally(() => {
    resetPromise = undefined
  })
  return resetPromise
}
