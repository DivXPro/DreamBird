/**
 * models.create(2026-10-17,Task 8):从模型资产直接创建到指定位置。
 *
 * 执行顺序:assertActive → project.ready → Library 取条目
 * (缺失 ASSET_NOT_FOUND / 非模型 INVALID_ARGUMENT) → expectedRevision
 * 乐观并发(任何副作用之前) → Scene Runtime createModel handler
 * (未绑定 SCENE_UNAVAILABLE;生产由 WorkbenchViewport 绑定,转发
 * placeLibraryEntryAt) → 等 persisted(completion:mounted;失败
 * RESOURCE_LOAD_FAILED,期间 dispose 优先映射 API_DISPOSED) →
 * resolver 复核注册表与 SheetObject 双双可见(脱节 = INTERNAL_ERROR,
 * 不静默成功)。
 *
 * 撤销粒度:PlacedModelCore 的注册表提交是单个 scrub commit,整个命令
 * 对历史只呈现一步(undoable:single-step)。
 */
import {AgentApiError} from '../errors'
import type {AgentCommandRegistry} from '../registry'
import type {AgentRuntime} from '../runtime'
import {formatSceneObjectId, parseSceneObjectId} from '../objectIds'
import {getSceneObjectSummary} from '../objectResolver'
import {retryPlacement} from '../../PlacementManager'
import type {JsonSchema, SceneObjectId, Vec3} from '../types'
import {
  optionalPlacementName,
  requireFiniteNumber,
  requireObject,
  requireString,
  requireVec3,
} from '../validation'
import type {ModelEntry} from '../../assetLibrary/types'

declare module '../runtime' {
  interface AgentSceneRuntimeHandlers {
    /**
     * 把库模型条目放置到指定位置(WorkbenchViewport 绑定,转发
     * placeLibraryEntryAt):同步生成 key、创建挂载 waiter、设置 pending
     * 条目,立即返回;persisted 在注册表提交 + pending 清理后兑现,
     * 挂载/加载失败或提前卸载时拒绝。
     */
    createModel(args: {entry: ModelEntry; position: Vec3; name?: string}): {
      key: string
      persisted: Promise<void>
    }
  }
}

/** 模型门面(Task 15 由同名命令转发实现) */
export type ModelsApi = {
  create(args: {
    assetId: string
    position: Vec3
    name?: string
    expectedRevision?: number
  }): Promise<{objectId: SceneObjectId; revision: number}>
  retry(args: {
    objectId: string
    expectedRevision?: number
  }): Promise<{revision: number}>
  replace(args: {
    objectId: string
    assetId: string
    expectedRevision?: number
  }): Promise<{revision: number}>
}

type CreateArgs = {
  assetId: string
  position: Vec3
  name?: string
  expectedRevision?: number
}

const vec3Schema: JsonSchema = {
  type: 'object',
  properties: {
    x: {type: 'number'},
    y: {type: 'number'},
    z: {type: 'number'},
  },
  required: ['x', 'y', 'z'],
  additionalProperties: false,
}

const createInput: JsonSchema = {
  type: 'object',
  properties: {
    assetId: {
      type: 'string',
      description:
        '模型资产 ID。相同物件共用此 ID，每个场景实例单独调用 models.create',
    },
    name: {
      type: 'string',
      description: '场景物件名称',
      minLength: 1,
      maxLength: 120,
    },
    position: {...vec3Schema, description: '创建位置(世界坐标)'},
    expectedRevision: {
      type: 'number',
      description: '乐观并发:读取场景时的 revision',
    },
  },
  required: ['assetId', 'position'],
  additionalProperties: false,
}

const createOutput: JsonSchema = {
  type: 'object',
  properties: {
    objectId: {type: 'string', description: '带类型场景对象 ID,model:<key>'},
    revision: {type: 'number'},
  },
  required: ['objectId', 'revision'],
}

function validateCreate(value: unknown): CreateArgs {
  const args = requireObject(value)
  const assetId = requireString(args, 'assetId')
  const position = requireVec3(args.position)
  let expectedRevision: number | undefined
  if (args.expectedRevision !== undefined) {
    expectedRevision = requireFiniteNumber(
      args.expectedRevision,
      'expectedRevision',
    )
  }
  return {
    assetId,
    position,
    expectedRevision,
    name: optionalPlacementName(args),
  }
}

export function registerModelCommands(
  registry: AgentCommandRegistry,
  runtime: AgentRuntime,
): void {
  registry.register<CreateArgs, {objectId: SceneObjectId; revision: number}>({
    name: 'models.create',
    kind: 'mutation',
    stateDomain: 'project',
    undoable: 'single-step',
    completion: 'mounted',
    inputSchema: createInput,
    outputSchema: createOutput,
    errorCodes: [
      'API_DISPOSED',
      'INVALID_ARGUMENT',
      'ASSET_NOT_FOUND',
      'REVISION_CONFLICT',
      'SCENE_UNAVAILABLE',
      'RESOURCE_LOAD_FAILED',
      'INTERNAL_ERROR',
    ],
    validate: validateCreate,
    execute: async (args) => {
      runtime.assertActive()
      // 资产读取与就绪等待都在副作用之前(事务外异步准备,spec 8.6.1)
      await runtime.project.ready
      const entry = await runtime.library.getEntry(args.assetId)
      if (!entry) {
        throw new AgentApiError(
          'ASSET_NOT_FOUND',
          `资产不存在: ${args.assetId}`,
          {
            details: {assetId: args.assetId},
          },
        )
      }
      if (entry.kind !== 'model') {
        throw new AgentApiError(
          'INVALID_ARGUMENT',
          `资产 ${args.assetId} 不是模型(kind: ${entry.kind})`,
          {details: {assetId: args.assetId, kind: entry.kind}},
        )
      }
      // 乐观并发:先于任何副作用(setPendingEntry 经 handler 触发)
      if (args.expectedRevision !== undefined) {
        runtime.assertRevision(args.expectedRevision)
      }
      const createModel = runtime.handlers.createModel
      if (!createModel) {
        throw new AgentApiError(
          'SCENE_UNAVAILABLE',
          'Scene Runtime 未绑定 createModel,无法创建模型',
        )
      }
      const placed = createModel({
        entry,
        position: args.position,
        ...(args.name === undefined ? {} : {name: args.name}),
      })
      try {
        await placed.persisted
      } catch (error) {
        // dispose 优先于挂载失败:会话已销毁时统一 API_DISPOSED
        runtime.assertActive()
        throw new AgentApiError(
          'RESOURCE_LOAD_FAILED',
          `模型挂载失败: ${entry.name}`,
          {
            details: {
              assetId: args.assetId,
              cause: error instanceof Error ? error.message : String(error),
            },
          },
        )
      }
      runtime.assertActive()
      const objectId = formatSceneObjectId('model', placed.key)
      // persisted 兑现后注册表与 SheetObject 必须双双可见;
      // 任何脱节都是内部不变量被破坏,不是调用方的「对象不存在」
      let mounted: boolean
      try {
        mounted = getSceneObjectSummary(runtime.sheet, objectId).mounted
      } catch (error) {
        throw new AgentApiError(
          'INTERNAL_ERROR',
          `放置已提交但场景对象不可见: ${objectId}`,
          {
            details: {
              objectId,
              cause: error instanceof Error ? error.message : String(error),
            },
          },
        )
      }
      if (!mounted) {
        throw new AgentApiError(
          'INTERNAL_ERROR',
          `放置已提交但 SheetObject 未登记: ${objectId}`,
          {details: {objectId}},
        )
      }
      return {objectId, revision: await runtime.nextRevision()}
    },
  })

  const recoveryInput = {
    type: 'object',
    properties: {
      objectId: {type: 'string'},
      expectedRevision: {type: 'number'},
    },
    required: ['objectId'],
    additionalProperties: false,
  } as JsonSchema
  const revisionOutput = {
    type: 'object',
    properties: {revision: {type: 'number'}},
    required: ['revision'],
  } as JsonSchema
  const validateRecovery = (value: unknown) => {
    const args = requireObject(value)
    return {
      objectId: requireString(args, 'objectId'),
      expectedRevision: optionalRecoveryRevision(args.expectedRevision),
    }
  }
  const recover = (
    objectId: string,
    expectedRevision: number | undefined,
    replacementEntryId?: string,
  ) => {
    getSceneObjectSummary(runtime.sheet, objectId)
    const {key} = parseSceneObjectId(objectId)
    if (expectedRevision !== undefined) runtime.assertRevision(expectedRevision)
    if (!retryPlacement(runtime.sheet, key, replacementEntryId)) {
      throw new AgentApiError(
        'SCENE_UNAVAILABLE',
        'Workbench 不可用,无法重试模型加载',
      )
    }
  }

  registry.register<
    {objectId: string; expectedRevision?: number},
    {revision: number}
  >({
    name: 'models.retry',
    kind: 'mutation',
    stateDomain: 'project',
    undoable: 'single-step',
    completion: 'committed',
    inputSchema: recoveryInput,
    outputSchema: revisionOutput,
    errorCodes: [
      'API_DISPOSED',
      'INVALID_ARGUMENT',
      'OBJECT_NOT_FOUND',
      'REVISION_CONFLICT',
      'SCENE_UNAVAILABLE',
    ],
    validate: validateRecovery,
    execute: async ({objectId, expectedRevision}) => {
      runtime.assertActive()
      recover(objectId, expectedRevision)
      return {revision: await runtime.nextRevision()}
    },
  })

  registry.register<
    {objectId: string; assetId: string; expectedRevision?: number},
    {revision: number}
  >({
    name: 'models.replace',
    kind: 'mutation',
    stateDomain: 'project',
    undoable: 'single-step',
    completion: 'committed',
    inputSchema: {
      ...recoveryInput,
      properties: {...recoveryInput.properties, assetId: {type: 'string'}},
      required: ['objectId', 'assetId'],
    },
    outputSchema: revisionOutput,
    errorCodes: [
      'API_DISPOSED',
      'INVALID_ARGUMENT',
      'ASSET_NOT_FOUND',
      'OBJECT_NOT_FOUND',
      'REVISION_CONFLICT',
      'SCENE_UNAVAILABLE',
    ],
    validate: (value) => ({
      ...validateRecovery(value),
      assetId: requireString(requireObject(value), 'assetId'),
    }),
    execute: async ({objectId, assetId, expectedRevision}) => {
      runtime.assertActive()
      const entry = await runtime.library.getEntry(assetId)
      if (!entry) {
        throw new AgentApiError('ASSET_NOT_FOUND', `资产不存在: ${assetId}`, {
          details: {assetId},
        })
      }
      if (entry.kind !== 'model') {
        throw new AgentApiError('INVALID_ARGUMENT', `资产 ${assetId} 不是模型`)
      }
      recover(objectId, expectedRevision, assetId)
      return {revision: await runtime.nextRevision()}
    },
  })
}

function optionalRecoveryRevision(value: unknown): number | undefined {
  return value === undefined
    ? undefined
    : requireFiniteNumber(value, 'expectedRevision')
}
