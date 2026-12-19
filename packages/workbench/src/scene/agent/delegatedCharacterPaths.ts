import {progressRamp, validCurve} from '../characterPaths/progress'
import {
  parseCharacterPathTimeline,
  characterPathClipProgress,
} from '../characterPaths/timeline'
import {driverResources} from '../collaboration/domainDrivers'
import {readScene} from '../collaboration/domainScene'
import {pathPoints} from '../collaboration/domainPath'
import type {
  SharedSnapshot,
  SharedReceipt,
  SharedStatus,
} from '../collaboration/shared'
import {AgentApiError} from './errors'
import type {EditCommand} from './editCommands'
import {parseSceneObjectId} from './objectIds'
import type {JsonSchema} from './types'
import {requireBoolean, requireFiniteNumber, requireString} from './validation'

type Args = Record<string, unknown>
type Fields = Record<string, JsonSchema>
type Command = <T>(
  fields: Fields,
  required: string[],
  run: (args: Args, snapshot: SharedSnapshot) => Promise<T>,
) => ((input: Args & {expectedRevision: number}) => Promise<T>) & {
  fields: Fields
  optional: string[]
}
const string = {type: 'string'},
  number = {type: 'number'},
  boolean = {type: 'boolean'}
const details = {
  pathId: string,
  startMs: {...number, minimum: 0},
  durationMs: {...number, exclusiveMinimum: 0},
  orient: {oneOf: [boolean, {type: 'null'}]},
  progressCurve: {
    type: 'array',
    minItems: 2,
    items: {
      type: 'object',
      properties: {
        time: {...number, minimum: 0, maximum: 1},
        value: number,
        interpolation: {...string, enum: ['linear', 'hold', 'bezier']},
        handles: {type: 'array', items: number, minItems: 4, maxItems: 4},
      },
      required: ['time', 'value', 'interpolation'],
    },
  },
}
const object = {objectId: string}
const clip = {...object, clipId: string}
function invalid(message: string): never {
  throw new AgentApiError('INVALID_ARGUMENT', message)
}
function keyOf(args: Args, field: string, kind: string) {
  const parsed = parseSceneObjectId(requireString(args, field))
  if (parsed.kind !== kind)
    throw new AgentApiError('INVALID_ID_KIND', '需要 ' + kind + ' 类型的对象')
  return parsed.key
}
function track(args: Args, {state}: SharedSnapshot) {
  const index = readScene(state)
  const key = keyOf(args, 'objectId', 'model')
  const item = index.drivers.models.get(key)
  if (!item) throw new AgentApiError('OBJECT_NOT_FOUND', '角色不存在')
  const timeline = parseCharacterPathTimeline(
    item.props.characterPathClips as string | undefined,
  )
  if (timeline.kind === 'invalid' || timeline.legacy)
    throw new AgentApiError('INVALID_STATE', '需要第 2 版角色路径片段')
  const {clips} = timeline.document
  function pathKey() {
    const path = keyOf(args, 'pathId', 'path')
    if (!index.paths.has(path))
      throw new AgentApiError('OBJECT_NOT_FOUND', '路径不存在')
    if (
      pathPoints(index.objects[path]?.points).length < 2 ||
      ![...index.drivers.byId.values()].includes(path)
    )
      throw new AgentApiError('INVALID_STATE', '角色路径需要稳定标识和有效曲线')
    return path
  }
  function command(id: string, patch: Args): EditCommand {
    return {
      uid: item!.uid,
      operation: 'path_clip',
      args: [id, JSON.stringify(patch)],
    }
  }
  return {index, item, clips, pathKey, command}
}
export function delegatedCharacterPaths(
  command: Command,
  submit: (
    commands: EditCommand[],
    revision: number,
  ) => Promise<{revision: number; receipt: SharedReceipt}>,
  inspect: () => Promise<{
    snapshot: SharedSnapshot
    grant: NonNullable<SharedStatus['access']['grant']>
  }>,
) {
  async function read(args: Args, observed: SharedSnapshot) {
    const {snapshot, grant} = await inspect()
    if (observed.revision !== snapshot.revision)
      throw new AgentApiError('REVISION_CONFLICT', '场景版本已变化')
    const {item, index, clips} = track(args, snapshot)
    const reads = clips.map(
      (c) => 'pathClip:' + JSON.stringify([item.uid, c.id]),
    )
    driverResources(index, [item.key], reads, [])
    if (
      !grant.operations.some((op) => op === '*' || op === 'path_clip') ||
      (!grant.resources.includes('*') &&
        !reads.every((key) => grant.resources.includes(key)))
    )
      throw new AgentApiError('FORBIDDEN', '需要角色和路径的委托权限')
    const pathId = (id: string) => {
      const key = index.drivers.byId.get(id)
      return key ? 'path:' + key : null
    }
    return {item, clips, pathId}
  }
  function single(args: Args, snapshot: SharedSnapshot) {
    const result = track(args, snapshot)
    if (result.clips.length > 1)
      throw new AgentApiError('INVALID_STATE', '需要单独编辑路径片段')
    return result
  }
  function update(args: Args, snapshot: SharedSnapshot, adding: boolean) {
    const {clips, command, pathKey} = track(args, snapshot)
    const clipId = adding ? crypto.randomUUID() : requireString(args, 'clipId')
    const existing = clips.find((c) => c.id === clipId)
    if (!adding && !existing) invalid('角色路径片段不存在')
    const patch: Args = adding
      ? {action: 'add', orient: null, progressCurve: progressRamp()}
      : {}
    if (args.pathId !== undefined || adding) patch.pathKey = pathKey()
    if (args.startMs !== undefined || args.durationMs !== undefined || adding) {
      const start =
        args.startMs === undefined && existing
          ? existing.startMs
          : requireFiniteNumber(args.startMs, 'startMs')
      const duration =
        args.durationMs === undefined && existing
          ? existing.endMs - existing.startMs
          : requireFiniteNumber(args.durationMs, 'durationMs')
      patch.startMs = start
      patch.endMs = start + duration
    }
    if (args.orient !== undefined)
      patch.orient =
        args.orient === null ? null : requireBoolean(args, 'orient')
    if (args.progressCurve !== undefined) {
      if (!validCurve(args.progressCurve, existing?.unwrapped))
        invalid('无效路径进度曲线')
      patch.progressCurve = args.progressCurve
    }
    if (!Object.keys(patch).length) invalid('需要路径片段编辑参数')
    return {clipId, edit: command(clipId, patch)}
  }
  return {
    characterPaths: {
      get: command(
        {
          ...object,
          at: {
            ...number,
            minimum: 0,
            description: '采样时间，单位为秒，默认 0',
          },
        },
        ['objectId'],
        async (args, snapshot) => {
          const {item, clips, pathId} = await read(args, snapshot)
          const ms =
            args.at === undefined
              ? 0
              : requireFiniteNumber(args.at, 'at') * 1000
          if (ms < 0 || !Number.isFinite(ms)) invalid('无效采样时间')
          const current = clips.filter((c) => c.startMs <= ms).pop()
          const props = item.props
          return {
            status: current ? 'active' : 'unbound',
            ...(current ? {pathId: pathId(current.pathId)} : {}),
            orient:
              props.characterPathModelOrient ??
              current?.orient ??
              props.characterPathOrient ??
              true,
            influence: props.characterPathInfluence ?? 1,
            tilt: props.characterPathTilt ?? false,
            progress: current ? characterPathClipProgress(current, ms) : 0,
          }
        },
      ),
      bind: command(
        {
          ...object,
          pathId: string,
          orient: boolean,
          influence: {...number, minimum: 0, maximum: 1},
          tilt: boolean,
        },
        ['objectId', 'pathId'],
        async (args, snapshot) => {
          const {item, index, clips, pathKey, command} = single(args, snapshot)
          const edits: EditCommand[] = []
          const options: Args = {}
          if (args.influence !== undefined)
            options.influence = requireFiniteNumber(args.influence, 'influence')
          if (args.tilt !== undefined)
            options.tilt = requireBoolean(args, 'tilt')
          if (args.orient !== undefined || Object.keys(options).length)
            edits.push({
              uid: item.uid,
              operation: 'path_orientation',
              args:
                args.orient === undefined
                  ? []
                  : [requireBoolean(args, 'orient')],
              options,
            })
          const current = clips[0]
          const patch: Args = {pathKey: pathKey()}
          if (!current)
            Object.assign(patch, {
              action: 'add',
              startMs: 0,
              endMs: Number(index.scene.sequence?.length) * 1000,
              progressCurve: progressRamp(),
            })
          if (!current || args.orient !== undefined) patch.orient = null
          edits.push(command(current?.id ?? crypto.randomUUID(), patch))
          return submit(edits, snapshot.revision)
        },
      ),
      unbind: command(object, ['objectId'], async (args, snapshot) => {
        const {clips, command} = single(args, snapshot)
        if (!clips.length) {
          await read(args, snapshot)
          return {revision: snapshot.revision}
        }
        return submit(
          [command(clips[0].id, {action: 'remove'})],
          snapshot.revision,
        )
      }),
    },
    characterPathClips: {
      list: command(object, ['objectId'], async (args, snapshot) => {
        const {clips, pathId} = await read(args, snapshot)
        return {
          clips: clips.map((c) => ({
            clipId: c.id,
            pathId: pathId(c.pathId),
            startMs: c.startMs,
            durationMs: c.endMs - c.startMs,
            orient: c.orient,
            progressCurve: structuredClone(c.progressCurve),
          })),
        }
      }),
      insert: command(
        {...object, ...details},
        ['objectId', 'pathId', 'startMs', 'durationMs'],
        async (args, snapshot) => {
          const {clipId, edit} = update(args, snapshot, true)
          return {...(await submit([edit], snapshot.revision)), clipId}
        },
      ),
      update: command(
        {...clip, ...details},
        ['objectId', 'clipId'],
        (args, snapshot) =>
          submit([update(args, snapshot, false).edit], snapshot.revision),
      ),
      remove: command(clip, ['objectId', 'clipId'], (args, snapshot) =>
        submit(
          [
            track(args, snapshot).command(requireString(args, 'clipId'), {
              action: 'remove',
            }),
          ],
          snapshot.revision,
        ),
      ),
    },
  }
}
