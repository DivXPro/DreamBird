import type {Call} from './parser'
import {invalid} from './parser'
import {flag, name, scalar, seconds} from './animationBlend'
import {readComponent, readComponentCurve} from '../commands/actionSchema'
import type {ActionChannel} from '../commands/actions'
import type {CommandContext} from '../types'
import type {AgentCommandRegistry} from '../registry'
import {AgentApiError} from '../errors'
import {getPoseSession, requestPoseCancel} from '../../poseMode/poseSession'
import {parseSceneObjectId} from '../objectIds'

export {
  layerFields,
  stripBlend,
  stripFields,
  trackBlend,
} from './animationBlend'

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

type Check = (count: number, allowed?: string[]) => void
function actionChannel(op: Call, value: unknown): ActionChannel {
  const ref = name(op, value)
  if (ref.startsWith('bone:'))
    return {kind: 'bone', boneName: name(op, ref.slice(5))}
  if (ref === 'position' || ref === 'scale' || ref === 'quaternion')
    return {kind: ref}
  invalid(op, '需要 position、scale、quaternion 或 bone:骨骼名')
}
export function actionStep(op: Call, check: Check) {
  const {args, options, text} = op
  const names = ['scope', 'strip']
  const scope = options.get('scope') ?? 'strip'
  if (scope !== 'strip' && scope !== 'all') invalid(op, '动作范围无效')
  if (text.endsWith('_keys')) {
    check(
      text === 'action_delete_keys' ? 1 : text === 'action_scale_keys' ? 3 : 2,
      [...names, 'snap'],
    )
    const list = args[0]
    if (!Array.isArray(list) || !list.length) invalid(op, '需要关键帧列表')
    const keys = list.map((entry) => {
      if (!Array.isArray(entry) || entry.length !== 2)
        invalid(op, '关键帧须指定通道和时间')
      return {
        channel: actionChannel(op, entry[0]),
        timeMs: seconds(op, entry[1]),
      }
    })
    if (new Set(keys.map((key) => JSON.stringify(key))).size !== keys.length)
      invalid(op, '所选关键帧重复')
    const selection = {
      keys,
      scope,
      snapToFrame: options.has('snap') && flag(op, 'snap'),
    }
    if (text === 'action_delete_keys')
      return {command: 'actions.deleteKeyframes', input: selection}
    if (text === 'action_scale_keys') {
      const factor = scalar(op, args[1])
      if (factor <= 0) invalid(op, '缩放倍数必须大于零')
      return {
        command: 'actions.scaleKeyframes',
        input: {...selection, factor, pivotMs: seconds(op, args[2])},
      }
    }
    if (text === 'action_copy_keys')
      return {
        command: 'actions.copyKeyframes',
        input: {...selection, toTimeMs: seconds(op, args[1])},
      }
    const limit = Number.MAX_SAFE_INTEGER / 1000
    const deltaMs = scalar(op, args[1], -limit, limit) * 1000
    return {
      command:
        text === 'action_move_keys'
          ? 'actions.moveKeyframes'
          : 'actions.duplicateKeyframes',
      input: {...selection, deltaMs},
    }
  }
  const channel = actionChannel(op, args[0])
  const timeMs = seconds(op, args[1])
  const base = {channel, timeMs, scope}
  switch (text) {
    case 'action_component': {
      check(4, [...names, 'to'])
      const component = readComponent(channel, args[2])
      const value = scalar(op, args[3])
      return {
        command: 'actions.setKeyComponent',
        input: {
          ...base,
          component,
          value,
          ...(options.has('to')
            ? {toTimeMs: seconds(op, options.get('to'))}
            : {}),
        },
      }
    }
    case 'action_component_curve': {
      check(4, [...names, 'handles'])
      const component = readComponent(channel, args[2])
      const interpolation = args[3]
      const curve = readComponentCurve(
        interpolation === 'reset' && !options.has('handles')
          ? null
          : {
              interpolation,
              ...(options.has('handles')
                ? {handles: tuple(op, options.get('handles'), 4)}
                : {}),
            },
      )
      return {
        command: 'actions.setComponentCurve',
        input: {...base, component, curve},
      }
    }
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
