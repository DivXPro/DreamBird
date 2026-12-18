import {isBoneMask, type BoneMask} from '../../animationStrips/boneMask'
import type {AnimationTrackBlend} from '../../animationStrips/model'
import type {Call} from './parser'
import {invalid} from './parser'

export const layerFields = ['weight', 'solo', 'mute']
export const stripFields = [
  'influence',
  'fade_in',
  'fade_out',
  'mask',
  'auto_crossfade',
]

export function scalar(
  op: Call,
  value: unknown,
  min = -Infinity,
  max = Infinity,
) {
  if (
    typeof value !== 'number' ||
    !Number.isFinite(value) ||
    value < min ||
    value > max
  )
    invalid(op, '数值超出范围')
  return value
}
export function seconds(op: Call, v: unknown) {
  return scalar(op, v, 0, Number.MAX_SAFE_INTEGER / 1000) * 1000
}
export function flag(op: Call, name: string) {
  const v = op.options.get(name)
  if (typeof v !== 'boolean') invalid(op, name + ' 需要布尔值')
  return v
}
export function name(op: Call, v: unknown) {
  if (typeof v !== 'string' || !v.trim()) invalid(op, '需要非空名称')
  return v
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
function parseMask(op: Call): BoneMask {
  const mask = op.options.get('mask')
  if (isBoneMask(mask)) return mask
  if (!Array.isArray(mask)) invalid(op, '需要骨骼遮罩预设或骨骼权重列表')
  const weights = new Map<string, number>()
  for (const entry of mask) {
    if (!Array.isArray(entry) || entry.length !== 2)
      invalid(op, '需要 [骨骼名, 权重]')
    const bone = name(op, entry[0])
    if (weights.has(bone)) invalid(op, '遮罩包含重复骨骼')
    weights.set(bone, scalar(op, entry[1], 0, 1))
  }
  const custom = {weights: Object.fromEntries(weights)}
  if (!isBoneMask(custom)) invalid(op, '骨骼遮罩无效')
  return custom
}

export function stripBlend(op: Call) {
  const opts = op.options
  return {
    ...(opts.has('mask') ? {mask: parseMask(op)} : {}),
    ...(opts.has('auto_crossfade')
      ? {autoCrossfade: flag(op, 'auto_crossfade')}
      : {}),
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
