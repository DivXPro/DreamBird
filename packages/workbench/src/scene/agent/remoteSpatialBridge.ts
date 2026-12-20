import type {SharedClient} from '../collaboration/client'
import type {SharedResult} from '../collaboration/shared'
import {createSharedEditBus} from '../collaboration/sharedEditBus'
import {
  describeSpatialScene,
  dispatchSpatialProposal,
} from '../collaboration/spatialBridge'
import type {
  SpatialApplyRequest,
  SpatialCommandResult,
  SpatialQueryRequest,
} from '../spatial/dto'
import {createHeadlessSpatialSession} from '../spatial/headless'
import type {
  HeadlessSpatialAssetResolver,
  HeadlessSpatialBus,
  HeadlessSpatialPool,
  HeadlessSpatialSessionOptions,
} from '../spatial/headless'
import {requireDelegation} from './delegatedAgent'
import {AgentApiError} from './errors'
import {
  SPATIAL_BRIDGE_API_VERSION,
  SPATIAL_BRIDGE_LIFECYCLE_SEMANTICS,
  SPATIAL_BRIDGE_SCHEMA_VERSION,
} from './spatialBridgeProtocol'
import type {
  SpatialBridgeLifecycleCommandName,
  SpatialBridgeLifecycleResult,
  SpatialBridgeResultPayload,
} from './spatialBridgeProtocol'
import {asSpatialAgentError} from './spatialDto'

type HeadlessOptions = HeadlessSpatialSessionOptions<HeadlessSpatialBus>
type SharedSuccess = Extract<SharedResult, {ok: true}>

/**
 * Optional host hooks for remote spatial evaluation. Asset and camera
 * resolution never fall back to the local Studio scene.
 */
export type RemoteSpatialBridgeOptions = {
  resolveAsset?: HeadlessSpatialAssetResolver
  resolveCamera?: HeadlessOptions['camera']
  resolveRenderer?: HeadlessOptions['renderer']
  readTime?: () => number
  spatialRevision?: () => string | undefined
  pool?: HeadlessSpatialPool
  onDispose?: () => void | Promise<void>
}

export type RemoteSpatialBridge = {
  query(
    args: SpatialQueryRequest,
    context?: {signal?: AbortSignal},
  ): Promise<SpatialCommandResult>
  solve(
    args: SpatialQueryRequest,
    context?: {signal?: AbortSignal},
  ): Promise<SpatialCommandResult>
  apply(
    args: SpatialApplyRequest,
    context?: {signal?: AbortSignal},
  ): Promise<SpatialCommandResult>
  commit(context?: {
    signal?: AbortSignal
  }): Promise<SpatialBridgeLifecycleResult>
  cancel(context?: {
    signal?: AbortSignal
  }): Promise<SpatialBridgeLifecycleResult>
  recover(context?: {
    signal?: AbortSignal
  }): Promise<SpatialBridgeLifecycleResult>
  dispose(): Promise<void>
  readonly disposed: boolean
}

function checkedSharedSpatial(result: SharedResult): SharedSuccess {
  if (!result.ok) {
    const code =
      result.code === 'DENIED'
        ? 'FORBIDDEN'
        : result.code === 'CONFLICT' || result.code === 'EXPIRED'
          ? 'REVISION_CONFLICT'
          : result.code === 'INVALID' || result.code === 'BOUNDARY'
            ? 'INVALID_ARGUMENT'
            : 'INVALID_STATE'
    throw new AgentApiError(code, result.message, {details: result})
  }
  return result
}

function assertNotAborted(signal: AbortSignal | undefined) {
  if (signal?.aborted)
    throw new AgentApiError('JOB_CANCELLED', '空间执行已取消')
}

function plainJson<T>(value: T): T {
  if (Array.isArray(value)) return value.map(plainJson) as T
  if (value === null || typeof value !== 'object') return value
  const prototype = Object.getPrototypeOf(value)
  if (prototype !== null && Object.getPrototypeOf(prototype) !== null)
    return value
  const result: Record<string, unknown> = {}
  for (const [key, item] of Object.entries(value)) result[key] = plainJson(item)
  return result as T
}

function lifecyclePayload(
  result: SharedSuccess,
  command: SpatialBridgeLifecycleCommandName,
): SpatialBridgeResultPayload {
  const payload: SpatialBridgeResultPayload = {}
  if (result.scope !== undefined) payload.scope = result.scope
  if (result.reversible !== undefined) payload.reversible = result.reversible
  if (result.receipt !== undefined) payload.receipt = result.receipt
  if (result.lease !== undefined) payload.lease = result.lease
  if (command === 'spatial.recover') payload.recovered = true
  if (command === 'spatial.cancel') payload.cancelled = true
  return payload
}

export function createRemoteSpatialBridge(
  client: SharedClient,
  options: RemoteSpatialBridgeOptions = {},
): RemoteSpatialBridge {
  const sharedBus = createSharedEditBus(client)
  const spatial = sharedBus.spatial
  const cancel = sharedBus.cancel
  const bus: HeadlessSpatialBus = {
    snapshot: sharedBus.snapshot,
    ...(spatial
      ? {
          spatial: async (...args) => plainJson(await spatial(...args)),
        }
      : {}),
    ...(cancel
      ? {
          cancel: async () => plainJson(await cancel()),
        }
      : {}),
  }
  const session = createHeadlessSpatialSession({
    bus,
    describe: describeSpatialScene,
    dispatch: dispatchSpatialProposal,
    resolve: options.resolveAsset,
    camera: options.resolveCamera,
    renderer: options.resolveRenderer,
    readTime: options.readTime,
    spatialRevision: options.spatialRevision,
    pool: options.pool,
    onDispose: options.onDispose,
  })

  async function computation<T>(
    context: {signal?: AbortSignal} | undefined,
    run: () => Promise<T>,
  ): Promise<T> {
    requireDelegation(client)
    assertNotAborted(context?.signal)
    try {
      return await run()
    } catch (error) {
      throw asSpatialAgentError(error)
    }
  }

  async function lifecycle(
    command: SpatialBridgeLifecycleCommandName,
    context: {signal?: AbortSignal} | undefined,
    run: () => Promise<SharedResult>,
  ): Promise<SpatialBridgeLifecycleResult> {
    requireDelegation(client)
    assertNotAborted(context?.signal)
    let checked: SharedSuccess
    try {
      checked = checkedSharedSpatial(await run())
    } catch (error) {
      if (error instanceof AgentApiError) throw error
      throw asSpatialAgentError(error)
    }
    const snapshot = client.view().snapshot
    if (!snapshot)
      throw new AgentApiError('SCENE_UNAVAILABLE', '共享场景尚未连接')
    const revision = snapshot.revision
    if (!Number.isSafeInteger(revision) || revision < 0)
      throw new AgentApiError('INVALID_STATE', '共享会话返回无效场景版本')
    const semantics = SPATIAL_BRIDGE_LIFECYCLE_SEMANTICS[command]
    return {
      schemaVersion: SPATIAL_BRIDGE_SCHEMA_VERSION,
      apiVersion: SPATIAL_BRIDGE_API_VERSION,
      command,
      operation: semantics.operation,
      status: semantics.status,
      revision,
      cursor: {
        scene: snapshot.scene,
        incarnation: snapshot.incarnation,
        revision,
      },
      precision: null,
      result: lifecyclePayload(checked, command),
    }
  }

  return {
    query: (args, context) =>
      computation(context, () => session.query(args, context)),
    solve: (args, context) =>
      computation(context, () => session.solve(args, context)),
    apply: (args, context) =>
      computation(context, () => session.apply(args, context)),
    commit: (context) =>
      lifecycle('spatial.commit', context, () => client.commit()),
    cancel: (context) =>
      lifecycle('spatial.cancel', context, () => client.cancel()),
    recover: (context) =>
      lifecycle('spatial.recover', context, () => client.recover()),
    dispose: () => session.dispose(),
    get disposed() {
      return session.disposed
    },
  }
}
