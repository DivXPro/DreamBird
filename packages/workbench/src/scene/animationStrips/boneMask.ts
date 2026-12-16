import type {Bone, Object3D} from 'three'

export const boneMaskPresets = [
  'full',
  'upper_body',
  'lower_body',
  'head',
  'left_arm',
  'right_arm',
  'arms',
  'left_hand',
  'right_hand',
  'left_leg',
  'right_leg',
] as const

export type BoneMaskPreset = (typeof boneMaskPresets)[number]
export type BoneMask = BoneMaskPreset | {weights: Record<string, number>}

export function isBoneMask(value: unknown): value is BoneMask {
  if (typeof value === 'string')
    return boneMaskPresets.some((preset) => preset === value)
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).length !== 1 ||
    !Object.prototype.hasOwnProperty.call(value, 'weights')
  )
    return false
  const {weights} = value as {weights: unknown}
  if (!weights || typeof weights !== 'object' || Array.isArray(weights))
    return false
  const entries = Object.entries(weights)
  return (
    entries.length > 0 &&
    entries.length <= 512 &&
    entries.every(
      ([name, weight]) =>
        name.trim().length > 0 &&
        !['__proto__', 'prototype', 'constructor'].includes(name) &&
        typeof weight === 'number' &&
        Number.isFinite(weight) &&
        weight >= 0 &&
        weight <= 1,
    )
  )
}

type Part = Exclude<BoneMaskPreset, 'full'>
const regions = new WeakMap<Object3D, Map<string, Part>>()

// Mixamo/RPM, VRM, profile names and common Blender side suffixes. Unnamed
// helper bones (twists, face controls, finger tips) inherit their parent's part.
function classify(name: string, parent?: Part): Part | undefined {
  const normalized = name
    .toLowerCase()
    .replace(/^.*[:|]/, '')
    .replace(/^(mixamorig\d*|def[-_]|j_bip_(?:c_)?)/, '')
  const key = normalized.replace(/[^a-z]/g, '')
  if (/^(root|hip|hips|pelvis|center)$/.test(key)) return 'lower_body'
  if (/^(spine|chest|upperchest|torso|abdomen|waist)/.test(key))
    return 'upper_body'
  if (/^(neck|head|face|jaw|lefteye|righteye)/.test(key)) return 'head'
  const marker =
    normalized.match(/(?:^|[._-])(l|r)(?:[._-]|$)/)?.[1] ??
    key.match(/^(left|right)|(?:left|right)$/)?.[0] ??
    key.match(/^[lr](?=arm|hand|shoulder|leg|foot|thigh|calf|wrist)/)?.[0] ??
    key.match(/(?:arm|hand|shoulder|leg|foot|thigh|calf|wrist)([lr])$/)?.[1] ??
    parent?.match(/^(left|right)_/)?.[1]
  const side = marker && (marker.startsWith('l') ? 'left' : 'right')
  if (
    /hand|wrist|finger|thumb|index|middle|^(?:left|right)?ring|little|pinky/.test(
      key,
    )
  )
    return side ? `${side}_hand` : 'arms'
  if (/shoulder|clavicle|arm(?!ature)|elbow/.test(key))
    return side ? `${side}_arm` : 'arms'
  if (/leg|thigh|shin|calf|knee|ankle|foot|toe/.test(key))
    return side ? `${side}_leg` : 'lower_body'
}

function partsFor(model: Object3D) {
  const cached = regions.get(model)
  if (cached) return cached
  const parts = new Map<string, Part>()
  const inherited = new Map<Object3D, Part>()
  model.traverse((node) => {
    const bone = (node as Bone).isBone
    const parent = node.parent ? inherited.get(node.parent) : undefined
    const part = (bone ? classify(node.name, parent) : undefined) ?? parent
    if (!part) return
    inherited.set(node, part)
    if (bone && !parts.has(node.name)) parts.set(node.name, part)
  })
  regions.set(model, parts)
  return parts
}

export function boneMaskWeight(
  model: Object3D,
  mask: BoneMask | undefined,
  name: string,
): number {
  if (!mask || mask === 'full') return 1
  if (typeof mask === 'object')
    return Object.prototype.hasOwnProperty.call(mask.weights, name)
      ? mask.weights[name]!
      : 0
  const part = partsFor(model).get(name)
  if (!part) return 0
  if (part === mask) return 1
  const lower =
    part === 'lower_body' || part === 'left_leg' || part === 'right_leg'
  if (mask === 'lower_body') return Number(lower)
  if (mask === 'upper_body') return Number(!lower)
  if (mask === 'arms')
    return Number(part.endsWith('_arm') || part.endsWith('_hand'))
  return Number(
    (mask === 'left_arm' && part === 'left_hand') ||
      (mask === 'right_arm' && part === 'right_hand'),
  )
}
