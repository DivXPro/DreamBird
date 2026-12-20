import type {
  ResourceScope,
  SharedLease,
  SharedReceipt,
} from '../collaboration/shared'
import type {SpatialCommandResult} from '../spatial/dto'
import type {JsonSchema} from './types'

/** Frozen public command surface for remote spatial execution and lifecycle. */
export const SPATIAL_BRIDGE_COMMAND_NAMES = [
  'spatial.query',
  'spatial.solve',
  'spatial.apply',
  'spatial.commit',
  'spatial.cancel',
  'spatial.recover',
] as const
Object.freeze(SPATIAL_BRIDGE_COMMAND_NAMES)

export const SPATIAL_BRIDGE_QUERY_COMMAND_NAMES = [
  'spatial.query',
  'spatial.solve',
] as const
Object.freeze(SPATIAL_BRIDGE_QUERY_COMMAND_NAMES)

export const SPATIAL_BRIDGE_MUTATION_COMMAND_NAMES = [
  'spatial.apply',
  'spatial.commit',
  'spatial.cancel',
  'spatial.recover',
] as const
Object.freeze(SPATIAL_BRIDGE_MUTATION_COMMAND_NAMES)

export const SPATIAL_BRIDGE_LIFECYCLE_COMMAND_NAMES = [
  'spatial.commit',
  'spatial.cancel',
  'spatial.recover',
] as const
Object.freeze(SPATIAL_BRIDGE_LIFECYCLE_COMMAND_NAMES)

export const SPATIAL_BRIDGE_SCHEMA_VERSION = 'db01.i4/1' as const
export const SPATIAL_BRIDGE_API_VERSION = 1 as const

export type SpatialBridgeCommandName =
  (typeof SPATIAL_BRIDGE_COMMAND_NAMES)[number]
export type SpatialBridgeMutationCommandName =
  (typeof SPATIAL_BRIDGE_MUTATION_COMMAND_NAMES)[number]
export type SpatialBridgeLifecycleCommandName =
  (typeof SPATIAL_BRIDGE_LIFECYCLE_COMMAND_NAMES)[number]
export type SpatialBridgeLifecycleOperation = 'commit' | 'cancel' | 'recover'
export type SpatialBridgeLifecycleStatus =
  | 'committed'
  | 'cancelled'
  | 'recovered'

export type SpatialBridgeCursor = {
  scene: string
  incarnation: string
  revision: number
}

export type SpatialBridgeResultPayload = {
  scope?: ResourceScope
  reversible?: boolean
  receipt?: SharedReceipt
  lease?: SharedLease
  recovered?: boolean
  cancelled?: boolean
}

/**
 * Strict JSON result for the lease lifecycle commands. Query, solve and apply
 * return SpatialCommandResult; lifecycle commands return this lighter envelope.
 */
export type SpatialBridgeLifecycleResult = {
  schemaVersion: typeof SPATIAL_BRIDGE_SCHEMA_VERSION
  apiVersion: typeof SPATIAL_BRIDGE_API_VERSION
  command: SpatialBridgeLifecycleCommandName
  operation: SpatialBridgeLifecycleOperation
  status: SpatialBridgeLifecycleStatus
  revision: number
  cursor: SpatialBridgeCursor
  precision: null
  result: SpatialBridgeResultPayload
}

export type SpatialBridgeCommandResult =
  | SpatialCommandResult
  | SpatialBridgeLifecycleResult

export const SPATIAL_BRIDGE_LIFECYCLE_SEMANTICS = Object.freeze({
  'spatial.commit': Object.freeze({
    operation: 'commit' as const,
    status: 'committed' as const,
    undoable: 'single-step' as const,
    completion: 'committed' as const,
  }),
  'spatial.cancel': Object.freeze({
    operation: 'cancel' as const,
    status: 'cancelled' as const,
    undoable: 'none' as const,
    completion: 'committed' as const,
  }),
  'spatial.recover': Object.freeze({
    operation: 'recover' as const,
    status: 'recovered' as const,
    undoable: 'none' as const,
    completion: 'committed' as const,
  }),
})

export function spatialLifecycleInputSchema(): JsonSchema {
  return {type: 'object', additionalProperties: false}
}

export function spatialLifecycleOutputSchema(): JsonSchema {
  return {
    type: 'object',
    properties: {
      schemaVersion: {type: 'string', enum: [SPATIAL_BRIDGE_SCHEMA_VERSION]},
      apiVersion: {
        type: 'integer',
        enum: [SPATIAL_BRIDGE_API_VERSION],
      },
      command: {
        type: 'string',
        enum: [...SPATIAL_BRIDGE_LIFECYCLE_COMMAND_NAMES],
      },
      operation: {
        type: 'string',
        enum: ['commit', 'cancel', 'recover'],
      },
      status: {
        type: 'string',
        enum: ['committed', 'cancelled', 'recovered'],
      },
      revision: {type: 'integer', minimum: 0},
      cursor: {
        type: 'object',
        properties: {
          scene: {type: 'string'},
          incarnation: {type: 'string'},
          revision: {type: 'integer', minimum: 0},
        },
        required: ['scene', 'incarnation', 'revision'],
        additionalProperties: false,
      },
      precision: {oneOf: [{type: 'string'}, {type: 'null'}]},
      result: {type: 'object'},
    },
    required: [
      'schemaVersion',
      'apiVersion',
      'command',
      'operation',
      'status',
      'revision',
      'cursor',
      'precision',
      'result',
    ],
    additionalProperties: false,
  }
}

/**
 * Returns the top-level revision carried by a JSON command result. Nested
 * receipts are deliberately excluded so legacy edit commands keep their wire
 * shape.
 */
export function spatialCommandResultRevision(
  result: unknown,
): number | undefined {
  if (result === null || typeof result !== 'object' || Array.isArray(result))
    return undefined
  const revision = (result as {revision?: unknown}).revision
  return typeof revision === 'number' &&
    Number.isSafeInteger(revision) &&
    revision >= 0
    ? revision
    : undefined
}
