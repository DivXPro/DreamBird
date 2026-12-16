import {getInteractionSnapshot} from '../../interaction'
import {AgentApiError} from '../errors'
import type {AgentCommandRegistry} from '../registry'
import type {AgentRuntime} from '../runtime'
import {requireKnownFields} from '../validation'
import type {JsonSchema} from '../types'

export type ContextInspection = {
  region: string
  mode: string
  tool: string | null
  selectionCount: number
  operators: string[]
  busy: boolean
}
export type ContextApi = {
  inspect(): Promise<ContextInspection>
}

export const contextProperties: Record<keyof ContextInspection, JsonSchema> = {
  region: {type: 'string'},
  mode: {type: 'string'},
  tool: {anyOf: [{type: 'string'}, {type: 'null'}]},
  selectionCount: {type: 'integer', minimum: 0},
  operators: {type: 'array', items: {type: 'string'}},
  busy: {
    type: 'boolean',
    description: '有交互手势正在预览，暂不可写入场景；编辑模式本身不表示占用',
  },
}

// Never expose the live external-store object to JS clients, even in errors.
function inspect(): ContextInspection {
  const snapshot = getInteractionSnapshot()
  return {...snapshot, operators: [...snapshot.operators]}
}

export function assertIdleScene() {
  if (getInteractionSnapshot().busy)
    throw new AgentApiError(
      'INVALID_STATE',
      '交互预览中，请在结束后重新检查上下文',
      {
        details: {actual: inspect()},
      },
    )
}

export function registerContextCommands(
  registry: AgentCommandRegistry,
  runtime: AgentRuntime,
): void {
  registry.register<Record<string, unknown>, ContextInspection>({
    name: 'context.inspect',
    kind: 'query',
    stateDomain: 'session',
    undoable: 'none',
    inputSchema: {type: 'object', additionalProperties: false},
    outputSchema: {
      type: 'object',
      properties: contextProperties,
      required: Object.keys(contextProperties),
      additionalProperties: false,
    },
    errorCodes: ['API_DISPOSED', 'INVALID_ARGUMENT'],
    validate: (value) =>
      requireKnownFields(value === undefined ? {} : value, {}),
    execute: async () => {
      runtime.assertActive()
      return inspect()
    },
  })
}
