import {contextProperties, type ContextInspection} from './context'
import {AGENT_API_ERROR_CODES, AgentApiError} from '../errors'
import {maxScriptLength, parseScenePipe} from '../pipe/parser'
import {runScenePipe} from '../pipe/runner'
import type {AgentCommandRegistry} from '../registry'
import type {AgentRuntime} from '../runtime'
import type {JsonSchema, SceneObjectId} from '../types'
import type {SpatialCommandResult} from '../../spatial/dto'
import {requireKnownFields, requireString} from '../validation'

type Script = {script: string}
type Execute = Script & {expectedRevision?: number}
export type PipePlan = {
  revision: number
  steps: number
  assetIds: string[]
  context?: ContextInspection
  modelingPlans?: Record<string, unknown>[]
  features?: Record<string, unknown>[]
  spatial?: SpatialCommandResult[]
}
export type PipeResult = PipePlan & {
  objects: Record<string, SceneObjectId>
  stripIds: string[]
  clipIds: string[]
  motion?: {tool: string; data: Record<string, unknown>}[]
  jobIds: string[]
}
export type PipeApi = {
  validate(args: Script): Promise<PipePlan>
  execute(args: Execute): Promise<PipeResult>
}

const script: JsonSchema = {
  type: 'string',
  minLength: 1,
  maxLength: maxScriptLength,
  description:
    'Scene Pipe · inspect_context() | require_context(mode="object"); actor = model("Male") | animate("Mixamo Locomotion - Walking", repeat=2) | root_motion("auto")',
}
const revision = {type: 'integer', minimum: 1}
const ids = {type: 'array', items: {type: 'string'}}
const contextSchema: JsonSchema = {
  type: 'object',
  properties: contextProperties,
  required: Object.keys(contextProperties),
  additionalProperties: false,
}
const plan = {
  revision,
  steps: {type: 'integer'},
  assetIds: ids,
  modelingPlans: {type: 'array', items: {type: 'object'}},
  features: {type: 'array', items: {type: 'object'}},
  spatial: {type: 'array', items: {type: 'object'}},
}
function output(
  properties: Record<string, JsonSchema>,
  optional: string[] = [],
): JsonSchema {
  return {
    type: 'object',
    properties,
    required: Object.keys(properties).filter((key) => !optional.includes(key)),
    additionalProperties: false,
  }
}
export function registerPipeCommands(
  registry: AgentCommandRegistry,
  runtime: AgentRuntime,
) {
  const metadata = {
    stateDomain: 'project',
    undoable: 'none',
    errorCodes: AGENT_API_ERROR_CODES,
  } as const
  registry.register<Script, PipePlan>({
    ...metadata,
    name: 'pipe.validate',
    kind: 'query',
    inputSchema: output({script}),
    outputSchema: output({...plan, context: contextSchema}, [
      'context',
      'modelingPlans',
      'features',
      'spatial',
    ]),
    validate(value) {
      const args = requireKnownFields(value, {script})
      return {script: requireString(args, 'script')}
    },
    execute: ({script}, context) =>
      runScenePipe(registry, runtime, context, parseScenePipe(script), false),
  })
  const properties = {script, expectedRevision: revision}
  registry.register<Execute, PipeResult>({
    ...metadata,
    name: 'pipe.execute',
    kind: 'mutation',
    completion: 'committed',
    inputSchema: {
      type: 'object',
      properties,
      required: ['script'],
      additionalProperties: false,
    },
    outputSchema: output(
      {
        ...plan,
        context: contextSchema,
        objects: {type: 'object', additionalProperties: {type: 'string'}},
        stripIds: ids,
        clipIds: ids,
        jobIds: ids,
        motion: {
          type: 'array',
          items: {
            type: 'object',
            properties: {tool: {type: 'string'}, data: {type: 'object'}},
            required: ['tool', 'data'],
          },
        },
      },
      ['context', 'motion', 'features', 'modelingPlans', 'spatial'],
    ),
    validate(value) {
      const args = requireKnownFields(value, properties)
      const {expectedRevision} = args
      if (
        expectedRevision !== undefined &&
        (typeof expectedRevision !== 'number' ||
          !Number.isSafeInteger(expectedRevision) ||
          expectedRevision < 1)
      )
        throw new AgentApiError(
          'INVALID_ARGUMENT',
          'expectedRevision 必须为正整数',
        )
      return {script: requireString(args, 'script'), expectedRevision}
    },
    execute: ({script, expectedRevision}, context) =>
      runScenePipe(
        registry,
        runtime,
        context,
        parseScenePipe(script),
        true,
        expectedRevision,
      ),
  })
}
