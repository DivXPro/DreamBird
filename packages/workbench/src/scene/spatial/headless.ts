import {createSpatialIndex} from './spatialIndex'
import {
  assertSpatialProposalFresh,
  createSpatialCommandEngine,
  parseSpatialProposal,
} from './commandEngine'
import type {
  SpatialApplyHostResult,
  SpatialCommandContext,
  SpatialCommandEngine,
  SpatialCommandHost,
} from './commandEngine'
import {captureSharedSpatialSnapshot} from './integration'
import type {SpatialCaptureEnvelope} from './dto'
import type {SpatialSceneDescription} from '../collaboration/spatialBridge'
import type {SpatialSnapshot} from './types'
import type {Budget, SpatialIndex} from './types'
import {SpatialError, check} from './types'
import type {SpatialCamera} from './camera'
import type {WebGLRenderer} from 'three'
import type {Object3D, Matrix4} from 'three'
import type {SharedEdit, SharedResult} from '../collaboration/shared'

export type HeadlessSpatialSnapshot = {
  scene: string
  incarnation: string
  revision: number
  state: unknown
  versions: Record<string, {generation: number; revision: number}>
}
export type HeadlessSpatialProposal = {
  cursor: {scene: string; incarnation: string; revision: number}
  transforms: readonly {
    uid: string
    props: Record<string, Record<string, number>>
  }[]
  guard: {
    live: boolean
    revision?: string
    verify?: () => boolean
  }
}
export type HeadlessSpatialBus = {
  snapshot(): HeadlessSpatialSnapshot | undefined
  spatial?: (
    edits: SharedEdit[],
    cursor: {scene: string; incarnation: string; revision: number},
    mode: 'preflight' | 'begin' | 'submit',
    guard?: HeadlessSpatialProposal['guard'],
  ) => Promise<SharedResult>
  cancel?: () => Promise<SharedResult>
}
export type HeadlessSpatialPool = {
  buildIndex(snapshot: SpatialSnapshot, options?: Budget): Promise<SpatialIndex>
}
export type HeadlessSpatialAssetResolver = (
  item: Readonly<SpatialSceneDescription['items'][number]>,
  time: number,
) => {content: Object3D; revision: string; local?: Matrix4} | undefined

export type HeadlessSpatialSessionOptions<TBus extends HeadlessSpatialBus> = {
  bus: TBus
  describe(snapshot: HeadlessSpatialSnapshot): SpatialSceneDescription
  dispatch(
    bus: TBus,
    proposal: HeadlessSpatialProposal,
    mode: 'preflight' | 'begin' | 'submit',
  ): Promise<SharedResult>
  resolve?: HeadlessSpatialAssetResolver
  readTime?: () => number
  spatialRevision?: () => string | undefined
  /** External worker pool ownership remains with the caller. */
  pool?: HeadlessSpatialPool
  renderer?: () => WebGLRenderer | undefined
  camera?: (id: string, time?: number) => SpatialCamera | undefined
  onDispose?: () => void | Promise<void>
}

function failureCode(code: string | undefined) {
  if (code === 'CONFLICT' || code === 'EXPIRED') return 'STALE_SNAPSHOT'
  if (code === 'DENIED') return 'FORBIDDEN'
  if (code === 'INVALID') return 'INVALID_INPUT'
  if (code === 'DISABLED') return 'CAPABILITY_UNAVAILABLE'
  return 'INVALID_STATE'
}

export function createHeadlessSpatialSession<
  TBus extends HeadlessSpatialBus = HeadlessSpatialBus,
>(options: HeadlessSpatialSessionOptions<TBus>) {
  let disposed = false
  let disposing: Promise<void> | undefined
  const activeControllers = new Set<AbortController>()
  const abortCleanups = new WeakMap<AbortSignal, () => void>()
  const activeTasks = new Set<Promise<unknown>>()

  function assertOpen() {
    check(!disposed, 'DISPOSED', '空间会话已释放')
    check(!disposing, 'DISPOSED', '空间会话正在释放')
  }
  function linkedSignal(caller?: AbortSignal): AbortSignal {
    const controller = new AbortController()
    activeControllers.add(controller)
    let cleanup: () => void = () => undefined
    if (caller) {
      if (caller.aborted) controller.abort()
      else {
        const abort = () => controller.abort()
        caller.addEventListener('abort', abort, {once: true})
        cleanup = () => caller.removeEventListener('abort', abort)
      }
    }
    abortCleanups.set(controller.signal, cleanup)
    return controller.signal
  }
  function releaseSignal(signal: AbortSignal) {
    abortCleanups.get(signal)?.()
    abortCleanups.delete(signal)
    for (const controller of activeControllers)
      if (controller.signal === signal) activeControllers.delete(controller)
  }
  async function runTask<T>(
    caller: AbortSignal | undefined,
    run: (signal: AbortSignal) => Promise<T>,
    lateAbort = false,
  ): Promise<T> {
    assertOpen()
    const signal = linkedSignal(caller)
    const tracked = (async () => {
      try {
        const result = await run(signal)
        check(
          !disposed && !disposing,
          'DISPOSED',
          '空间会话已释放，忽略迟到结果',
        )
        if (lateAbort) check(!signal.aborted, 'ABORTED', '空间计算已取消')
        return result
      } catch (error) {
        if (disposed || disposing) {
          if (error instanceof SpatialError && error.code === 'DISPOSED')
            throw error
          throw new SpatialError('DISPOSED', '空间会话已释放')
        }
        if (signal.aborted) {
          if (error instanceof SpatialError && error.code === 'ABORTED')
            throw error
          throw new SpatialError('ABORTED', '空间计算已取消')
        }
        throw error
      } finally {
        releaseSignal(signal)
      }
    })()
    activeTasks.add(tracked)
    const clear = () => activeTasks.delete(tracked)
    void tracked.then(clear, clear)
    return tracked
  }
  function snapshotWithRevision(expectedRevision?: number) {
    assertOpen()
    const value = options.bus.snapshot()
    if (!value) throw new SpatialError('SCENE_UNAVAILABLE', '共享场景尚未连接')
    if (expectedRevision !== undefined && value.revision !== expectedRevision)
      throw new SpatialError(
        'STALE_SNAPSHOT',
        `场景版本已变化: expected ${expectedRevision}, actual ${value.revision}`,
      )
    return value
  }
  function capture(request: {
    expectedRevision?: number
    time?: number
    budget: Budget
    signal?: AbortSignal
  }): SpatialCaptureEnvelope {
    assertOpen()
    const budget = request.signal
      ? {...request.budget, signal: request.signal}
      : request.budget
    check(!budget.signal?.aborted, 'ABORTED', '空间计算已取消')
    const snapshot = snapshotWithRevision(request.expectedRevision)
    const description = options.describe(snapshot)
    const cursor = description?.cursor as
      | {scene?: unknown; incarnation?: unknown; revision?: unknown}
      | undefined
    check(
      cursor && typeof cursor === 'object',
      'INVALID_INPUT',
      '共享场景描述缺少版本游标',
    )
    check(
      cursor.scene === snapshot.scene &&
        cursor.incarnation === snapshot.incarnation &&
        cursor.revision === snapshot.revision,
      'STALE_SNAPSHOT',
      '共享场景描述与快照版本不一致',
    )
    const spatialRevision = options.spatialRevision?.()
    if (
      spatialRevision !== undefined &&
      (typeof spatialRevision !== 'string' ||
        !spatialRevision.trim() ||
        spatialRevision.length > 256)
    )
      throw new SpatialError('INVALID_INPUT', '空间资源版本无效')
    return captureSharedSpatialSnapshot(description, {
      ...budget,
      ...(request.time === undefined
        ? options.readTime
          ? {readTime: options.readTime}
          : {}
        : {time: request.time}),
      ...(spatialRevision === undefined ? {} : {spatialRevision}),
      resolve: options.resolve,
    })
  }
  const host: SpatialCommandHost = {
    capture(request) {
      return capture(request)
    },
    async createIndex(snapshot, budget) {
      const index = options.pool
        ? await options.pool.buildIndex(snapshot, budget)
        : createSpatialIndex(snapshot)
      if (budget.signal?.aborted) {
        index.dispose()
        throw new SpatialError('ABORTED', '空间索引构建已取消')
      }
      return index
    },
    camera: options.camera,
    renderer: options.renderer,
    async apply(
      rawProposal,
      request,
      context,
    ): Promise<SpatialApplyHostResult> {
      assertOpen()
      check(!context.signal?.aborted, 'ABORTED', '空间执行已取消')
      const proposal = parseSpatialProposal(rawProposal)
      const current = snapshotWithRevision(request.expectedRevision)
      if (
        current.scene !== proposal.cursor.scene ||
        current.incarnation !== proposal.cursor.incarnation
      )
        throw new SpatialError('STALE_SNAPSHOT', '共享场景身份已变化')
      const verificationTime = options.readTime
        ? undefined
        : proposal.dependencies.time
      const fresh = capture({
        expectedRevision: request.expectedRevision,
        time: verificationTime,
        budget: {
          timeoutMs: 5000,
          ...(context.signal === undefined ? {} : {signal: context.signal}),
        },
      })
      assertSpatialProposalFresh(proposal, fresh)
      if (!options.bus.spatial)
        throw new SpatialError(
          'CAPABILITY_UNAVAILABLE',
          '当前事务总线不支持空间提案',
        )
      const sharedProposal: HeadlessSpatialProposal = {
        cursor: {...proposal.cursor},
        transforms: proposal.transforms,
        guard: {
          live: !!options.readTime || !!options.resolve,
          ...(proposal.spatialRevision === undefined
            ? {}
            : {revision: proposal.spatialRevision}),
          verify: () => {
            const checked = capture({
              time: verificationTime,
              budget: {
                timeoutMs: 5000,
                ...(context.signal === undefined
                  ? {}
                  : {signal: context.signal}),
              },
            })
            assertSpatialProposalFresh(proposal, checked)
            return true
          },
        },
      }
      check(!context.signal?.aborted, 'ABORTED', '空间执行已取消')
      const result = await options.dispatch(
        options.bus,
        sharedProposal,
        request.mode,
      )
      if (!result.ok)
        throw new SpatialError(failureCode(result.code), result.message)
      if (context.signal?.aborted && request.mode === 'begin') {
        if (result.lease && options.bus.cancel) await options.bus.cancel()
        throw new SpatialError('ABORTED', '空间执行已取消')
      }
      if (context.signal?.aborted && request.mode === 'preflight')
        throw new SpatialError('ABORTED', '空间执行已取消')
      let revision =
        result.receipt?.revision ??
        result.snapshot?.revision ??
        result.delta?.revision ??
        fresh.cursor.revision
      if (!Number.isSafeInteger(revision) || revision < 0)
        throw new SpatialError('INVALID_STATE', '空间执行返回无效版本')
      let nextCapture = fresh
      if (request.mode === 'submit' && result.receipt) {
        const receiptRevision = result.receipt.revision
        if (!Number.isSafeInteger(receiptRevision) || receiptRevision < 0)
          throw new SpatialError('INVALID_STATE', '空间回执包含无效版本')
        const committed = snapshotWithRevision()
        if (
          committed.scene !== proposal.cursor.scene ||
          committed.incarnation !== proposal.cursor.incarnation
        )
          throw new SpatialError('STALE_SNAPSHOT', '提交后场景身份已变化')
        if (committed.revision < receiptRevision)
          throw new SpatialError(
            'INVALID_STATE',
            `提交后场景版本落后于回执: receipt ${receiptRevision}, snapshot ${committed.revision}`,
          )
        nextCapture = capture({
          time: verificationTime,
          budget: {timeoutMs: 5000},
        })
        if (
          nextCapture.cursor.scene !== proposal.cursor.scene ||
          nextCapture.cursor.incarnation !== proposal.cursor.incarnation
        )
          throw new SpatialError('STALE_SNAPSHOT', '提交后场景身份已变化')
        revision = nextCapture.cursor.revision
      }
      return {
        status:
          request.mode === 'preflight'
            ? 'previewed'
            : request.mode === 'begin'
              ? 'begun'
              : 'committed',
        revision,
        result: {
          scope: result.scope,
          reversible: result.reversible ?? result.receipt?.reversible,
          receipt: result.receipt,
          lease: result.lease,
        },
        capture: nextCapture,
      }
    },
  }
  const engine: SpatialCommandEngine = createSpatialCommandEngine(host)

  async function dispose() {
    if (disposing) return disposing
    disposed = true
    for (const controller of activeControllers) controller.abort()
    disposing = (async () => {
      await Promise.allSettled([...activeTasks])
      await options.onDispose?.()
    })()
    await disposing
  }

  return {
    query: (args: unknown, context?: SpatialCommandContext) =>
      runTask(
        context?.signal,
        (signal) => engine.query(args, errorContext(context, signal)),
        true,
      ),
    solve: (args: unknown, context?: SpatialCommandContext) =>
      runTask(
        context?.signal,
        (signal) => engine.solve(args, errorContext(context, signal)),
        true,
      ),
    apply: (args: unknown, context?: SpatialCommandContext) =>
      runTask(context?.signal, (signal) =>
        engine.apply(args, errorContext(context, signal)),
      ),
    capture: (
      request: {
        expectedRevision?: number
        time?: number
        budget?: Budget
        signal?: AbortSignal
      } = {},
    ) =>
      capture({
        expectedRevision: request.expectedRevision,
        time: request.time,
        budget: request.budget ?? {},
        signal: request.signal,
      }),
    dispose,
    get disposed() {
      return disposed
    },
  }
}

export type HeadlessSpatialSession = ReturnType<
  typeof createHeadlessSpatialSession
>

function errorContext(
  context: SpatialCommandContext | undefined,
  signal: AbortSignal,
): SpatialCommandContext {
  return context ? {...context, signal} : {signal}
}
