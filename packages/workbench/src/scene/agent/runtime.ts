/**
 * Agent 运行时(2026-10-17,spec 第 8 节):historic revision 乐观并发、
 * 执行代次(session 内 remount 隔离)和 scene handler 绑定。
 * revision 从 1 开始,只随 historic 指针通知递增;每个执行代次持有
 * 自己的 handlers 与 readiness,会话 dispose 使全部代次失效。
 */
import type {IProject, ISheet, IWorkbench} from '@dreamerbird/core'
import {getCoreTicker} from '@dreamerbird/core'
import {AgentApiError} from './errors'
import {AgentJobManager} from './jobs'
import type {CaptureTask} from './runtime/frameCaptureRuntime'
import type {Library} from '../assetLibrary/library'
import type {ModelingHandlers} from '../modeling/agentService'
import {rejectAllPlacements} from './runtime/placementLifecycle'
import {
  rejectAllAnchorMounts,
  rejectAllCameraMounts,
} from './runtime/cameraLifecycle'

/**
 * 等一个 core tick(2026-10-19,F2 修复):historic 指针的 onChange 监听
 * 经 prism.onChange → ticker.onThisOrNextTick 调度(prism.ts),事务提交后
 * 同步读 revision 拿到的是写入前的值;写命令返回前必须等一个 tick。
 *
 * 生产浏览器:RAF 驱动持续 tick,dormant→active 时 start() 自动武装。
 * 测试(node):SSR start() 只在 dormant→active 补两脚 tick 就停,ticker
 * 可能停在 active 但无人驱动(测试手动 tick 过);有的测试文件还会把
 * window 残桩成 globalThis(delete/paths.test.ts,为 getPathMeta 的调试
 * 挂钩)——window 在但 requestAnimationFrame 不在,start() 的 RAF 分支
 * 直接抛错(此时 fn 已入队、ticker 已转 active)。两种情形统一手动补
 * 一脚兜底;已同步触发的(dormant+SSR)不重复补。
 */
function nextCoreTick(): Promise<void> {
  const ticker = getCoreTicker()
  const hasRafDriver =
    typeof window !== 'undefined' &&
    typeof window.requestAnimationFrame === 'function'
  return new Promise<void>((resolve) => {
    let fired = false
    try {
      ticker.onNextTick(() => {
        fired = true
        resolve()
      })
    } catch {
      // 无 RAF 的 window 残桩:start() 抛错,但 fn 已入队——落到手动 tick
    }
    if (!hasRafDriver && !fired) {
      ticker.tick()
    }
  })
}

/**
 * 场景运行时 handler 宿主接口:Task 3 先导出空接口,
 * 各领域任务(模型/相机/路径/姿势/导出…)通过 TypeScript
 * declaration merging 往这个接口上增加自己的 handler 签名。
 */
export interface AgentSceneRuntimeHandlers {
  modeling?: ModelingHandlers
}

type Handlers = Partial<AgentSceneRuntimeHandlers>

export type AgentRuntimeDeps = {
  project: IProject
  sheet: ISheet
  library: Library
  getWorkbench: () => IWorkbench | undefined
  /** 生产由 bootstrap 传入:
   * `(listener) => onChange(privateAPI(project).pointers.historic, () => listener())` */
  subscribeHistoric: (listener: () => void) => () => void
}

export type AgentRuntime = {
  readonly project: IProject
  readonly sheet: ISheet
  readonly library: Library
  readonly getWorkbench: () => IWorkbench | undefined
  readonly jobs: AgentJobManager
  readonly captureTasks: Map<string, CaptureTask>
  subscribeHistoric(listener: () => void): () => void
  /** 当前会话的 historic revision,从 1 开始 */
  readonly revision: number
  /**
   * 写命令返回用的 revision(F2):historic 通知是 tick 调度的,事务后
   * 同步读 revision 拿到的是写入前的值——这里等一个 core tick 再读,
   * 返回值反映本次写入,expectedRevision 链式调用才不错误冲突。
   * 等待期间会话拆解 → API_DISPOSED。
   */
  nextRevision(): Promise<number>
  /** 本代次的 readiness:WorkbenchViewport 绑定完整 handlers 后 markReady resolve,dispose reject */
  readonly ready: Promise<void>
  /** 本代次当前绑定的 handlers(live 视图) */
  readonly handlers: Readonly<Handlers>
  /** 乐观并发:先检查活动代次,再比较 revision;冲突 details 含 expected/actual */
  assertRevision(expected: number): void
  /** 会话未被 dispose */
  assertActive(): void
  /** 会话未 dispose 且本代次未被 activate() 替换 */
  assertCurrent(): void
  /** 合并绑定 handlers,返回解绑函数;代次失效后绑定抛 API_DISPOSED,解绑静默失效 */
  bindHandlers(handlers: Handlers): () => void
  /** 创建新执行代次;旧代次的 assertCurrent/markReady 从此抛 API_DISPOSED,
      其未 settle 的 ready 以 API_NOT_READY 拒绝(handler 解绑换代,Task 15) */
  activate(): AgentRuntime
  /** 标记本代次 ready(通常由 WorkbenchViewport 绑定完整 handlers 后调用) */
  markReady(): void
  /** 会话拆解:取消 historic 订阅、硬取消在途任务、拒绝全部挂载 waiter
      (placement/camera/anchor)、失效全部代次并拒绝未 settle 的 ready */
  dispose(): void
}

/** 会话级共享状态:跨执行代次存活 */
type RuntimeCore = {
  readonly project: IProject
  readonly sheet: ISheet
  readonly library: Library
  readonly getWorkbench: () => IWorkbench | undefined
  readonly jobs: AgentJobManager
  readonly captureTasks: Map<string, CaptureTask>
  disposed: boolean
  revision: number
  currentGeneration: Generation
  readonly generations: Set<Generation>
  readonly subscribeHistoric: AgentRuntimeDeps['subscribeHistoric']
  unsubscribeHistoric: () => void
}

/** 单个执行代次:handlers 绑定与 readiness 的归属单元 */
type Generation = {
  readonly index: number
  superseded: boolean
  readySettled: boolean
  readonly readyPromise: Promise<void>
  resolveReady: () => void
  rejectReady: (error: unknown) => void
  handlers: Handlers
}

function makeGeneration(index: number): Generation {
  let resolveReady!: () => void
  let rejectReady!: (error: unknown) => void
  const readyPromise = new Promise<void>((resolve, reject) => {
    resolveReady = resolve
    rejectReady = reject
  })
  // 内部兜底:没有消费者 await 本代 ready 时,dispose 的拒绝
  // 不至于触发 unhandledRejection(Node 会直接崩掉测试进程);
  // 真正 await 的消费者仍然收到拒绝。
  readyPromise.catch(() => {})
  return {
    index,
    superseded: false,
    readySettled: false,
    readyPromise,
    resolveReady,
    rejectReady,
    handlers: {},
  }
}

function assertGenerationUsable(core: RuntimeCore, generation: Generation) {
  if (core.disposed) {
    throw new AgentApiError('API_DISPOSED', 'Workbench API 已销毁')
  }
  if (generation.superseded) {
    // 代次被替换 ≠ 会话销毁:携带结构化标记,门面层(api.ts invoke 复核)
    // 据此映射为可重试的 API_NOT_READY;runtime/命令层维持 API_DISPOSED
    // 语义不变(既有用例与调用方依赖)
    throw new AgentApiError(
      'API_DISPOSED',
      `执行代次 ${generation.index} 已被替换`,
      {
        details: {
          reason: 'GENERATION_SUPERSEDED',
          generation: generation.index,
        },
      },
    )
  }
}

/** 判定错误是否来自"代次被替换但会话未 dispose"(门面映射 API_NOT_READY 的依据) */
export function isGenerationSupersededError(error: unknown): boolean {
  return (
    error instanceof AgentApiError &&
    error.code === 'API_DISPOSED' &&
    (error.details as {reason?: unknown} | undefined)?.reason ===
      'GENERATION_SUPERSEDED'
  )
}

function makeRuntime(core: RuntimeCore, generation: Generation): AgentRuntime {
  return {
    project: core.project,
    sheet: core.sheet,
    library: core.library,
    getWorkbench: core.getWorkbench,
    jobs: core.jobs,
    captureTasks: core.captureTasks,
    subscribeHistoric: core.subscribeHistoric,
    get revision() {
      return core.revision
    },
    async nextRevision() {
      await nextCoreTick()
      // 等待期间会话可能已拆解:已提交的写入不回滚,但调用方不得再拿到
      // 成功结果(与 create 等命令 await 后 assertActive 同一语义)
      if (core.disposed) {
        throw new AgentApiError('API_DISPOSED', 'Workbench API 已销毁')
      }
      return core.revision
    },
    get ready() {
      return generation.readyPromise
    },
    get handlers() {
      return generation.handlers
    },
    assertRevision(expected: number) {
      assertGenerationUsable(core, generation)
      if (expected !== core.revision) {
        throw new AgentApiError(
          'REVISION_CONFLICT',
          `revision 冲突: expected ${expected}, actual ${core.revision}`,
          {
            details: {
              expectedRevision: expected,
              actualRevision: core.revision,
            },
          },
        )
      }
    },
    assertActive() {
      if (core.disposed) {
        throw new AgentApiError('API_DISPOSED', 'Workbench API 已销毁')
      }
    },
    assertCurrent() {
      assertGenerationUsable(core, generation)
    },
    bindHandlers(handlers: Handlers) {
      // 与其余代次操作一致:代次被替换或会话销毁后拒绝绑定,
      // 避免 remount 场景"绑了却无效"的静默失败
      assertGenerationUsable(core, generation)
      const keys = Object.keys(handlers)
      generation.handlers = {...generation.handlers, ...handlers}
      return () => {
        if (generation.superseded || core.disposed) return
        const rest = {...generation.handlers}
        for (const key of keys) delete rest[key]
        generation.handlers = rest
      }
    },
    activate() {
      if (core.disposed) {
        throw new AgentApiError('API_DISPOSED', 'Workbench API 已销毁')
      }
      generation.superseded = true
      // handler 解绑换代(Task 15 预检裁定):旧代次未 settle 的 ready 以
      // API_NOT_READY 拒绝——等待方拿到"暂时不就绪"而非悬挂;已 settle 的
      // 不动。永久性 API_DISPOSED 只留给会话拆解(dispose)
      if (!generation.readySettled) {
        generation.readySettled = true
        generation.rejectReady(
          new AgentApiError(
            'API_NOT_READY',
            `执行代次 ${generation.index} 的就绪已失效(Scene Runtime 解绑)`,
          ),
        )
      }
      const next = makeGeneration(generation.index + 1)
      core.generations.add(next)
      core.currentGeneration = next
      return makeRuntime(core, next)
    },
    markReady() {
      assertGenerationUsable(core, generation)
      if (!generation.readySettled) {
        generation.readySettled = true
        generation.resolveReady()
      }
    },
    dispose() {
      if (core.disposed) return
      core.disposed = true
      core.unsubscribeHistoric()
      const disposedError = new AgentApiError(
        'API_DISPOSED',
        'Workbench API 已销毁',
      )
      // 挂载等待者(Task 8/10)与在途任务(Task 15 决策:硬取消)一并收尾——
      // dispose 不伴随 React 卸载时组件 cleanup 不会跑,waiter 不得悬挂
      rejectAllPlacements(disposedError)
      rejectAllCameraMounts(disposedError)
      rejectAllAnchorMounts(disposedError)
      core.captureTasks.clear()
      core.jobs.dispose()
      for (const gen of core.generations) {
        gen.superseded = true
        if (!gen.readySettled) {
          gen.readySettled = true
          gen.rejectReady(disposedError)
        }
      }
    },
  }
}

export function createAgentRuntime(deps: AgentRuntimeDeps): AgentRuntime {
  const first = makeGeneration(1)
  const core: RuntimeCore = {
    project: deps.project,
    sheet: deps.sheet,
    library: deps.library,
    getWorkbench: deps.getWorkbench,
    jobs: new AgentJobManager(deps.project),
    captureTasks: new Map(),
    disposed: false,
    revision: 1,
    currentGeneration: first,
    generations: new Set([first]),
    subscribeHistoric: deps.subscribeHistoric,
    unsubscribeHistoric: () => {},
  }
  // 订阅必须在 core 建好之后:真实 subscribeHistoric 走 core
  // onChange(pointers.historic)(immediate:true),订阅瞬间同步回调一次——
  // 字面量内联订阅会撞上 TDZ(core 尚未初始化,生产 bootstrap 必崩),
  // 且那次回调是订阅产物而非 historic 变更,不得递增 revision
  let subscribing = true
  core.unsubscribeHistoric = deps.subscribeHistoric(() => {
    if (subscribing) return
    core.revision += 1
  })
  subscribing = false
  return makeRuntime(core, first)
}
