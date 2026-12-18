import {materialValuesSchema} from './materialValues'
import {createSharedEditBus} from '../collaboration/sharedEditBus'
import type {SharedClient} from '../collaboration/client'
import {
  checkedEdit,
  createDelegatedAgentApi,
  requireDelegation,
} from './delegatedAgent'
import {sharedCapabilities} from '../collaboration/domainPipe'
import {
  createAgentEditApi,
  scriptCommands,
  transformCommands,
  type EditCommand,
} from './editCommands'
import {AGENT_API_ERROR_CODES, AgentApiError} from './errors'
import {AgentCommandRegistry} from './registry'
import {maxScriptLength} from './pipe/parser'
import {requireKnownFields, requireObject, requireString} from './validation'
import type {JsonSchema} from './types'

// A host must explicitly supply a separate authenticated Agent session. Never
// fall back to the workbench user's credentials or its v1 mutation handlers.
export function editBridgeRegistry(client: SharedClient) {
  const registry = new AgentCommandRegistry()
  const api = createAgentEditApi(createSharedEditBus(client))
  const session = () => requireDelegation(client)
  const delegated = createDelegatedAgentApi(client)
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
      const {scene, incarnation, revision, commands} = delegated.describe()
      const {access} = client.view().status!
      const grant = access.grant!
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
        const result = checkedEdit(await api[method](commands, base))
        return {
          scope: result.scope,
          reversible: result.reversible,
          receipt: result.receipt,
        }
      },
    })
  }
  const vector = {
    type: 'object',
    minProperties: 1,
    properties: {x: {type: 'number'}, y: {type: 'number'}, z: {type: 'number'}},
    additionalProperties: false,
  }
  const formats = {
    Script: {
      script: {type: 'string', maxLength: maxScriptLength},
      bindings: {type: 'object', additionalProperties: {type: 'string'}},
    },
    Patch: {
      uid: {type: 'string'},
      props: {
        type: 'object',
        description: 'Partial or complete XYZ vectors, rotation in radians',
        minProperties: 1,
        properties: {position: vector, rotation: vector, scale: vector},
        additionalProperties: false,
      },
    },
  }
  const expectedRevision = properties.base
  const objectId = {
    type: 'string',
    description: 'Typed scene key, for example model:Box',
  }
  function legacy(
    name: string,
    extra: Record<string, JsonSchema>,
    run: (args: Record<string, unknown>, revision: number) => Promise<unknown>,
    optional: string[] = [],
  ) {
    const fields = {expectedRevision, ...extra}
    registry.register({
      ...metadata,
      name,
      kind: 'mutation',
      completion: 'committed',
      inputSchema: {
        type: 'object',
        properties: fields,
        required: Object.keys(fields).filter((key) => !optional.includes(key)),
        additionalProperties: false,
      },
      validate: (value) => requireKnownFields(value, fields),
      execute(args) {
        if (typeof args.expectedRevision !== 'number')
          throw new AgentApiError('INVALID_ARGUMENT', 'Missing revision')
        return run(args, args.expectedRevision)
      },
    })
  }
  legacy(
    'sequence.setLength',
    {length: {type: 'number', exclusiveMinimum: 0}},
    (args, expectedRevision) =>
      delegated.sequence.setLength({
        expectedRevision,
        length: args.length as number,
      }),
  )
  const collectionName = {type: 'string', minLength: 1, maxLength: 120}
  const objectIds = {type: 'array', items: objectId, uniqueItems: true}
  const id = {type: 'string'}
  registry.register({
    ...metadata,
    name: 'collections.list',
    kind: 'query',
    inputSchema: {
      type: 'object',
      properties: {expectedRevision},
      required: ['expectedRevision'],
      additionalProperties: false,
    },
    outputSchema: {type: 'array', items: {type: 'object'}},
    validate: (value) => requireKnownFields(value, {expectedRevision}),
    execute: (args) =>
      delegated.collections.list({
        expectedRevision: args.expectedRevision as number,
      }),
  })
  legacy(
    'collections.create',
    {name: collectionName, objectIds: {...objectIds, minItems: 2}},
    (args, expectedRevision) =>
      delegated.collections.create({
        expectedRevision,
        name: requireString(args, 'name'),
        objectIds: args.objectIds as string[],
      }),
  )
  legacy(
    'collections.update',
    {id, name: collectionName, objectIds},
    (args, expectedRevision) =>
      delegated.collections.update({
        expectedRevision,
        id: requireString(args, 'id'),
        name: args.name as string | undefined,
        objectIds: args.objectIds as string[] | undefined,
      }),
    ['name', 'objectIds'],
  )
  legacy('collections.delete', {id}, (args, expectedRevision) =>
    delegated.collections.delete({
      expectedRevision,
      id: requireString(args, 'id'),
    }),
  )
  legacy(
    'objects.update',
    {
      objectId,
      props: {
        ...formats.Patch.props,
        properties: {
          ...formats.Patch.props.properties,
          ...Object.fromEntries(
            [
              'progress',
              'fov',
              'focalLength',
              'sensorWidth',
              'sensorHeight',
              'pathProgress',
              'pathInfluence',
              'pathOffset',
              'pathRoll',
            ].map((key) => [key, {type: 'number'}]),
          ),
          sensorFit: {type: 'string'},
          pathProgressMode: {type: 'string'},
          pathOrient: {type: 'boolean'},
          pathTilt: {type: 'boolean'},
        },
      },
    },
    (args, expectedRevision) =>
      delegated.objects.update({
        expectedRevision,
        objectId: requireString(args, 'objectId'),
        props: requireObject(args.props),
      }),
  )
  legacy(
    'objects.rename',
    {
      objectId,
      name: {
        type: 'string',
        maxLength: 120,
        description: 'Empty string restores the scene key',
      },
    },
    (args, expectedRevision) =>
      delegated.objects.rename({
        objectId: requireString(args, 'objectId'),
        name: args.name === '' ? '' : requireString(args, 'name'),
        expectedRevision,
      }),
  )
  legacy(
    'materials.update',
    {
      objectId,
      slotId: {type: 'string'},
      values: {...materialValuesSchema, minProperties: 1},
    },
    (args, expectedRevision) =>
      delegated.materials.update({
        objectId: requireString(args, 'objectId'),
        slotId: requireString(args, 'slotId'),
        values: requireObject(args.values),
        expectedRevision,
      }),
  )
  legacy('objects.delete', {objectId}, (args, expectedRevision) =>
    delegated.objects.delete({
      expectedRevision,
      objectId: requireString(args, 'objectId'),
    }),
  )
  const seconds = {type: 'number', minimum: 0}
  const snap = {type: 'boolean'}
  const range = {from: seconds, to: seconds}
  function keyframe<A extends Record<string, unknown>>(
    method: keyof typeof delegated.keyframes,
    extra: Record<string, JsonSchema>,
    run: (input: A) => Promise<unknown>,
  ) {
    const fields = {
      expectedRevision,
      objectId: {type: 'string', pattern: '^(camera|path|model):.+'},
      propPath: {
        type: 'array',
        minItems: 1,
        maxItems: 2,
        items: {type: 'string'},
      },
      ...extra,
    }
    const query = method === 'list' || method === 'inspect'
    registry.register({
      ...metadata,
      name: 'keyframes.' + method,
      kind: query ? 'query' : 'mutation',
      ...(query ? {} : {completion: 'committed' as const}),
      inputSchema: {
        type: 'object',
        properties: fields,
        required: Object.keys(fields).filter(
          (k: string) => k !== 'snap' && !(method === 'inspect' && k === 'at'),
        ),
        additionalProperties: false,
      },
      outputSchema:
        method === 'list'
          ? {type: 'array', items: {type: 'object'}}
          : metadata.outputSchema,
      // The JS facade validates each method's values before resolving the track.
      validate: (value) => requireKnownFields(value, fields) as A,
      execute: run,
    })
  }
  const keys = delegated.keyframes
  keyframe('list', {}, keys.list)
  keyframe(
    'inspect',
    {at: {...seconds, description: 'Sample time in seconds, defaults to zero'}},
    keys.inspect,
  )
  keyframe('set', {at: seconds, value: {type: 'number'}, snap}, keys.set)
  keyframe('move', {...range, snap}, keys.move)
  keyframe('delete', {at: seconds, snap}, keys.delete)
  keyframe(
    'setCurve',
    {
      ...range,
      curve: {
        oneOf: [
          {enum: ['hold']},
          {type: 'array', minItems: 4, maxItems: 4, items: {type: 'number'}},
        ],
      },
    },
    keys.setCurve,
  )
  for (const method of ['undo', 'redo'] as const)
    legacy('history.' + method, {}, (_, expectedRevision) =>
      delegated.history[method]({expectedRevision}),
    )
  for (const format of ['Script', 'Patch'] as const) {
    const fields = {
      incarnation: properties.incarnation,
      base: properties.base,
      ...formats[format],
    }
    for (const method of ['preflight', 'submit'] as const) {
      registry.register({
        ...metadata,
        name: 'edits.' + method + format,
        kind: method === 'submit' ? 'mutation' : 'query',
        inputSchema: {
          type: 'object',
          properties: fields,
          required: Object.keys(fields),
          additionalProperties: false,
        },
        validate: (value) => requireKnownFields(value, fields),
        execute(args, context) {
          session()
          let commands: EditCommand[]
          try {
            if (format === 'Patch') {
              commands = transformCommands(
                requireString(args, 'uid'),
                requireObject(args.props),
              )
            } else {
              const bindings = requireObject(args.bindings)
              const script = requireString(args, 'script')
              if (
                Object.values(bindings).some((uid) => typeof uid !== 'string')
              )
                throw new Error('Expected string bindings')
              commands = scriptCommands({
                script,
                bindings: bindings as Record<string, string>,
              })
            }
          } catch (error) {
            throw new AgentApiError(
              'INVALID_ARGUMENT',
              error instanceof Error ? error.message : 'Invalid edit',
            )
          }
          return registry.execute(
            'edits.' + method,
            {base: args.base, incarnation: args.incarnation, commands},
            context,
          )
        },
      })
    }
  }
  return registry
}
