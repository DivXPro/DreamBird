import type {autoKey} from '../../animationTools/autoKey'
import type {bake} from '../../animationTools/bake'
import type {trajectory} from '../../animationTools/trajectory'
import type {contact} from '../../animationTools/contact'
import type {refine} from '../../animationTools/refine'
import type {align} from '../../animationTools/align'
import type {JsonSchema, Vec3} from '../types'
import {AgentApiError} from '../errors'
import {
  requireKnownFields,
  requireString,
  requireFiniteNumber,
} from '../validation'
import {parseSceneObjectId} from '../objectIds'
export const str = {type: 'string', minLength: 1} as const
const time = {type: 'number', minimum: 0}
const unit = {...time, maximum: 1}
const vector = {
  type: 'object',
  properties: {x: {type: 'number'}, y: {type: 'number'}, z: {type: 'number'}},
  additionalProperties: false,
} as const
export const fields = {
  autoKey: {action: {enum: ['enable', 'disable', 'jump']}, position: time},
  pending: {action: {enum: ['keyAll', 'discard']}},
  status: {},
  contact: {
    action: {enum: ['add', 'remove']},
    contactId: str,
    limb: {enum: ['leftHand', 'rightHand', 'leftFoot', 'rightFoot']},
    startMs: time,
    endMs: time,
    weight: unit,
    fadeMs: time,
    targetId: str,
    point: {...vector, required: Object.keys(vector.properties)},
  },
  contacts: {},
  bake: {fps: {type: 'integer', minimum: 1, maximum: 240}},
  align: {
    fromStripId: str,
    toStripId: str,
    blendMs: {type: 'number', exclusiveMinimum: 0},
    phaseWindowMs: time,
  },
  trajectory: {},
  pathDisplay: {action: {enum: ['show', 'hide', 'select']}, position: time},
  movePoint: {position: time, value: {...vector, minProperties: 1}},
  refine: {
    stripId: str,
    operation: {enum: ['simplify', 'smooth', 'remap', 'loop']},
    tolerance: time,
    strength: unit,
    exponent: {type: 'number', exclusiveMinimum: 0},
    boneName: str,
  },
} as const
export type MotionTool = keyof typeof fields
export const required = {
  autoKey: ['action'],
  pending: ['action'],
  status: [],
  contact: ['action'],
  contacts: [],
  bake: [],
  align: ['fromStripId', 'toStripId'],
  trajectory: [],
  pathDisplay: ['action'],
  movePoint: ['position', 'value'],
  refine: ['stripId', 'operation'],
} as const
type Option<S> = S extends {enum: readonly (infer T)[]}
  ? T
  : S extends {type: 'object'}
    ? S extends {required: unknown}
      ? Vec3
      : Partial<Vec3>
    : S extends {type: 'string'}
      ? string
      : number
type Args<K extends MotionTool> = {
  objectId: string
  expectedRevision?: K extends
    | 'autoKey'
    | 'status'
    | 'contacts'
    | 'trajectory'
    | 'pathDisplay'
    ? never
    : number
} & {
  [F in keyof (typeof fields)[K]]?: Option<(typeof fields)[K][F]>
} & {
  [F in (typeof required)[K][number] & keyof (typeof fields)[K]]: Option<
    (typeof fields)[K][F]
  >
}
export type MotionResult = {revision: number; data: Record<string, unknown>}
type ToolData<K extends MotionTool> = Awaited<
  ReturnType<
    K extends 'status' | 'autoKey' | 'pending'
      ? typeof autoKey
      : K extends 'contact' | 'contacts'
        ? typeof contact
        : K extends 'bake'
          ? typeof bake
          : K extends 'align'
            ? typeof align
            : K extends 'refine'
              ? typeof refine
              : typeof trajectory
  >
>
export type MotionApi = {
  [K in MotionTool]: (
    args: Args<K>,
  ) => Promise<{revision: number; data: ToolData<K>}>
}

export function invalid(message: string): never {
  throw new AgentApiError('INVALID_ARGUMENT', message)
}
export function validateMotion(
  tool: MotionTool,
  options: Record<string, unknown>,
) {
  const schema: Record<string, JsonSchema> = fields[tool]
  requireKnownFields(options, schema)
  for (const key of required[tool])
    if (options[key] === undefined) invalid('Missing ' + key)
  for (const [key, value] of Object.entries(options)) {
    const rule = schema[key]
    if (rule.enum) {
      if (!rule.enum.some((v) => v === value)) invalid('Invalid ' + key)
    } else if (rule.type === 'string') requireString(options, key)
    else if (rule.type === 'object') {
      const v = requireKnownFields(value, vector.properties)
      if (!Object.keys(v).length) invalid('Empty vector')
      for (const axis of rule.required ?? Object.keys(v))
        requireFiniteNumber(v[axis], axis)
    } else {
      const n = requireFiniteNumber(value, key)
      if (
        (rule.type === 'integer' && !Number.isSafeInteger(n)) ||
        n < (rule.minimum ?? -Infinity) ||
        n > (rule.maximum ?? Infinity) ||
        n <= (rule.exclusiveMinimum ?? -Infinity)
      )
        invalid('Invalid ' + key)
    }
  }
  const {action, startMs, endMs, fadeMs} = options
  if (
    (action === 'jump' || action === 'select') &&
    options.position === undefined
  )
    invalid('Missing position')
  if (tool === 'contact') {
    if (action === 'remove') requireString(options, 'contactId')
    else {
      requireString(options, 'limb')
      if (
        options.targetId !== undefined &&
        parseSceneObjectId(String(options.targetId)).kind !== 'model'
      )
        invalid('Expected model target')
      if (
        typeof startMs === 'number' &&
        typeof endMs === 'number' &&
        (endMs <= startMs || Number(fadeMs ?? 0) * 2 > endMs - startMs)
      )
        invalid('Invalid contact interval')
    }
  }
  if (tool === 'align' && options.fromStripId === options.toStripId)
    invalid('Select distinct strips')
}
