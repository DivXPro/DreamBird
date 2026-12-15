import {AgentApiError} from '../errors'
import type {JsonSchema, SceneObjectId} from '../types'
import type {
  EditableCommand,
  EditableResult,
  ElementSet,
} from '../../modeling/editable'
import {copyInput, maxBatch} from '../../modeling/edits'

export type Separate =
  | {op: 'separate'; selection: ElementSet}
  | {op: 'separate'; mode: 'loose'}
export type TopologyOp =
  | Exclude<EditableCommand, {op: 'inspect' | 'validate'}>
  | Separate
export type TopologyReport = Partial<
  Pick<EditableResult, 'selection' | 'remap' | 'diagnostics'>
> & {
  generation?: number
  created?: SceneObjectId[]
  remaps?: Record<string, number>[]
}

const num: JsonSchema = {type: 'number'}
export const generation: JsonSchema = {
  type: 'integer',
  minimum: 0,
  maximum: Number.MAX_SAFE_INTEGER,
}
const id: JsonSchema = {...generation, minimum: 1}
const vector = (size: number): JsonSchema => ({
  type: 'array',
  items: num,
  minItems: size,
  maxItems: size,
})
const ids: JsonSchema = {type: 'array', items: id}
const selection: JsonSchema = {
  type: 'object',
  properties: {vertices: ids, edges: ids, faces: ids},
  additionalProperties: false,
}
const diagnostics: JsonSchema = {
  type: 'object',
  properties: {solid: {type: 'boolean'}, boundary: ids, nonManifold: ids},
  required: ['solid', 'boundary', 'nonManifold'],
}
export const topologySchema: JsonSchema = {
  type: 'object',
  properties: {
    mesh: {
      type: 'object',
      properties: {
        version: {enum: [1]},
        generation,
        nextId: id,
        vertices: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id,
              position: vector(3),
              color: vector(4),
              weights: {type: 'array', items: num},
            },
            required: ['id', 'position'],
          },
        },
        edges: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id,
              vertices: {...ids, minItems: 2, maxItems: 2},
              sharp: {type: 'boolean'},
              seam: {type: 'boolean'},
              crease: num,
            },
            required: ['id', 'vertices'],
          },
        },
        faces: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id,
              vertices: {...ids, minItems: 3},
              material: {type: 'integer', minimum: 0},
              smooth: {type: 'boolean'},
              tags: {type: 'array', items: {type: 'string'}},
              source: {type: 'string'},
              uv: {type: 'array', items: vector(2)},
              normals: {type: 'array', items: vector(3)},
              colors: {type: 'array', items: vector(4)},
            },

            required: ['id', 'vertices'],
          },
        },
      },
      required: [
        'version',
        'generation',
        'nextId',
        'vertices',
        'edges',
        'faces',
      ],
    },
    diagnostics,
  },
  required: ['mesh', 'diagnostics'],
}
export const topologyReportSchema = {
  generation,
  selection,
  diagnostics,
  remap: {type: 'object', additionalProperties: ids},
  created: {type: 'array', items: {type: 'string'}},
  remaps: {type: 'array', items: {type: 'object', additionalProperties: id}},
}
function operation(
  op: TopologyOp['op'],
  properties: Record<string, JsonSchema>,
  required = Object.keys(properties),
): JsonSchema {
  return {
    type: 'object',
    properties: {op: {enum: [op]}, ...properties},
    required: ['op', ...required],
    additionalProperties: false,
  }
}
export const topologyOperations = [
  operation('createVertex', {position: vector(3)}),
  operation('connect', {vertices: {...ids, minItems: 2, maxItems: 2}}),
  operation('fill', {vertices: {...ids, minItems: 3}}),
  operation('fill', {edges: {...ids, minItems: 3}}),
  operation('extrude', {face: id, delta: vector(3)}),
  operation('delete', {
    selection,
    mode: {
      enum: [
        'vertices',
        'edges',
        'faces',
        'onlyFaces',
        'onlyEdgesAndFaces',
        'loose',
      ],
    },
  }),
  operation('duplicate', {selection, matrix: vector(16)}, ['selection']),
  operation(
    'merge',
    {vertices: {...ids, minItems: 2}, distance: {...num, minimum: 0}},
    ['vertices'],
  ),
  operation('transform', {selection, matrix: vector(16)}),
  operation('separate', {selection}),
  operation('separate', {mode: {enum: ['loose']}}),
]
export const topologyNames = Array.from(
  new Set(topologyOperations.map((s) => String(s.properties!.op.enum![0]))),
)

// The bridge advertises JSON Schema but delegates validation to each command.
// Interpret just the closed structures above. Rust checks geometry and live IDs.
function matches(value: unknown, schema: JsonSchema): boolean {
  if (schema.enum) return schema.enum.some((entry) => value === entry)
  switch (schema.type) {
    case 'array':
      return (
        Array.isArray(value) &&
        value.length >= (schema.minItems ?? 0) &&
        value.length <= (schema.maxItems ?? Infinity) &&
        value.every((item) => matches(item, schema.items!))
      )
    case 'number':
    case 'integer':
      return (
        typeof value === 'number' &&
        Number.isFinite(value) &&
        (schema.type === 'number' || Number.isSafeInteger(value)) &&
        value >= (schema.minimum ?? -Infinity) &&
        value <= (schema.maximum ?? Infinity)
      )
    case 'object':
      return (
        !!value &&
        typeof value === 'object' &&
        !Array.isArray(value) &&
        (schema.required ?? []).every((key) =>
          Object.prototype.hasOwnProperty.call(value, key),
        ) &&
        Object.entries(value).every(
          ([key, entry]) =>
            Object.prototype.hasOwnProperty.call(schema.properties!, key) &&
            matches(entry, schema.properties![key]),
        )
      )
    default:
      return false
  }
}

export function topologyBatch(input: unknown): TopologyOp[] {
  if (!Array.isArray(input) || !input.length || input.length > maxBatch)
    throw new AgentApiError(
      'INVALID_ARGUMENT',
      'Expected 1 to 64 topology operations',
    )
  const ops = copyInput(input) as TopologyOp[]
  for (const [index, op] of ops.entries()) {
    if (
      !topologyOperations.some((schema) => matches(op, schema)) ||
      (op.op === 'separate' && ops.length !== 1)
    )
      throw new AgentApiError(
        'INVALID_ARGUMENT',
        'Invalid topology operation. Submit separate alone.',
        {details: {field: 'ops', index}},
      )
  }
  return ops
}
