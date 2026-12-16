import type {AnimationTrackBlend} from '../../animationStrips/model'
import type {Call} from './parser'
import {invalid} from './parser'
import type {ActionChannel} from '../commands/actions'
import type {CommandContext} from '../types'
import type {AgentCommandRegistry} from '../registry'
import {AgentApiError} from '../errors'
import {getPoseSession, requestPoseCancel} from '../../poseMode/poseSession'
import {parseSceneObjectId} from '../objectIds'

export const layerFields = ['weight', 'solo', 'mute']
export const stripFields = ['influence', 'fade_in', 'fade_out']

function scalar(op: Call, value: unknown, min = -Infinity, max = Infinity) {
  if (
    typeof value !== 'number' ||
    !Number.isFinite(value) ||
    value < min ||
    value > max
  )
    invalid(op, '数值超出范围')
  return value
}
function seconds(op: Call, v: unknown) {
  return scalar(op, v, 0, Number.MAX_SAFE_INTEGER / 1000) * 1000
}
function flag(op: Call, name: string) {
  const v = op.options.get(name)
  if (typeof v !== 'boolean') invalid(op, name + ' 需要布尔值')
  return v
}
function name(op: Call, v: unknown) {
  if (typeof v !== 'string' || !v.trim()) invalid(op, '需要非空名称')
  return v
}
function tuple(op: Call, v: unknown, size: number) {
  if (!Array.isArray(v) || v.length !== size)
    invalid(op, '需要 ' + size + ' 个分量')
  return v.map((x) => scalar(op, x))
}
function xyz(op: Call, v: unknown) {
  const [x, y, z] = tuple(op, v, 3)
  return {x, y, z}
}
function quat(op: Call, v: unknown) {
  const [x, y, z, w] = tuple(op, v, 4)
  const length = Math.hypot(x, y, z, w)
  if (!Number.isFinite(length) || length < 1e-10) invalid(op, '需要非零四元数')
  return {x: x / length, y: y / length, z: z / length, w: w / length}
}

export function trackBlend(
  op: Call,
  field: 'mode' | 'layer',
): AnimationTrackBlend {
  const opts = op.options
  if (
    field === 'layer' &&
    !opts.has('layer') &&
    layerFields.some((k) => opts.has(k))
  )
    invalid(op, '配置图层需要指定 layer')
  const blend = opts.get(field)
  if (blend !== undefined && blend !== 'replace' && blend !== 'additive')
    invalid(op, '混合模式无效')
  return {
    ...(blend !== undefined ? {blend} : {}),
    ...(opts.has('weight')
      ? {influence: scalar(op, opts.get('weight'), 0, 1)}
      : {}),
    ...(opts.has('mute') ? {mute: flag(op, 'mute')} : {}),
    ...(opts.has('solo') ? {solo: flag(op, 'solo')} : {}),
  }
}
export function stripBlend(op: Call) {
  const opts = op.options
  return {
    ...(opts.has('influence')
      ? {influence: scalar(op, opts.get('influence'), 0, 1)}
      : {}),
    ...(opts.has('fade_in')
      ? {blendInMs: seconds(op, opts.get('fade_in'))}
      : {}),
    ...(opts.has('fade_out')
      ? {blendOutMs: seconds(op, opts.get('fade_out'))}
      : {}),
  }
}

type Check = (count: number, allowed?: string[]) => void
export function actionStep(op: Call, check: Check) {
  const {args, options, text} = op
  const names = ['scope', 'strip']
  const ref = name(op, args[0])
  let channel: ActionChannel
  if (ref.startsWith('bone:'))
    channel = {kind: 'bone', boneName: name(op, ref.slice(5))}
  else if (ref === 'position' || ref === 'scale' || ref === 'quaternion')
    channel = {kind: ref}
  else invalid(op, '需要 position、scale、quaternion 或 bone:骨骼名')
  const timeMs = seconds(op, args[1])
  const scope = options.get('scope') ?? 'strip'
  if (scope !== 'strip' && scope !== 'all') invalid(op, '动作范围无效')
  const base = {channel, timeMs, scope}
  switch (text) {
    case 'action_key': {
      check(channel.kind === 'bone' ? 5 : 3, names)
      const value =
        channel.kind === 'bone'
          ? {
              position: xyz(op, args[2]),
              quaternion: quat(op, args[3]),
              scale: xyz(op, args[4]),
            }
          : channel.kind === 'quaternion'
            ? quat(op, args[2])
            : xyz(op, args[2])
      return {command: 'actions.setKeyframe', input: {...base, value}}
    }
    case 'action_move':
    case 'action_duplicate': {
      check(3, names)
      const toTimeMs = seconds(op, args[2])
      if (timeMs === toTimeMs) invalid(op, '目标时间与源时间相同')
      return {
        command:
          text === 'action_move'
            ? 'actions.moveKeyframe'
            : 'actions.duplicateKeyframe',
        input: {...base, toTimeMs},
      }
    }
    case 'action_delete':
      check(2, names)
      return {command: 'actions.deleteKeyframe', input: base}
    case 'action_curve': {
      check(3, [...names, 'handles'])
      const interpolation = args[2]
      if (
        interpolation !== 'linear' &&
        interpolation !== 'hold' &&
        interpolation !== 'bezier'
      )
        invalid(op, '动作插值无效')
      const handles = options.has('handles')
        ? tuple(op, options.get('handles'), 4)
        : undefined
      if (handles) {
        if (interpolation !== 'bezier') invalid(op, '仅贝塞尔插值支持手柄')
        scalar(op, handles[0], 0, 1)
        scalar(op, handles[2], 0, 1)
      }
      return {
        command: 'actions.setInterpolation',
        input: {...base, interpolation, ...(handles ? {handles} : {})},
      }
    }
    default:
      return invalid(op, '未知动作操作')
  }
}

export function poseStep(op: Call, check: Check) {
  const {args, options, text} = op
  if (text === 'mirror_pose') {
    check(1)
    const direction = args[0]
    if (
      direction !== 'swap' &&
      direction !== 'leftToRight' &&
      direction !== 'rightToLeft'
    )
      invalid(op, '镜像方向无效')
    return {command: 'mirror', input: {direction}}
  }
  check(2, text === 'ik' ? ['mode', 'limits'] : ['limits'])
  const mode = text === 'fk' ? 'fk' : options.get('mode') ?? 'local'
  if (text === 'ik' && mode !== 'local' && mode !== 'fullbody')
    invalid(op, 'IK 模式无效')
  const settings = {
    mode,
    ...(options.has('limits') ? {limits: flag(op, 'limits')} : {}),
  }
  const id = name(op, args[0])
  return text === 'fk'
    ? {
        command: 'setFkRotation',
        settings,
        input: {jointId: id, quaternion: quat(op, args[1])},
      }
    : {
        command: 'setIkTarget',
        settings,
        input: {pointId: id, position: xyz(op, args[1]), mode},
      }
}

// Pipe never takes over an interactive draft. Check identity across awaits so
// a replacement rig cannot receive this step's edits or its cancellation.
export async function applyPoseStep(
  registry: AgentCommandRegistry,
  context: CommandContext,
  guard: () => void,
  objectId: string,
  step: ReturnType<typeof poseStep>,
) {
  guard()
  if (getPoseSession())
    throw new AgentApiError('INVALID_STATE', '请先完成当前姿势编辑')
  const {key} = parseSceneObjectId(objectId)
  const start = registry.execute('poses.session.start', {objectId}, context)
  const owned = getPoseSession()
  const current = () =>
    !!owned && owned.key === key && getPoseSession() === owned
  const apply = (command: string, args?: unknown) => {
    guard()
    if (!current()) throw new AgentApiError('INVALID_STATE', '姿势会话已变化')
    return registry.execute('poses.session.' + command, args, context)
  }
  try {
    await start
    if (step.settings) await apply('setSettings', step.settings)
    await apply(step.command, step.input)
    await apply('commit')
  } finally {
    if (current()) requestPoseCancel()
  }
}
