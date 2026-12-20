import {
  validateMotion,
  type MotionTool,
  type MotionResult,
} from '../commands/motionSchema'
import type {EntryKind, LibraryEntry} from '../../assetLibrary/types'
import {
  rootMotionOptions,
  type RootMotionSettings,
} from '../../rootMotion/types'
import {
  validateStillExportArgs,
  validateVideoExportArgs,
} from '../../videoExport/previsTypes'
import {
  maxBatch,
  type ModelingBase,
  type ModelingOp,
} from '../../modeling/edits'
import {multiTopologyBatch} from '../commands/topology'
import type {MaterialValues} from '../../materials/types'
import type {WorkbenchApi} from '../api'
import {optionalPlacementName} from '../validation'
import {PRIMITIVE_KINDS, type PrimitiveKind} from '../../primitives'
import {initialSolid} from '../commands/modeling'
import {validOpening} from '../../modeling/document'
import {validFeatureQuery} from '../../modeling/featureQuery'
import type {PipePlan, PipeResult} from '../commands/pipe'
import {
  SPATIAL_QUERY_OPERATIONS,
  SPATIAL_SOLVE_OPERATIONS,
} from '../../spatial/commandEngine'
import type {SpatialCommandResult} from '../../spatial/dto'
import {validateSpatialApplyArgs, validateSpatialQueryArgs} from '../spatialDto'
import {AgentApiError, asAgentApiError} from '../errors'
import {parseSceneObjectId} from '../objectIds'
import type {AgentCommandRegistry} from '../registry'
import type {AgentRuntime} from '../runtime'
import type {
  CommandContext,
  SceneObjectId,
  SceneObjectKind,
  Vec3,
} from '../types'
import {invalid, type Call} from './parser'
import {
  actionStep,
  applyPoseStep,
  poseStep,
  stripBlend,
  stripFields,
  trackBlend,
  layerFields,
} from './animation'

const motionSteps = new Map<string, MotionTool>([
  ['auto_key', 'autoKey'],
  ['pending_poses', 'pending'],
  ['pose_status', 'status'],
  ['ik_contact', 'contact'],
  ['list_contacts', 'contacts'],
  ['bake_motion', 'bake'],
  ['match_motion', 'align'],
  ['motion_path', 'trajectory'],
  ['display_path', 'pathDisplay'],
  ['move_path_key', 'movePoint'],
  ['refine_action', 'refine'],
])

type Domain = Exclude<keyof WorkbenchApi, 'pipe'>
type Command<D extends Domain, K extends keyof WorkbenchApi[D]> = Extract<
  WorkbenchApi[D][K],
  (...args: never[]) => Promise<unknown>
>
type Strip = Awaited<ReturnType<WorkbenchApi['animationStrips']['insert']>>
type Step = () => Promise<unknown>
const origin = {x: 0, y: 0, z: 0}
const radians = Math.PI / 180

// Only statically selected domain commands may run, through the same validation,
// revision checks and handlers as direct JS and HTTP calls.
export async function runScenePipe<E extends boolean>(
  registry: AgentCommandRegistry,
  runtime: AgentRuntime,
  context: CommandContext,
  calls: Call[],
  execute: E,
  expectedRevision = runtime.revision,
): Promise<E extends true ? PipeResult : PipePlan> {
  const bindings = new Map<string, SceneObjectKind>()
  // Compile names before any writes, including trailing | name(...) metadata.
  const placements = new Map<string, {name?: string}>()
  const meshes = new Map<string, string>()
  const dirtyMeshes = new Set<string>()
  const existingMeshes = new Set<string>()
  const keys = new Map<string, number[]>()
  const animated = new Set<string>()
  const strips = new Map<string, Strip>()
  const library = new Map<EntryKind, LibraryEntry[]>()
  const assets = new Set<string>()
  const actions: Step[] = []
  const result: PipeResult = {
    revision: expectedRevision,
    steps: calls.length,
    assetIds: [],
    objects: {},
    stripIds: [],
    clipIds: [],
    jobIds: [],
  }
  let current = calls[0]
  let completed = 0
  function guard() {
    runtime.assertCurrent()
    if (context.signal.aborted)
      throw new AgentApiError('JOB_CANCELLED', 'Pipe 已中止')
    runtime.assertRevision(result.revision)
  }
  function recordSpatial(value: SpatialCommandResult) {
    ;(result.spatial ??= []).push(value)
  }
  async function call<
    D extends Domain,
    K extends keyof WorkbenchApi[D] & string,
  >(
    domain: D,
    method: K,
    ...args: Parameters<Command<D, K>>
  ): Promise<Awaited<ReturnType<Command<D, K>>>> {
    guard()
    const value = await registry.execute(
      domain + '.' + method,
      args[0],
      context,
    )
    if (
      value &&
      typeof value === 'object' &&
      'revision' in value &&
      typeof value.revision === 'number'
    )
      result.revision = value.revision
    return value as Awaited<ReturnType<Command<D, K>>>
  }
  async function asset(kind: EntryKind, name: string) {
    const entries = library.get(kind) ?? (await call('assets', 'list', {kind}))
    library.set(kind, entries)
    const exact = entries.find((entry) => entry.id === name)
    const matches = exact
      ? [exact]
      : entries.filter((entry) => entry.name === name)
    if (!matches.length)
      throw new AgentApiError('ASSET_NOT_FOUND', kind + ' 资产不存在 ' + name)
    if (matches.length > 1) invalid(current, '资产重名，请使用资产 ID ' + name)
    assets.add(matches[0].id)
    return matches[0].id
  }
  async function waitForMotion(objectId: SceneObjectId, strip: Strip) {
    const deadline = Date.now() + 15000
    for (;;) {
      const motion = await call('animationStrips', 'inspectRootMotion', {
        objectId,
        stripId: strip.stripId,
        timeMs: (strip.startMs + strip.endMs) / 2,
      })
      if (motion.status === 'ready') return
      if (motion.status !== 'loading' || Date.now() >= deadline)
        throw new AgentApiError(
          'RESOURCE_LOAD_FAILED',
          '骨骼动画无法加载或已超时',
          {details: motion.diagnostics},
        )
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
  }

  // Compile the whole script before invoking the first write. Resolved asset IDs
  // are captured here, while IDs from constructors are only known at execution.
  async function prepare(op: Call): Promise<Step> {
    const {args, options, binding, target, text} = op
    function check(count: number, allowed: string[] = []) {
      if (args.length !== count)
        invalid(op, text + ' 需要 ' + count + ' 个位置参数')
      for (const key of options.keys())
        if (!allowed.includes(key)) invalid(op, '未知参数 ' + key)
    }
    function string(value: unknown) {
      if (typeof value !== 'string' || !value.trim())
        invalid(op, '需要非空字符串')
      return value
    }
    function number(value: unknown, min = -Infinity, max = Infinity) {
      if (typeof value !== 'number' || value < min || value > max)
        invalid(op, '数值无效或超出范围')
      return value
    }
    function vector(values: unknown, factor = 1): Vec3 {
      if (!Array.isArray(values) || values.length !== 3)
        invalid(op, '需要三维坐标')
      const [x, y, z] = values.map((v) => number(v) * factor)
      return {x, y, z}
    }
    function seconds(value: unknown) {
      return number(value, 0, Number.MAX_SAFE_INTEGER / 1000)
    }
    function track() {
      const prop = string(args[0])
      if (
        !/^(position|rotation|scale)\.[xyz]$/.test(prop) &&
        !(prop === 'fov' && kind === 'camera')
      )
        invalid(op, '需要数值轨道，如 position.x 或相机 fov')
      return prop.split('.')
    }
    function jsonObject(
      value: unknown,
      label: string,
    ): Record<string, unknown> {
      let parsed: unknown
      try {
        parsed = JSON.parse(string(value))
      } catch {
        invalid(op, label + ' JSON 无效')
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
        invalid(op, label + ' 必须是 JSON 对象')
      return parsed as Record<string, unknown>
    }

    function placement(label: unknown) {
      if (label === undefined) return {}
      try {
        return {name: optionalPlacementName({name: string(label)})}
      } catch {
        invalid(op, 'name 必须是 1–120 字符的场景物件名称')
      }
    }
    if (binding) {
      if (bindings.has(binding)) invalid(op, '变量已定义 ' + binding)
      switch (text) {
        case 'model': {
          check(1)
          const assetId = await asset('model', string(args[0]))
          bindings.set(binding, 'model')
          return async () => {
            result.objects[binding] = (
              await call('models', 'create', {
                assetId,
                position: origin,
                expectedRevision: result.revision,
              })
            ).objectId
          }
        }
        case 'object': {
          check(1)
          const id = string(args[0])
          const {kind} = parseSceneObjectId(id)
          const object = await call('objects', 'get', {
            objectId: id as SceneObjectId,
          })
          bindings.set(binding, kind)
          if (kind === 'model') {
            meshes.set(binding, object.id)
            existingMeshes.add(binding)
          }
          return async () => {
            result.objects[binding] = object.id
          }
        }
        case 'primitive': {
          check(1, ['name'])
          const kind = string(args[0]) as PrimitiveKind
          if (!PRIMITIVE_KINDS.includes(kind))
            invalid(op, '未知基础几何体类型 ' + kind)
          placements.set(binding, placement(options.get('name')))
          bindings.set(binding, 'model')
          return async () => {
            result.objects[binding] = (
              await call('primitives', 'create', {
                kind,
                position: origin,
                ...placements.get(binding),
                expectedRevision: result.revision,
              })
            ).objectId
          }
        }
        case 'wall': {
          check(3, ['name'])
          const size: [number, number, number] = [
            number(args[0], 0),
            number(args[1], 0),
            number(args[2], 0),
          ]
          const base: ModelingBase = {
            kind: 'box',
            id: 'box',
            size,
            anchor: 'bottomCenter',
          }
          initialSolid(base)
          placements.set(binding, placement(options.get('name')))
          const capabilities = await call('modeling', 'capabilities')
          if (capabilities.readOnlyReason)
            throw new AgentApiError(
              'CAPABILITY_UNAVAILABLE',
              capabilities.readOnlyReason,
            )
          bindings.set(binding, 'model')
          meshes.set(binding, binding)
          return async () => {
            result.objects[binding] = (
              await call('modeling', 'create', {
                base,
                ...placements.get(binding),
                expectedRevision: result.revision,
              })
            ).objectId
          }
        }
        case 'mesh':
        case 'solid': {
          const empty = text === 'mesh'
          check(empty ? 0 : 1, ['name'])
          placements.set(binding, placement(options.get('name')))
          const code = empty ? undefined : string(args[0])
          const base: ModelingBase = empty
            ? {kind: 'mesh'}
            : {
                kind: 'box',
                id: 'box',
                size: [1, 1, 1],
                anchor: 'bottomCenter',
              }
          initialSolid(base, code)
          const capabilities = await call('modeling', 'capabilities')
          if (capabilities.readOnlyReason)
            throw new AgentApiError(
              'CAPABILITY_UNAVAILABLE',
              capabilities.readOnlyReason,
            )
          bindings.set(binding, 'model')
          meshes.set(binding, binding)
          return async () => {
            const part = await call('modeling', 'create', {
              base,
              ...placements.get(binding),
              ...(code === undefined ? {} : {recipe: code}),
              expectedRevision: result.revision,
            })
            result.objects[binding] = part.objectId
          }
        }
        case 'path': {
          check(1)
          if (!Array.isArray(args[0]) || args[0].length < 2)
            invalid(op, '路径至少需要两个控制点')
          const points = args[0].map((p) => vector(p))
          bindings.set(binding, 'path')
          return async () => {
            result.objects[binding] = (
              await call('paths', 'create', {
                at: origin,
                points,
                expectedRevision: result.revision,
              })
            ).pathId
          }
        }
        case 'camera':
          check(0)
          bindings.set(binding, 'camera')
          return async () => {
            result.objects[binding] = (
              await call('cameras', 'create', {
                transform: {position: origin, rotation: origin},
                expectedRevision: result.revision,
              })
            ).objectId
          }
        default:
          invalid(op, '未知对象构造器 ' + text)
      }
    }
    if (!target) {
      switch (text) {
        case 'meshKnife': {
          check(2)
          const [ref, paths] = args
          if (
            typeof ref !== 'object' ||
            !('ref' in ref) ||
            !meshes.has(ref.ref)
          )
            invalid(op, '需要网格对象变量')
          if (!Array.isArray(paths) || !paths.length || paths.length > maxBatch)
            invalid(op, '切割路径数量无效')
          const ops = paths.map((points, i) => {
            if (
              !Array.isArray(points) ||
              points.length < 2 ||
              points.length > 512
            )
              invalid(op, '每条切割路径需要 2 至 512 个点')
            const anchors = points.flatMap((p) => {
              const {x, y, z} = vector(p)
              return [x, y, z]
            })
            return {
              op: 'append' as const,
              modifier: {
                id: 'op' + (i + 1),
                enabled: true,
                kind: 'meshEdit' as const,
                op: 'knife' as const,
                anchors,
              },
            }
          })
          const {readOnlyReason} = await call('modeling', 'capabilities')
          if (readOnlyReason)
            throw new AgentApiError('CAPABILITY_UNAVAILABLE', readOnlyReason)
          return async () => {
            const objectId = result.objects[ref.ref]
            const expectedRevision = result.revision
            const {inputHash, modifiers} = await call('modeling', 'inspect', {
              objectId,
              limit: 1,
            })
            runtime.assertRevision(expectedRevision)
            const used = new Set(modifiers.map((m) => m.id))
            let next = 1
            for (const {modifier} of ops) {
              while (used.has('op' + next)) next++
              modifier.id = 'op' + next++
            }
            return call('modeling', 'apply', {
              objectId,
              expectedRevision,
              expectedInputHash: inputHash,
              ops,
            })
          }
        }
        case 'meshJoin':
        case 'meshSeparate':
        case 'meshEdit': {
          const edit = text === 'meshEdit'
          const separate = text === 'meshSeparate'
          check(edit ? 2 : 1)
          const refs = separate ? [args[0]] : args[0]
          const batches = args[1]
          if (
            !Array.isArray(refs) ||
            refs.length < (separate ? 1 : 2) ||
            refs.length > maxBatch ||
            (edit &&
              (!Array.isArray(batches) || refs.length !== batches.length))
          )
            invalid(
              op,
              '需要不同的网格对象，批量编辑时每个对象需对应一组拓扑操作',
            )
          const seen = new Set<string>()
          const entries = refs.map((ref, i) => {
            if (typeof ref !== 'object' || !('ref' in ref))
              invalid(op, '需要对象变量')
            const id = meshes.get(ref.ref)
            if (!id || seen.has(id))
              invalid(op, '需要不同的网格对象 ' + ref.ref)
            seen.add(id)
            if (!Array.isArray(batches)) return {name: ref.ref, ops: []}
            const json = string(batches[i])
            try {
              return {name: ref.ref, ops: multiTopologyBatch(JSON.parse(json))}
            } catch (error) {
              invalid(op, ref.ref + ' 拓扑操作无效 ' + String(error))
            }
          })
          const capabilities = await call('modeling', 'capabilities')
          if (capabilities.readOnlyReason)
            throw new AgentApiError(
              'CAPABILITY_UNAVAILABLE',
              capabilities.readOnlyReason,
            )
          return async () => {
            const expectedRevision = result.revision
            const targets = []
            for (const {name} of entries) {
              const objectId = result.objects[name]
              const view = await call('modeling', 'inspect', {
                objectId,
                topology: true,
                limit: 1,
              })
              runtime.assertRevision(expectedRevision)
              if (!view.topology) invalid(op, '无法读取网格 ' + name)
              targets.push({
                objectId,
                expectedInputHash: view.inputHash,
                expectedGeneration: view.topology.mesh.generation,
              })
            }
            if (edit)
              return call('modeling', 'applyMulti', {
                expectedRevision,
                targets: targets.map((target, i) => ({
                  ...target,
                  ops: entries[i].ops,
                })),
              })
            const [active, ...others] = targets
            const receipt = await call('modeling', 'apply', {
              ...active,
              expectedRevision,
              ops: separate
                ? [{op: 'separate', mode: 'sources' as const}]
                : [{op: 'join', targets: others}],
            })
            for (const {name} of entries.slice(1)) delete result.objects[name]
            return receipt
          }
        }
        case 'inspect_context': {
          check(0)
          // Keep inspection isolated: the result describes one instant and is
          // also available during a busy gesture through pipe.validate.
          if (calls.length !== 1) invalid(op, 'inspect_context 必须单独使用')
          result.context = await call('context', 'inspect')
          return async () => {
            result.context = await call('context', 'inspect')
          }
        }
        case 'require_context': {
          check(0, ['mode', 'selectionCount', 'operator', 'region'])
          if (op !== calls[0] || !options.size)
            invalid(op, 'require_context 必须是首句，且至少指定一个条件')
          const mode = options.has('mode')
            ? string(options.get('mode'))
            : undefined
          const region = options.has('region')
            ? string(options.get('region'))
            : undefined
          const operator = options.has('operator')
            ? string(options.get('operator'))
            : undefined
          const selectionCount = options.has('selectionCount')
            ? number(options.get('selectionCount'), 0)
            : undefined
          if (
            selectionCount !== undefined &&
            !Number.isSafeInteger(selectionCount)
          )
            invalid(op, 'selectionCount 需要非负整数')

          // Session state may change while resolving assets without changing
          // the project revision. Recheck before applying the first edit.
          const verify = async () => {
            const actual = await call('context', 'inspect')
            if (
              actual.busy ||
              (mode !== undefined && actual.mode !== mode) ||
              (region !== undefined && actual.region !== region) ||
              (operator !== undefined &&
                !actual.operators.includes(operator)) ||
              (selectionCount !== undefined &&
                actual.selectionCount !== selectionCount)
            )
              throw new AgentApiError(
                'INVALID_STATE',
                '当前交互上下文不满足脚本条件',
                {
                  details: {expected: Object.fromEntries(options), actual},
                },
              )
          }
          await verify()
          return verify
        }
        case 'spatial_query':
        case 'spatial_solve': {
          if (args.length < 1 || args.length > 2)
            invalid(op, text + ' 需要操作名与可选输入 JSON')
          for (const key of options.keys())
            if (key !== 'time' && key !== 'budgetJson')
              invalid(op, '未知参数 ' + key)
          const operation = string(args[0])
          const supported: readonly string[] =
            text === 'spatial_query'
              ? SPATIAL_QUERY_OPERATIONS
              : SPATIAL_SOLVE_OPERATIONS
          if (!supported.includes(operation))
            invalid(op, text + ' 不支持操作 ' + operation)
          const input =
            args[1] === undefined ? {} : jsonObject(args[1], '空间输入')
          const time = options.has('time')
            ? number(options.get('time'))
            : undefined
          const budget = options.has('budgetJson')
            ? jsonObject(options.get('budgetJson'), 'budgetJson')
            : undefined
          const request = validateSpatialQueryArgs(
            {
              operation,
              input,
              ...(time === undefined ? {} : {time}),
              ...(budget === undefined ? {} : {budget}),
            },
            text,
          )
          const method = text === 'spatial_query' ? 'query' : 'solve'
          const run = async () => {
            const value = (await call('spatial', method, {
              ...request,
              expectedRevision: result.revision,
            })) as SpatialCommandResult
            recordSpatial(value)
            return value
          }
          if (!execute) await run()
          return execute ? run : async () => {}
        }
        case 'spatial_apply': {
          check(1, ['mode'])
          const modeValue = options.has('mode')
            ? string(options.get('mode'))
            : 'submit'
          if (modeValue !== 'submit' && modeValue !== 'preflight')
            invalid(op, 'spatial_apply mode 仅支持 submit 或 preflight')
          const input = jsonObject(args[0], '空间提案')
          const isResult =
            'command' in input &&
            typeof input.command === 'string' &&
            input.command.startsWith('spatial.')
          const status = isResult ? input.status : input.status
          if (
            status !== undefined &&
            status !== 'COMPLETE' &&
            status !== 'placed'
          )
            throw new AgentApiError(
              'INVALID_STATE',
              `空间方案状态 ${String(status)} 不可执行`,
              {details: {status}},
            )
          const proposal = isResult ? input.proposal : input
          if (isResult && !proposal)
            throw new AgentApiError(
              'INVALID_STATE',
              '空间求解结果未包含可执行提案',
            )
          const parsed = validateSpatialApplyArgs({
            proposal,
            expectedRevision: runtime.revision,
            mode: modeValue,
          })
          return async () => {
            const value = (await call('spatial', 'apply', {
              proposal: parsed.proposal,
              expectedRevision: result.revision,
              mode: parsed.mode,
            })) as SpatialCommandResult
            recordSpatial(value)
            return value
          }
        }
        case 'seek': {
          check(1)
          const position = seconds(args[0])
          return () => call('sequence', 'seek', {position})
        }
        case 'length': {
          check(1)
          const length = seconds(args[0])
          if (!length) invalid(op, '时长必须大于零')
          return () =>
            call('sequence', 'setLength', {
              length,
              expectedRevision: result.revision,
            })
        }
        case 'pause':
        case 'play':
          check(0)
          return () => call('sequence', text)
        case 'still':
        case 'video': {
          check(0, [
            'width',
            'height',
            ...(text === 'still' ? ['at'] : ['fps', 'start', 'end']),
          ])
          if (op !== calls[calls.length - 1]) invalid(op, '导出必须是最后一步')
          const output =
            options.has('width') || options.has('height')
              ? {
                  width: options.get('width'),
                  height: options.get('height'),
                }
              : undefined
          if (text === 'still') {
            const input = validateStillExportArgs({
              output,
              timeMs: options.has('at')
                ? seconds(options.get('at')) * 1000
                : undefined,
            })
            return async () => {
              result.jobIds.push(
                (await call('exports', 'captureStill', input)).jobId,
              )
            }
          }
          const range =
            options.has('start') || options.has('end')
              ? {
                  startMs: seconds(options.get('start') ?? 0) * 1000,
                  endMs: seconds(options.get('end')) * 1000,
                }
              : undefined
          const input = validateVideoExportArgs({
            output,
            range,
            fps: options.get('fps') ?? 30,
          })
          return async () => {
            result.jobIds.push(
              (await call('exports', 'startVideo', input)).jobId,
            )
          }
        }
        default:
          invalid(op, '未知全局操作 ' + text)
      }
    }
    const kind = bindings.get(target)
    if (!kind) invalid(op, '变量未定义 ' + target)
    const object = () => result.objects[target]
    function only(required: SceneObjectKind) {
      if (kind !== required) invalid(op, text + ' 需要 ' + required + ' 对象')
    }
    function update(props: Record<string, unknown>) {
      return () =>
        call('objects', 'update', {
          objectId: object(),
          props,
          expectedRevision: result.revision,
        })
    }
    const tool = motionSteps.get(text)
    if (tool) {
      only('model')
      if (args.length) invalid(op, 'Use named motion options')
      const input: Record<string, unknown> = Object.fromEntries(options)
      for (const key of ['value', 'point'])
        if (input[key] !== undefined) input[key] = vector(input[key])
      // A position key need not exist on all three channels.
      if (
        tool === 'movePoint' &&
        ['x', 'y', 'z'].some((axis) => options.has(axis))
      ) {
        if (input.value !== undefined)
          invalid(op, 'Use either value or individual axes')
        const axes: Record<string, number> = {}
        for (const axis of ['x', 'y', 'z'])
          if (options.has(axis)) {
            axes[axis] = number(input[axis])
            delete input[axis]
          }
        input.value = axes
      }
      const targetRef = options.get('targetId')
      let bindingName: string | undefined
      if (targetRef && typeof targetRef === 'object' && 'ref' in targetRef) {
        bindingName = targetRef.ref
        if (bindings.get(bindingName) !== 'model' || bindingName === target)
          invalid(op, 'Expected a different model target')
        input.targetId = 'model:pending'
      }
      validateMotion(tool, input)
      return async () => {
        guard()
        const output = (await registry.execute(
          'motion.' + tool,
          {
            ...input,
            objectId: object(),
            ...(bindingName ? {targetId: result.objects[bindingName]} : {}),
            ...([
              'pending',
              'contact',
              'bake',
              'align',
              'movePoint',
              'refine',
            ].includes(tool)
              ? {expectedRevision: result.revision}
              : {}),
          },
          context,
        )) as MotionResult
        result.revision = output.revision
        if (!result.motion) result.motion = []
        result.motion.push({tool, data: output.data})
      }
    }
    switch (text) {
      case 'features': {
        only('model')
        check(1, ['offset', 'limit'])
        if (!meshes.has(target)) invalid(op, '需要可编辑网格对象')
        const offset = options.has('offset')
          ? number(options.get('offset'), 0)
          : undefined
        const limit = options.has('limit')
          ? number(options.get('limit'), 1, 128)
          : undefined
        if (
          (offset !== undefined && !Number.isSafeInteger(offset)) ||
          (limit !== undefined && !Number.isSafeInteger(limit))
        )
          invalid(op, '分页参数必须为整数')
        let query: unknown
        try {
          query = JSON.parse(string(args[0]))
        } catch {
          invalid(op, '特征查询 JSON 无效')
        }
        if (!validFeatureQuery(query)) invalid(op, '特征查询无效')
        const inspect = async (objectId: SceneObjectId) => {
          const value = await call('modeling', 'features', {
            objectId,
            query,
            ...(offset === undefined ? {} : {offset}),
            ...(limit === undefined ? {} : {limit}),
          })
          ;(result.features ??= []).push({target, ...value})
        }
        const existing = meshes.get(target)!
        if (existingMeshes.has(target) && !dirtyMeshes.has(target))
          await inspect(existing as SceneObjectId)
        return async () => {
          await inspect(object())
        }
      }
      case 'modeling':
      case 'door':
      case 'resize':
      case 'bind':
      case 'unbind':
      case 'bevel': {
        only('model')
        if (!meshes.has(target)) invalid(op, '需要可编辑网格对象')
        let ops: ModelingOp[]
        if (text === 'modeling') {
          check(1)
          try {
            const parsed: unknown = JSON.parse(string(args[0]))
            if (
              !Array.isArray(parsed) ||
              !parsed.length ||
              parsed.length > maxBatch
            )
              invalid(op, '需要非空建模操作数组')
            ops = parsed as ModelingOp[]
          } catch (error) {
            invalid(op, '建模操作 JSON 无效 ' + String(error))
          }
        } else if (text === 'door') {
          check(3, ['center', 'bottom', 'owner', 'face'])
          if (
            !validOpening({
              id: string(args[0]),
              enabled: true,
              width: number(args[1]),
              height: number(args[2]),
              centerX: number(options.get('center') ?? 0),
              bottom: number(options.get('bottom') ?? 0),
            })
          )
            invalid(op, '门洞参数无效')
          ops = [
            {
              op: 'append',
              modifier: {
                id: string(args[0]),
                kind: 'rectOpening',
                enabled: true,
                face: {
                  owner: string(options.get('owner') ?? 'box'),
                  role: string(options.get('face') ?? 'front'),
                  cardinality: 'one',
                },
                width: number(args[1], 0),
                height: number(args[2], 0),
                centerX: number(options.get('center') ?? 0),
                bottom: number(options.get('bottom') ?? 0),
              },
            },
          ] as ModelingOp[]
        } else if (text === 'resize') {
          check(3)
          ops = [
            {
              op: 'setParam',
              id: string(args[0]),
              field: string(args[1]),
              value: number(args[2]),
            },
          ]
        } else if (text === 'bind' || text === 'unbind') {
          check(text === 'bind' ? 3 : 2)
          ops = [
            {
              op: 'bindParam',
              id: string(args[0]),
              field: string(args[1]),
              expression: text === 'bind' ? string(args[2]) : null,
            },
          ] as ModelingOp[]
        } else {
          check(1)
          ops = [
            {
              op: 'append',
              modifier: {
                id: 'bevel',
                kind: 'chamfer',
                enabled: true,
                width: number(args[0], 0),
              },
            },
          ]
        }
        const existing = meshes.get(target)!
        if (existingMeshes.has(target) && !dirtyMeshes.has(target)) {
          const objectId = existing as SceneObjectId
          const {inputHash} = await call('modeling', 'inspect', {
            objectId,
            limit: 1,
          })
          const preflight = await call('modeling', 'preflight', {
            objectId,
            expectedRevision: result.revision,
            expectedInputHash: inputHash,
            ops,
          })
          ;(result.modelingPlans ??= []).push(preflight)
        } else {
          ;(result.modelingPlans ??= []).push({
            scope: 'scene',
            revision: result.revision,
            target,
            reason: 'object depends on earlier pipe writes',
          })
        }
        dirtyMeshes.add(target)
        return async () => {
          const objectId = object()
          const expectedRevision = result.revision
          const {inputHash} = await call('modeling', 'inspect', {
            objectId,
            limit: 1,
          })
          runtime.assertRevision(expectedRevision)
          return call('modeling', 'apply', {
            objectId,
            expectedRevision,
            expectedInputHash: inputHash,
            ops,
          })
        }
      }
      case 'name':
        check(1)
        if (
          !placements.has(target) ||
          placements.get(target)?.name !== undefined
        )
          invalid(
            op,
            'name 仅适用于新建的 solid、mesh 或 primitive，且只能指定一次',
          )
        placements.set(target, placement(args[0]))
        return async () => {}
      case 'position':
      case 'rotate':
      case 'scale':
        check(3)
        return update({
          [text === 'rotate' ? 'rotation' : text]: vector(
            args,
            text === 'rotate' ? radians : 1,
          ),
        })
      case 'fov':
        only('camera')
        check(1)
        return update({fov: number(args[0], 1, 179)})
      case 'active':
        only('camera')
        check(0)
        return async () => {
          await call('cameras', 'setActive', {objectId: object()})
          await call('view', 'setShotView', {on: true})
        }
      case 'material': {
        only('model')
        check(1, [
          'slot',
          'metalness',
          'roughness',
          'opacity',
          'transmission',
          'ior',
        ])
        const color = string(args[0])
        if (!/^#[\da-f]{6}$/i.test(color)) invalid(op, '颜色应使用 #RRGGBB')
        const slot = number(options.get('slot') ?? 0, 0)
        if (!Number.isSafeInteger(slot)) invalid(op, '材质槽应为非负整数')
        const values: Partial<MaterialValues> = {color}
        for (const field of [
          'metalness',
          'roughness',
          'opacity',
          'transmission',
          'ior',
        ] as const) {
          if (!options.has(field)) continue
          const value = number(options.get(field))
          const [min, max] = field === 'ior' ? [1, 2.333] : [0, 1]
          if (value < min || value > max)
            invalid(op, field + ' 超出范围 ' + min + '..' + max)
          values[field] = value
        }
        return async () => {
          const objectId = object()
          const slots = await call('materials', 'list', {objectId})
          if (!slots[slot]) invalid(op, '材质槽不存在 ' + slot)
          await call('materials', 'update', {
            objectId,
            slotId: slots[slot].slotId,
            values,
            expectedRevision: result.revision,
          })
        }
      }
      case 'pose': {
        only('model')
        check(1)
        const assetId = await asset('pose', string(args[0]))
        return () =>
          call('poses', 'apply', {
            objectId: object(),
            assetId,
            expectedRevision: result.revision,
          })
      }
      case 'animate': {
        only('model')
        check(1, ['repeat', 'start', 'layer', ...layerFields, ...stripFields])
        const track = trackBlend(op, 'layer')
        const blend = stripBlend(op)
        const repeat = number(options.get('repeat') ?? 1, 1)
        if (!Number.isSafeInteger(repeat)) invalid(op, '重复次数须为正整数')
        const startMs = seconds(options.get('start') ?? 0) * 1000
        const assetId = await asset('animation', string(args[0]))
        animated.add(target)
        return async () => {
          const objectId = object()
          const strip = await call('animationStrips', 'insert', {
            objectId,
            assetId,
            repeat,
            startMs,
            ...(options.has('layer')
              ? {trackBlend: track}
              : {trackId: undefined}),
            ...(Object.keys(blend).length ? {stripBlend: blend} : {}),
            expectedRevision: result.revision,
          })
          strips.set(target, strip)
          result.stripIds.push(strip.stripId)
          await waitForMotion(objectId, strip)
        }
      }
      case 'blend_track': {
        only('model')
        check(1, ['mode', ...layerFields])
        const trackId = string(args[0])
        const blend = trackBlend(op, 'mode')
        if (!options.size) invalid(op, '缺少混合参数')
        return () =>
          call('animationStrips', 'setTrackBlend', {
            objectId: object(),
            trackId,
            ...blend,
            expectedRevision: result.revision,
          })
      }
      case 'move_strip': {
        only('model')
        check(2, ['start'])
        const stripId = string(args[0])
        const trackId = string(args[1])
        const startMs = options.has('start')
          ? seconds(options.get('start')) * 1000
          : undefined
        return () =>
          call('animationStrips', 'moveToTrack', {
            objectId: object(),
            stripId,
            trackId,
            ...(startMs !== undefined ? {startMs} : {}),
            expectedRevision: result.revision,
          })
      }
      case 'blend_strip': {
        only('model')
        check(1, stripFields)
        const stripId = string(args[0])
        const blend = stripBlend(op)
        if (!options.size) invalid(op, '缺少混合参数')
        return () =>
          call('animationStrips', 'setStripBlend', {
            objectId: object(),
            stripId,
            ...blend,
            expectedRevision: result.revision,
          })
      }
      case 'action_move_keys':
      case 'action_duplicate_keys':
      case 'action_scale_keys':
      case 'action_copy_keys':
      case 'action_delete_keys':
      case 'action_component':
      case 'action_component_curve':
      case 'action_key':
      case 'action_move':
      case 'action_duplicate':
      case 'action_delete':
      case 'action_curve': {
        only('model')
        const explicit = options.has('strip')
          ? string(options.get('strip'))
          : undefined
        if (!explicit && !animated.has(target))
          invalid(op, '请先添加 animate 或指定 strip')
        const {command, input} = actionStep(op, check)
        return async () => {
          guard()
          const saved = (await registry.execute(
            command,
            {
              ...input,
              objectId: object(),
              stripId: explicit ?? strips.get(target)!.stripId,
              expectedRevision: result.revision,
            },
            context,
          )) as {revision: number}
          result.revision = saved.revision
        }
      }
      case 'mirror_pose':
      case 'fk':
      case 'ik': {
        only('model')
        const step = poseStep(op, check)
        return async () => {
          await applyPoseStep(registry, context, guard, object(), step)
          result.revision = await runtime.nextRevision()
        }
      }
      case 'root_motion': {
        only('model')
        check(1)
        const mode = string(args[0])
        if (!rootMotionOptions.mode.includes(mode))
          invalid(op, '根运动模式无效')
        if (!animated.has(target)) invalid(op, '请先添加 animate')
        return () =>
          call('animationStrips', 'setRootMotion', {
            objectId: object(),
            stripId: strips.get(target)!.stripId,
            rootMotion: {mode: mode as RootMotionSettings['mode']},
            expectedRevision: result.revision,
          })
      }
      case 'follow': {
        only('model')
        check(1, ['orient', 'start', 'duration'])
        const ref = args[0]
        if (
          typeof ref !== 'object' ||
          !('ref' in ref) ||
          bindings.get(ref.ref) !== 'path'
        )
          invalid(op, 'follow 需要已定义的路径变量')
        const orient = options.get('orient') ?? true
        if (typeof orient !== 'boolean') invalid(op, 'orient 需要布尔值')
        const start = options.has('start')
          ? seconds(options.get('start')) * 1000
          : undefined
        const duration = options.has('duration')
          ? seconds(options.get('duration')) * 1000
          : undefined
        if (duration === 0 || (!duration && !animated.has(target)))
          invalid(op, '请先添加 animate 或指定正数 duration')
        return async () => {
          const strip = strips.get(target)
          const {clipId} = await call('characterPathClips', 'insert', {
            objectId: object(),
            pathId: result.objects[ref.ref],
            orient,
            startMs: start ?? strip?.startMs ?? 0,
            durationMs: duration ?? strip!.endMs - strip!.startMs,
            progressCurve: [
              {time: 0, value: 0, interpolation: 'linear'},
              {time: 1, value: 100, interpolation: 'linear'},
            ],
            expectedRevision: result.revision,
          })
          result.clipIds.push(clipId)
        }
      }
      case 'keyframe': {
        check(3)
        const propPath = track()
        const at = runtime.sheet.sequence.closestGridPosition(seconds(args[1]))
        const key = target + '.' + propPath.join('.')
        keys.set(key, [...(keys.get(key) ?? []), at])
        const value =
          propPath[0] === 'fov'
            ? number(args[2], 1, 179)
            : number(args[2]) * (propPath[0] === 'rotation' ? radians : 1)
        return async () => {
          const {position} = await call('sequence', 'getState')
          await call('keyframes', 'set', {
            objectId: object(),
            propPath,
            at,
            value,
            expectedRevision: result.revision,
          })
          // The underlying editor moves the playhead when inserting a key.
          // Keep the scene script's seek/play cursor independent of editing.
          if (position !== at) await call('sequence', 'seek', {position})
        }
      }
      case 'linear':
      case 'curve': {
        check(text === 'linear' ? 1 : 5)
        const propPath = track()
        const pair = keys.get(target + '.' + propPath.join('.'))?.slice(-2)
        if (!pair || pair.length < 2 || pair[0] >= pair[1])
          invalid(op, '请先在此轨道上按时间顺序插入两个不同帧的关键帧')
        const curve: [number, number, number, number] =
          text === 'linear'
            ? [0, 0, 1, 1]
            : [
                number(args[1], 0, 1),
                number(args[2]),
                number(args[3], 0, 1),
                number(args[4]),
              ]
        return () =>
          call('keyframes', 'setCurve', {
            objectId: object(),
            propPath,
            from: pair[0],
            to: pair[1],
            curve,
            expectedRevision: result.revision,
          })
      }
      default:
        invalid(op, '未知管道操作 ' + text)
    }
  }

  try {
    for (const op of calls) {
      current = op
      guard()
      actions.push(await prepare(op))
    }
    guard()
    result.assetIds = [...assets]
    if (execute) {
      delete result.features
      for (const action of actions) {
        current = calls[completed]
        guard()
        await action()
        completed++
      }
    }
    return (
      execute
        ? result
        : {
            revision: result.revision,
            steps: result.steps,
            assetIds: result.assetIds,
            ...(result.context ? {context: result.context} : {}),
            ...(result.modelingPlans
              ? {modelingPlans: result.modelingPlans}
              : {}),
            ...(result.features ? {features: result.features} : {}),
            ...(result.spatial ? {spatial: result.spatial} : {}),
          }
    ) as E extends true ? PipeResult : PipePlan
  } catch (error) {
    const cause = asAgentApiError(error)
    throw new AgentApiError(cause.code, cause.message, {
      retryable:
        completed === 0 &&
        !result.stripIds.length &&
        !Object.keys(result.objects).length &&
        cause.retryable,
      details: {
        command: current.text,
        line: current.line,
        column: current.column,
        completed,
        ...result,
        cause: cause.details,
      },
    })
  }
}
