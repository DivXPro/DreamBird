import {topologyOf} from '../../modeling/mesh'
import {privateAPI, val} from '@dreamerbird/core'
import type {WritableLibrarySource} from '../../assetLibrary/source'
import {snapshotBody, saveBody} from '../../modeling/bake'
import {getSolid} from '../../modeling/output'
import {getExportRenderContext} from '../../videoExport/exportRenderContext'
import {withExactFrame} from '../../videoExport/previsExporter'
import {AgentApiError} from '../errors'
import {parseSceneObjectId} from '../objectIds'
import type {AgentCommandRegistry} from '../registry'
import type {AgentRuntime} from '../runtime'
import type {SceneObjectId} from '../types'
import {getSceneExportController} from '../runtime/exportRuntime'
import {
  optionalPlacementName,
  requireFiniteNumber,
  requireKnownFields,
  requireString,
} from '../validation'
import {mapLibraryError} from './assets'

export type BakeAssetArgs = {
  objectId: SceneObjectId
  name: string
  frame: number
}
type BakeResult = {assetId: string; name: string; frame: number}

const properties = {
  objectId: {type: 'string', description: '可编辑实体的 model: 对象 ID'},
  name: {type: 'string', description: '静态模型名称'},
  frame: {type: 'integer', description: '时间轴帧号，从 0 开始'},
}

function validate(input: unknown) {
  const args = requireKnownFields(input, properties)
  const {kind, key} = parseSceneObjectId(requireString(args, 'objectId'))
  if (kind !== 'model')
    throw new AgentApiError('INVALID_ID_KIND', '仅支持实体模型')
  const name = optionalPlacementName(args)
  const frame = requireFiniteNumber(args.frame, 'frame')
  if (!name || !Number.isSafeInteger(frame) || frame < 0)
    throw new AgentApiError('INVALID_ARGUMENT', '需要名称和非负整数帧号')
  return {key, name, frame}
}

// The exact frame lock can be released before encoding. Keep overlapping
// saves from racing the duplicate check on the same writable source.
const saving = new WeakSet<WritableLibrarySource>()

export function registerBakeAssetCommand(
  registry: AgentCommandRegistry,
  runtime: AgentRuntime,
) {
  registry.register<ReturnType<typeof validate>, {jobId: string}>({
    name: 'modeling.bakeAsset',
    kind: 'job',
    stateDomain: 'asset',
    undoable: 'none',
    completion: 'loaded',
    cancelable: true,
    inputSchema: {
      type: 'object',
      properties,
      required: Object.keys(properties),
      additionalProperties: false,
    },
    outputSchema: {
      type: 'object',
      properties: {jobId: {type: 'string'}},
      required: ['jobId'],
    },
    jobResultSchema: {
      type: 'object',
      properties: {
        assetId: {type: 'string'},
        name: properties.name,
        frame: properties.frame,
      },
      required: ['assetId', 'name', 'frame'],
    },
    errorCodes: [
      'API_DISPOSED',
      'SCENE_UNAVAILABLE',
      'CAPABILITY_UNAVAILABLE',
      'RESOURCE_LOAD_FAILED',
      'FORBIDDEN',
      'INVALID_ARGUMENT',
      'INVALID_ID_KIND',
      'OBJECT_NOT_FOUND',
      'INVALID_STATE',
      'JOB_CANCELLED',
      'STORAGE_ERROR',
      'NETWORK_ERROR',
      'INTERNAL_ERROR',
    ],
    validate,
    execute: async ({key, name, frame}) => {
      runtime.assertCurrent()
      const {
        library,
        sheet: {sequence},
      } = runtime
      const {writable} = library
      if (!writable)
        throw new AgentApiError('INVALID_STATE', '未配置可写资产库')
      const modeling = runtime.handlers.modeling
      if (!modeling)
        throw new AgentApiError('SCENE_UNAVAILABLE', '场景未绑定建模服务')
      const writableNow = modeling.writeGuard(() => runtime.assertCurrent())
      writableNow()
      if (saving.has(writable))
        throw new AgentApiError('INVALID_STATE', '已有模型正在入库', {
          retryable: true,
        })
      const time = frame / privateAPI(sequence).subUnitsPerUnit
      if (time > val(sequence.pointer.length))
        throw new AgentApiError('INVALID_ARGUMENT', '帧号超出时间轴范围')
      const context = getExportRenderContext()
      if (!context) throw new AgentApiError('SCENE_UNAVAILABLE', '场景未挂载')
      getSceneExportController()?.assertCanStart()
      const solid = getSolid(context.scene, key)
      if (!solid || solid.controller.object.sheet.sequence !== sequence)
        throw new AgentApiError('OBJECT_NOT_FOUND', '找不到已挂载的实体模型')
      saving.add(writable)
      const {jobId} = runtime.jobs.start<BakeResult>({
        kind: 'modeling.bakeAsset',
        cancelable: true,
        execute: async ({signal, update}) => {
          const check = () => {
            if (signal.aborted)
              throw new AgentApiError('JOB_CANCELLED', '已取消模型入库')
            writableNow()
            if (
              getExportRenderContext() !== context ||
              getSolid(context.scene, key) !== solid
            )
              throw new AgentApiError('SCENE_UNAVAILABLE', '实体或场景已卸载')
          }
          try {
            const body = await withExactFrame(
              context,
              sequence,
              time * 1000,
              frame,
              signal,
              () => {
                check()
                const packet = topologyOf(solid.mesh.geometry)
                if (
                  packet?.wires ||
                  (packet?.editable && !packet.editable.diagnostics.solid)
                )
                  throw new AgentApiError(
                    'INVALID_STATE',
                    '模型入库需要闭合实体，请先分离独立点边并修复开放或非流形区域',
                  )
                return snapshotBody(solid.mesh)
              },
              key,
            )
            update({progress: 0.5})
            const entry = await saveBody(library, body, name, check)
            update({phase: 'loaded'})
            return {assetId: entry.id, name: entry.name, frame}
          } catch (error) {
            throw mapLibraryError(error)
          } finally {
            saving.delete(writable)
          }
        },
      })
      return {jobId}
    },
  })
}
