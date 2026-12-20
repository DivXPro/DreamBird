import {parseSpatialProposal} from '../spatial/commandEngine'
import {parseRequestEnvelope} from '../spatial/dto'
import type {
  SpatialApplyRequest,
  SpatialCommandResult,
  SpatialQueryRequest,
  SpatialSolveRequest,
} from '../spatial/dto'
import {SpatialError} from '../spatial/types'
import {AGENT_API_ERROR_CODES, AgentApiError} from './errors'
import type {SpatialBridgeLifecycleResult} from './spatialBridgeProtocol'
import type {JsonSchema} from './types'
import {requireKnownFields} from './validation'

export type SpatialApi = {
  query(args: SpatialQueryRequest): Promise<SpatialCommandResult>
  solve(args: SpatialSolveRequest): Promise<SpatialCommandResult>
  apply(args: SpatialApplyRequest): Promise<SpatialCommandResult>
  commit(): Promise<SpatialBridgeLifecycleResult>
  cancel(): Promise<SpatialBridgeLifecycleResult>
  recover(): Promise<SpatialBridgeLifecycleResult>
}

const budget: JsonSchema = {
  type: 'object',
  properties: {
    timeoutMs: {type: 'number', exclusiveMinimum: 0},
    maxTriangles: {type: 'integer', minimum: 1},
    maxCandidates: {type: 'integer', minimum: 1},
    maxBytes: {type: 'integer', minimum: 1},
  },
  additionalProperties: false,
}

export function spatialQuerySchema(): JsonSchema {
  return {
    type: 'object',
    properties: {
      operation: {type: 'string', minLength: 1, maxLength: 128},
      input: {type: 'object'},
      expectedRevision: {type: 'integer', minimum: 0},
      time: {type: 'number'},
      budget,
    },
    required: ['operation'],
    additionalProperties: false,
  }
}

export function spatialApplySchema(): JsonSchema {
  return {
    type: 'object',
    properties: {
      proposal: {type: 'object'},
      expectedRevision: {type: 'integer', minimum: 0},
      mode: {type: 'string', enum: ['preflight', 'begin', 'submit']},
    },
    required: ['proposal', 'expectedRevision'],
    additionalProperties: false,
  }
}

export const spatialResultSchema: JsonSchema = {
  type: 'object',
  properties: {
    schemaVersion: {type: 'string'},
    apiVersion: {type: 'integer'},
    command: {type: 'string'},
    operation: {type: 'string'},
    status: {type: 'string'},
    revision: {type: 'integer', minimum: 0},
    snapshot: {type: 'object'},
    precision: {oneOf: [{type: 'string'}, {type: 'null'}]},
    result: {},
    proposal: {type: 'object'},
  },
  required: [
    'schemaVersion',
    'apiVersion',
    'command',
    'operation',
    'status',
    'revision',
    'snapshot',
    'precision',
    'result',
  ],
  additionalProperties: false,
}

export const SPATIAL_AGENT_ERROR_CODES = [
  ...AGENT_API_ERROR_CODES,
  'BUDGET_EXCEEDED',
  'INVALID_GEOMETRY',
  'INVALID_TRANSFORM',
  'NO_SOLUTION',
  'NO_SUPPORT_SURFACE',
  'NO_VALID_PLACEMENT',
  'STALE_SNAPSHOT',
  'UNSUPPORTED_GEOMETRY',
] as const

export function validateSpatialQueryArgs(
  value: unknown,
  label = 'spatial.query',
): SpatialQueryRequest {
  try {
    return parseRequestEnvelope(value, label) as SpatialQueryRequest
  } catch (error) {
    throw asSpatialAgentError(error)
  }
}

export function validateSpatialApplyArgs(value: unknown): SpatialApplyRequest {
  try {
    const object = requireKnownFields(value, {
      proposal: true,
      expectedRevision: true,
      mode: true,
    })
    const expectedRevision = object.expectedRevision
    if (
      typeof expectedRevision !== 'number' ||
      !Number.isSafeInteger(expectedRevision) ||
      expectedRevision < 0
    )
      throw new AgentApiError(
        'INVALID_ARGUMENT',
        'expectedRevision 必须是非负安全整数',
      )
    const mode = object.mode ?? 'submit'
    if (mode !== 'preflight' && mode !== 'begin' && mode !== 'submit')
      throw new AgentApiError('INVALID_ARGUMENT', 'mode 无效')
    const parsed = parseSpatialProposal(object.proposal)
    if (!parsed.changed) {
      throw new AgentApiError('INVALID_ARGUMENT', '空间提案未改变任何变换')
    }
    return {proposal: parsed, expectedRevision, mode}
  } catch (error) {
    throw asSpatialAgentError(error)
  }
}

const mapping: Record<string, AgentApiError['code']> = {
  DISPOSED: 'API_DISPOSED',
  ABORTED: 'JOB_CANCELLED',
  OBJECT_NOT_FOUND: 'OBJECT_NOT_FOUND',
  STALE_SNAPSHOT: 'REVISION_CONFLICT',
  FORBIDDEN: 'FORBIDDEN',
  INVALID_STATE: 'INVALID_STATE',
  CAPABILITY_UNAVAILABLE: 'CAPABILITY_UNAVAILABLE',
  UNSUPPORTED_GEOMETRY: 'CAPABILITY_UNAVAILABLE',
  BUDGET_EXCEEDED: 'INVALID_STATE',
  NO_SOLUTION: 'INVALID_STATE',
  NO_SUPPORT_SURFACE: 'INVALID_STATE',
  NO_VALID_PLACEMENT: 'INVALID_STATE',
}

export function asSpatialAgentError(error: unknown): AgentApiError {
  if (error instanceof AgentApiError) return error
  if (error instanceof SpatialError) {
    return new AgentApiError(
      mapping[error.code] ?? 'INVALID_ARGUMENT',
      error.message,
      {
        details: {
          spatialCode: error.code,
          ...(error.objectId === undefined ? {} : {objectId: error.objectId}),
        },
      },
    )
  }
  return new AgentApiError(
    'INTERNAL_ERROR',
    error instanceof Error ? error.message : '空间计算失败',
    {
      details: {
        cause: error instanceof Error ? error.message : String(error),
      },
    },
  )
}
