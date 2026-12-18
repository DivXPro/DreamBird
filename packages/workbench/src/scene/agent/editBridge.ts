import {createSharedEditBus} from '../collaboration/sharedEditBus'
import type {SharedClient} from '../collaboration/client'
import type {SharedResult} from '../collaboration/shared'
import {sharedCapabilities} from '../collaboration/domainPipe'
import {createAgentEditApi, type EditCommand} from './editCommands'
import {AGENT_API_ERROR_CODES, AgentApiError} from './errors'
import {AgentCommandRegistry} from './registry'
import {requireKnownFields} from './validation'
import type {JsonSchema} from './types'

// A host must explicitly supply a separate authenticated Agent session. Never
// fall back to the workbench user's credentials or its v1 mutation handlers.
export function editBridgeRegistry(client: SharedClient) {
  const registry = new AgentCommandRegistry()
  const api = createAgentEditApi(createSharedEditBus(client))
  function session() {
    const {snapshot, status} = client.view()
    if (client.isClosed() || !status?.access.grant || !snapshot)
      throw new AgentApiError('FORBIDDEN', '需要已授权的 Agent 会话')
    return snapshot
  }
  const metadata = {
    stateDomain: 'transport',
    undoable: 'none',
    outputSchema: {type: 'object'},
    errorCodes: AGENT_API_ERROR_CODES,
  } as const
  registry.register({
    ...metadata,
    name: 'edits.describe',
    kind: 'query',
    inputSchema: {type: 'object', additionalProperties: false},
    validate: (value) => requireKnownFields(value, {}),
    async execute() {
      const {scene, incarnation, revision} = session()
      const {access, canEdit} = client.view().status!
      const grant = access.grant!
      const commands = api
        .describeEdits()
        .filter(
          ({operation, runtime, permission}) =>
            canEdit &&
            grant.maxEdits > 0 &&
            (!runtime || access[runtime]) &&
            (permission !== 'scene' || grant.resources.includes('*')) &&
            (grant.operations.includes('*') ||
              grant.operations.includes(operation)),
        )
      return {
        scene,
        incarnation,
        revision,
        commands,
        maxEdits: Math.min(64, grant.maxEdits),
        modeling: access.modeling,
        pending: client.view().pending,
      }
    },
  })
  registry.register({
    ...metadata,
    name: 'edits.recover',
    kind: 'mutation',
    inputSchema: {type: 'object', additionalProperties: false},
    validate: (value) => requireKnownFields(value, {}),
    async execute() {
      session()
      const result = await api.recover()
      if (!result.ok)
        throw new AgentApiError(
          result.code === 'DENIED' ? 'FORBIDDEN' : 'INVALID_STATE',
          result.message,
          {details: result},
        )
      return {
        revision: session().revision,
        receipt: result.receipt,
      }
    },
  })
  const properties: Record<string, JsonSchema> = {
    incarnation: {type: 'string'},
    base: {type: 'integer', minimum: 0},
    commands: {
      type: 'array',
      minItems: 1,
      maxItems: 64,
      items: {
        type: 'object',
        required: ['uid', 'operation', 'args'],
        additionalProperties: false,
        properties: {
          uid: {type: 'string'},
          operation: {type: 'string', enum: Object.keys(sharedCapabilities)},
          args: {type: 'array'},
          options: {type: 'object'},
        },
      },
    },
  }
  for (const method of ['preflight', 'submit'] as const) {
    registry.register({
      ...metadata,
      name: 'edits.' + method,
      kind: method === 'submit' ? 'mutation' : 'query',
      inputSchema: {
        type: 'object',
        properties,
        required: Object.keys(properties),
        additionalProperties: false,
      },
      validate(value) {
        const {commands, base, incarnation} = requireKnownFields(
          value,
          properties,
        )
        if (
          typeof base !== 'number' ||
          !Number.isSafeInteger(base) ||
          base < 0 ||
          typeof incarnation !== 'string' ||
          !Array.isArray(commands) ||
          !commands.length ||
          commands.length > 64
        )
          throw new AgentApiError('INVALID_ARGUMENT', '无效的编辑请求')
        for (const item of commands) {
          const command = requireKnownFields(item, {
            uid: true,
            operation: true,
            args: true,
            options: true,
          })
          if (
            !Array.isArray(command.args) ||
            (command.options !== undefined &&
              (!command.options ||
                typeof command.options !== 'object' ||
                Array.isArray(command.options)))
          )
            throw new AgentApiError('INVALID_ARGUMENT', '无效的编辑参数')
        }
        return {commands: commands as EditCommand[], base, incarnation}
      },
      async execute({commands, base, incarnation}) {
        if (session().incarnation !== incarnation)
          throw new AgentApiError('REVISION_CONFLICT', '场景已替换')
        const result: SharedResult = await api[method](commands, base)
        if (!result.ok)
          throw new AgentApiError(
            result.code === 'DENIED'
              ? 'FORBIDDEN'
              : result.code === 'CONFLICT'
                ? 'REVISION_CONFLICT'
                : result.code === 'INVALID'
                  ? 'INVALID_ARGUMENT'
                  : 'INVALID_STATE',
            result.message,
            {details: result},
          )
        return {
          scope: result.scope,
          reversible: result.reversible,
          receipt: result.receipt,
        }
      },
    })
  }
  return registry
}
