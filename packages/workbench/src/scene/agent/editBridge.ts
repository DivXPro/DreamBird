import {saveModelInput} from './commands/generatedModel'
import {materialValuesSchema} from './materialValues'
import {createSharedEditBus} from '../collaboration/sharedEditBus'
import type {SharedClient} from '../collaboration/client'
import {
  checkedEdit,
  createDelegatedAgentApi,
  requireDelegation,
} from './delegatedAgent'
import {sharedCapabilities} from '../collaboration/domainPipe'
import {maxTransactionEdits} from '../collaboration/transactionLimits'
import {
  createAgentEditApi,
  scriptCommands,
  patchCommands,
  type EditCommand,
} from './editCommands'
import {AGENT_API_ERROR_CODES, AgentApiError} from './errors'
import {AgentCommandRegistry} from './registry'
import {maxScriptLength} from './pipe/parser'
import {
  createRemoteSpatialBridge,
  type RemoteSpatialBridge,
  type RemoteSpatialBridgeOptions,
} from './remoteSpatialBridge'
import {
  SPATIAL_BRIDGE_LIFECYCLE_COMMAND_NAMES,
  SPATIAL_BRIDGE_LIFECYCLE_SEMANTICS,
  spatialLifecycleInputSchema,
  spatialLifecycleOutputSchema,
} from './spatialBridgeProtocol'
import {
  SPATIAL_AGENT_ERROR_CODES,
  spatialApplySchema,
  spatialQuerySchema,
  spatialResultSchema,
  validateSpatialApplyArgs,
  validateSpatialQueryArgs,
} from './spatialDto'
import {requireKnownFields, requireObject, requireString} from './validation'
import type {JsonSchema} from './types'

export type EditBridgeOptions = {
  /** Defaults to the authorized remote session; false disables spatial commands. */
  spatial?: false | RemoteSpatialBridgeOptions
}

// A host must explicitly supply a separate authenticated Agent session. Never
// fall back to the workbench user's credentials or its v1 mutation handlers.
export function editBridgeRegistry(
  client: SharedClient,
  options: EditBridgeOptions = {},
) {
  const registry = new AgentCommandRegistry()
  const api = createAgentEditApi(createSharedEditBus(client))
  const session = () => requireDelegation(client)
  const delegated = createDelegatedAgentApi(client)
  const spatial: RemoteSpatialBridge | undefined =
    options.spatial === false
      ? undefined
      : createRemoteSpatialBridge(
          client,
          typeof options.spatial === 'object' ? options.spatial : {},
        )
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
        maxEdits: Math.min(maxTransactionEdits, grant.maxEdits),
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
      maxItems: maxTransactionEdits,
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
          commands.length > maxTransactionEdits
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
        description:
          'XYZ vectors in radians, or typed fields for a property: target',
        minProperties: 1,
        properties: {position: vector, rotation: vector, scale: vector},
        additionalProperties: {
          anyOf: [
            {type: 'number'},
            {type: 'boolean'},
            {type: 'string'},
            {type: 'object'},
            {type: 'array', items: {type: 'number'}, minItems: 4, maxItems: 4},
          ],
        },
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
    query = false,
  ) {
    const fields = {expectedRevision, ...extra}
    registry.register({
      ...metadata,
      name,
      kind: query ? 'query' : 'mutation',
      ...(query ? {} : {completion: 'committed' as const}),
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
  for (const group of [
    'primitives',
    'anchors',
    'cameras',
    'paths',
    'characterPaths',
    'characterPathClips',
  ] as const) {
    const commands: Record<
      string,
      ((
        input: {expectedRevision: number} & Record<string, unknown>,
      ) => Promise<unknown>) & {
        fields: Record<string, JsonSchema>
        optional: string[]
      }
    > = delegated[group]
    for (const [name, command] of Object.entries(commands)) {
      legacy(
        group + '.' + name,
        command.fields,
        (args, expectedRevision) => command({...args, expectedRevision}),
        command.optional,
        name === 'get' || name === 'list',
      )
    }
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
  const assetId = {type: 'string'}
  const file = {
    type: 'object',
    properties: {
      fileId: {type: 'string'},
      fileName: {type: 'string'},
      mimeType: {type: 'string'},
    },
    required: ['fileId'],
  }
  const modelName = {type: 'string'}
  legacy('assets.importModel', {file}, (a, expectedRevision) =>
    delegated.assets.importModel({expectedRevision, file: a.file as File}),
  )
  legacy(
    'assets.importModels',
    {files: {type: 'array', items: file}},
    (a, expectedRevision) =>
      delegated.assets.importModels({
        expectedRevision,
        files: a.files as File[],
      }),
  )
  legacy(
    'assets.saveModel',
    saveModelInput.properties!,
    (a, expectedRevision) =>
      delegated.assets.saveModel({
        expectedRevision,
        name: requireString(a, 'name'),
        meshes:
          a.meshes as import('./commands/generatedModel').GeneratedModelMesh[],
      }),
  )
  legacy('assets.rename', {assetId, name: modelName}, (a, expectedRevision) =>
    delegated.assets.rename({
      expectedRevision,
      assetId: requireString(a, 'assetId'),
      name: requireString(a, 'name'),
    }),
  )
  legacy('assets.delete', {assetId}, (a, expectedRevision) =>
    delegated.assets.delete({
      expectedRevision,
      assetId: requireString(a, 'assetId'),
    }),
  )
  legacy(
    'models.create',
    {assetId, position: vector, name: modelName},
    (a, expectedRevision) =>
      delegated.models.create({
        expectedRevision,
        assetId: requireString(a, 'assetId'),
        position: a.position as import('./types').Vec3,
        name: a.name as string | undefined,
      }),
    ['name'],
  )
  legacy('models.replace', {objectId, assetId}, (a, expectedRevision) =>
    delegated.models.replace({
      expectedRevision,
      assetId: requireString(a, 'assetId'),
      objectId: requireString(a, 'objectId'),
    }),
  )
  legacy('models.retry', {objectId}, (a, expectedRevision) =>
    delegated.models.retry({
      expectedRevision,
      objectId: requireString(a, 'objectId'),
    }),
  )
  for (const method of ['get', 'list'] as const) {
    const fields: Record<string, JsonSchema> =
      method === 'get'
        ? {expectedRevision, assetId}
        : {
            expectedRevision,
            kind: {type: 'string', enum: ['model', 'animation', 'pose']},
          }
    registry.register({
      ...metadata,
      name: 'assets.' + method,
      kind: 'query',
      inputSchema: {
        type: 'object',
        properties: fields,
        required:
          method === 'get'
            ? ['expectedRevision', 'assetId']
            : ['expectedRevision'],
        additionalProperties: false,
      },
      validate: (value) => requireKnownFields(value, fields),
      async execute(args) {
        const expectedRevision = args.expectedRevision as number
        return method === 'get'
          ? delegated.assets.get({
              expectedRevision,
              assetId: requireString(args, 'assetId'),
            })
          : delegated.assets.list({
              expectedRevision,
              kind: args.kind as 'model' | 'animation' | 'pose' | undefined,
            })
      },
    })
  }
  const stringMap = {type: 'object', additionalProperties: {type: 'string'}}
  const numberMap = {type: 'object', additionalProperties: {type: 'number'}}
  legacy(
    'assetHealth.list',
    {},
    (a, expectedRevision) => delegated.assetHealth.list({expectedRevision}),
    [],
    true,
  )
  legacy(
    'assetHealth.repair',
    {
      assetId,
      action: {enum: ['retry', 'cache', 'backup', 'history', 'replace']},
      replacementId: assetId,
      revision: {type: 'integer', minimum: 0},
    },
    (a, expectedRevision) =>
      delegated.assetHealth.repair({
        expectedRevision,
        assetId: requireString(a, 'assetId'),
        action: requireString(a, 'action'),
        replacementId: a.replacementId as string | undefined,
        revision: a.revision as number | undefined,
      }),
    ['replacementId', 'revision'],
  )
  legacy(
    'bones.get',
    {assetId},
    (a, expectedRevision) =>
      delegated.bones.get({
        expectedRevision,
        assetId: requireString(a, 'assetId'),
      }),
    [],
    true,
  )
  const boneFields = {
    targetId: assetId,
    sourceId: assetId,
    overrides: stringMap,
  }
  legacy(
    'bones.preview',
    boneFields,
    (a, expectedRevision) =>
      delegated.bones.preview({
        expectedRevision,
        targetId: requireString(a, 'targetId'),
        sourceId: requireString(a, 'sourceId'),
        overrides: a.overrides as Record<string, string> | undefined,
      }),
    ['overrides'],
    true,
  )
  legacy(
    'bones.remove',
    {
      targetId: assetId,
      sourceId: assetId,
      version: {type: 'integer', minimum: 1},
    },
    (a, expectedRevision) =>
      delegated.bones.remove({
        expectedRevision,
        targetId: requireString(a, 'targetId'),
        sourceId: requireString(a, 'sourceId'),
        version: a.version as number,
      }),
  )
  legacy(
    'bones.map',
    {...boneFields, version: {type: 'integer', minimum: 0}},
    (a, expectedRevision) =>
      delegated.bones.map({
        expectedRevision,
        targetId: requireString(a, 'targetId'),
        sourceId: requireString(a, 'sourceId'),
        overrides: requireObject(a.overrides) as Record<string, string>,
        version: a.version as number,
      }),
  )
  legacy(
    'runtimeExtensions.catalog',
    {},
    (a, expectedRevision) =>
      delegated.runtimeExtensions.catalog({expectedRevision}),
    [],
    true,
  )
  legacy(
    'runtimeExtensions.list',
    {},
    (a, expectedRevision) =>
      delegated.runtimeExtensions.list({expectedRevision}),
    [],
    true,
  )
  legacy(
    'runtimeExtensions.run',
    {
      instanceId: assetId,
      extension: assetId,
      version: assetId,
      target: assetId,
      inputs: numberMap,
      seed: {type: 'number'},
      start: {type: 'number'},
      end: {type: 'number'},
      fps: {type: 'number'},
    },
    (a, expectedRevision) =>
      delegated.runtimeExtensions.run({
        expectedRevision,
        instanceId: requireString(a, 'instanceId'),
        extension: requireString(a, 'extension'),
        version: requireString(a, 'version'),
        target: requireString(a, 'target'),
        inputs: requireObject(a.inputs) as Record<string, number>,
        seed: a.seed as number,
        start: a.start as number,
        end: a.end as number,
        fps: a.fps as number,
      }),
  )
  for (const action of ['bake', 'pause', 'replay', 'remove'] as const)
    legacy(
      'runtimeExtensions.' + action,
      {instanceId: assetId},
      (a, expectedRevision) =>
        delegated.runtimeExtensions.change({
          expectedRevision,
          instanceId: requireString(a, 'instanceId'),
          action,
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
    'poses.saveCurrent',
    {objectId, name: modelName},
    (args, expectedRevision) =>
      delegated.poses.saveCurrent({
        expectedRevision,
        objectId: requireString(args, 'objectId'),
        name: args.name as string | undefined,
      }),
    ['name'],
  )
  legacy('poses.apply', {objectId, assetId}, (args, expectedRevision) =>
    delegated.poses.apply({
      expectedRevision,
      objectId: requireString(args, 'objectId'),
      assetId: requireString(args, 'assetId'),
    }),
  )
  legacy('poses.clear', {objectId}, (args, expectedRevision) =>
    delegated.poses.clear({
      expectedRevision,
      objectId: requireString(args, 'objectId'),
    }),
  )
  legacy(
    'poses.applyCustom',
    {objectId, bones: {type: 'object'}},
    (args, expectedRevision) =>
      delegated.poses.applyCustom({
        expectedRevision,
        objectId: requireString(args, 'objectId'),
        bones: requireObject(args.bones),
      }),
  )
  legacy(
    'poses.setGesture',
    {
      objectId,
      side: {enum: ['left', 'right']},
      assetId: {oneOf: [{type: 'string'}, {type: 'null'}]},
    },
    (args, expectedRevision) =>
      delegated.poses.setGesture({
        expectedRevision,
        objectId: requireString(args, 'objectId'),
        side: args.side as 'left' | 'right',
        assetId: args.assetId as string | null,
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
      objectId: {type: 'string', pattern: '^(camera|path|model|property):.+'},
      propPath: {
        type: 'array',
        minItems: 1,
        maxItems: 16,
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
  keyframe(
    'set',
    {
      at: seconds,
      value: {
        oneOf: [
          {type: 'number'},
          {
            type: 'string',
            description:
              'Text, registered asset ID, serialized pose or gesture',
          },
          {type: 'boolean'},
          {
            type: 'array',
            minItems: 4,
            maxItems: 4,
            items: {type: 'number', minimum: 0, maximum: 1},
          },
        ],
      },
      snap,
    },
    keys.set,
  )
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
              commands = patchCommands(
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
  function requireSpatialHost(): RemoteSpatialBridge {
    if (spatial === undefined)
      throw new AgentApiError(
        'CAPABILITY_UNAVAILABLE',
        '当前桥接未启用远程空间宿主',
        {
          details: {
            spatialCode: 'CAPABILITY_UNAVAILABLE',
            fallback: 'none',
          },
        },
      )
    return spatial
  }
  const spatialMetadata = {
    stateDomain: 'transport',
    errorCodes: SPATIAL_AGENT_ERROR_CODES,
  } as const
  registry.register({
    ...spatialMetadata,
    name: 'spatial.query',
    kind: 'query',
    undoable: 'none',
    inputSchema: spatialQuerySchema(),
    outputSchema: spatialResultSchema,
    validate: (value) => validateSpatialQueryArgs(value, 'spatial.query'),
    execute: (args, context) => {
      const host = requireSpatialHost()
      return host.query(args, {signal: context.signal})
    },
  })
  registry.register({
    ...spatialMetadata,
    name: 'spatial.solve',
    kind: 'query',
    undoable: 'none',
    inputSchema: spatialQuerySchema(),
    outputSchema: spatialResultSchema,
    validate: (value) => validateSpatialQueryArgs(value, 'spatial.solve'),
    execute: (args, context) => {
      const host = requireSpatialHost()
      return host.solve(args, {signal: context.signal})
    },
  })
  registry.register({
    ...spatialMetadata,
    name: 'spatial.apply',
    kind: 'mutation',
    undoable: 'single-step',
    completion: 'committed',
    inputSchema: spatialApplySchema(),
    outputSchema: spatialResultSchema,
    validate: validateSpatialApplyArgs,
    execute: (args, context) => {
      const host = requireSpatialHost()
      return host.apply(args, {signal: context.signal})
    },
  })
  for (const name of SPATIAL_BRIDGE_LIFECYCLE_COMMAND_NAMES)
    registry.register({
      ...spatialMetadata,
      name,
      kind: 'mutation',
      undoable: name === 'spatial.commit' ? 'single-step' : 'none',
      completion: SPATIAL_BRIDGE_LIFECYCLE_SEMANTICS[name].completion,
      inputSchema: spatialLifecycleInputSchema(),
      outputSchema: spatialLifecycleOutputSchema(),
      validate: (value) =>
        value === undefined ? {} : requireKnownFields(value, {}),
      execute: (_, context) => {
        const host = requireSpatialHost()
        if (name === 'spatial.commit')
          return host.commit({signal: context.signal})
        if (name === 'spatial.cancel')
          return host.cancel({signal: context.signal})
        return host.recover({signal: context.signal})
      },
    })
  return registry
}
