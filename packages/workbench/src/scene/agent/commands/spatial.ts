import type {SpatialCommandHost} from '../../spatial/commandEngine'
import {createSpatialCommandEngine} from '../../spatial/commandEngine'
import type {
  SpatialApplyRequest,
  SpatialCommandResult,
  SpatialQueryRequest,
  SpatialSolveRequest,
} from '../../spatial/dto'
import {AgentApiError} from '../errors'
import type {AgentCommandRegistry} from '../registry'
import {
  SPATIAL_AGENT_ERROR_CODES,
  asSpatialAgentError,
  spatialApplySchema,
  spatialQuerySchema,
  spatialResultSchema,
  validateSpatialApplyArgs,
  validateSpatialQueryArgs,
} from '../spatialDto'
import {
  SPATIAL_BRIDGE_LIFECYCLE_COMMAND_NAMES,
  SPATIAL_BRIDGE_LIFECYCLE_SEMANTICS,
  spatialLifecycleInputSchema,
  spatialLifecycleOutputSchema,
} from '../spatialBridgeProtocol'
import {requireKnownFields} from '../validation'

const metadata = {
  stateDomain: 'project',
  inputSchema: spatialQuerySchema(),
  outputSchema: spatialResultSchema,
  errorCodes: SPATIAL_AGENT_ERROR_CODES,
} as const

function requireEngine(host: SpatialCommandHost | undefined) {
  if (!host) {
    throw new AgentApiError(
      'CAPABILITY_UNAVAILABLE',
      '当前宿主未启用空间计算命令',
      {details: {spatialCode: 'CAPABILITY_UNAVAILABLE'}},
    )
  }
  return createSpatialCommandEngine(host)
}

function mapped<T>(run: () => Promise<T>): Promise<T> {
  return run().catch((error: unknown) => {
    throw asSpatialAgentError(error)
  })
}

export function registerSpatialCommands(
  registry: AgentCommandRegistry,
  host?: SpatialCommandHost,
): void {
  const engine = host ? createSpatialCommandEngine(host) : undefined
  registry.register<SpatialQueryRequest, SpatialCommandResult>({
    name: 'spatial.query',
    kind: 'query',
    stateDomain: 'project',
    undoable: 'none',
    inputSchema: spatialQuerySchema(),
    outputSchema: spatialResultSchema,
    errorCodes: SPATIAL_AGENT_ERROR_CODES,
    validate: (value) => validateSpatialQueryArgs(value, 'spatial.query'),
    execute: (args, context) =>
      mapped(() =>
        (engine ?? requireEngine(host)).query(args, {signal: context.signal}),
      ),
  })
  registry.register<SpatialSolveRequest, SpatialCommandResult>({
    name: 'spatial.solve',
    kind: 'query',
    stateDomain: 'project',
    undoable: 'none',
    inputSchema: spatialQuerySchema(),
    outputSchema: spatialResultSchema,
    errorCodes: SPATIAL_AGENT_ERROR_CODES,
    validate: (value) => validateSpatialQueryArgs(value, 'spatial.solve'),
    execute: (args, context) =>
      mapped(() =>
        (engine ?? requireEngine(host)).solve(args, {signal: context.signal}),
      ),
  })
  registry.register<SpatialApplyRequest, SpatialCommandResult>({
    ...metadata,
    name: 'spatial.apply',
    kind: 'mutation',
    undoable: 'single-step',
    completion: 'committed',
    inputSchema: spatialApplySchema(),
    validate: validateSpatialApplyArgs,
    execute: (args, context) =>
      mapped(() =>
        (engine ?? requireEngine(host)).apply(args, {signal: context.signal}),
      ),
  })
  for (const name of SPATIAL_BRIDGE_LIFECYCLE_COMMAND_NAMES) {
    const semantics = SPATIAL_BRIDGE_LIFECYCLE_SEMANTICS[name]
    registry.register({
      name,
      kind: 'mutation',
      stateDomain: 'project',
      undoable: semantics.undoable,
      ...(name === 'spatial.commit' ? {completion: 'committed' as const} : {}),
      inputSchema: spatialLifecycleInputSchema(),
      outputSchema: spatialLifecycleOutputSchema(),
      errorCodes: SPATIAL_AGENT_ERROR_CODES,
      validate: (value) =>
        value === undefined ? {} : requireKnownFields(value, {}),
      execute: () =>
        mapped(() =>
          Promise.reject(
            new AgentApiError(
              'CAPABILITY_UNAVAILABLE',
              '本地 Agent 宿主仅支持原子预检或提交，不提供独立空间租约生命周期',
              {
                details: {
                  spatialCode: 'CAPABILITY_UNAVAILABLE',
                  fallback: 'local-atomic',
                },
              },
            ),
          ),
        ),
    })
  }
}
