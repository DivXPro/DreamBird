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
  | {op: 'separate'; mode: 'loose' | 'sources'}
export type Join = {
  op: 'join'
  targets: {
    objectId: SceneObjectId
    expectedInputHash: string
    expectedGeneration: number
  }[]
}
export type TopologyOp =
  | Exclude<EditableCommand, {op: 'inspect' | 'validate'}>
  | Separate
  | Join
  | {op: 'polyline'; points: number[][]; closed?: boolean}
export type MultiTopologyOp = Exclude<TopologyOp, Separate | Join>
export type TopologyTarget = {
  key: string
  expectedInputHash: string
  expectedGeneration: number
  ops: MultiTopologyOp[]
}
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
  properties: {
    solid: {type: 'boolean'},
    boundary: ids,
    nonManifold: ids,
    inconsistent: ids,
    nonManifoldVertices: ids,
    intersections: {type: 'array', items: {...ids, minItems: 2, maxItems: 2}},
    incomplete: {type: 'boolean'},
  },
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
  operation(
    'polyline',
    {
      points: {type: 'array', items: vector(3), minItems: 2, maxItems: 32},
      closed: {enum: [false]},
    },
    ['points'],
  ),
  operation('polyline', {
    points: {type: 'array', items: vector(3), minItems: 3, maxItems: 32},
    closed: {enum: [true]},
  }),
  operation('createVertex', {position: vector(3)}),
  operation('connect', {vertices: {...ids, minItems: 2, maxItems: 2}}),
  operation('fill', {vertices: {...ids, minItems: 3}}),
  operation('fill', {edges: {...ids, minItems: 3}}),
  operation(
    'bridge',
    {
      edges: {...ids, minItems: 6, maxItems: 2048},
      cuts: {type: 'integer', minimum: 0, maximum: 32},
      twist: {type: 'integer', minimum: -1024, maximum: 1024},
    },
    ['edges'],
  ),
  operation(
    'gridFill',
    {
      edges: {...ids, minItems: 4, maxItems: 2048},
      span: {type: 'integer', minimum: 1, maximum: 1023},
      offset: {type: 'integer', minimum: -2048, maximum: 2048},
    },
    ['edges'],
  ),
  operation('dissolve', {edges: {...ids, minItems: 1}}),
  operation(
    'bevel',
    {
      edges: {...ids, minItems: 1},
      amount: {...num, exclusiveMinimum: 0},
      segments: {type: 'integer', minimum: 1, maximum: 32},
      profile: {...num, minimum: 0, maximum: 1},
    },
    ['edges', 'amount'],
  ),
  operation('extrude', {face: id, delta: vector(3)}),
  operation('extrude', {
    faces: {...ids, minItems: 1},
    mode: {enum: ['region']},
    delta: vector(3),
  }),
  operation('extrude', {
    faces: {...ids, minItems: 1},
    mode: {enum: ['normal', 'individual']},
    distance: {
      oneOf: [
        {...num, exclusiveMaximum: 0},
        {...num, exclusiveMinimum: 0},
      ],
    },
  }),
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
  operation(
    'transform',
    {
      selection,
      matrix: vector(16),
      proportional: {
        type: 'object',
        properties: {
          radius: {type: 'number', minimum: 0.001, maximum: 10000},
          falloff: {enum: ['smooth', 'linear', 'constant']},
          connected: {type: 'boolean'},
        },
        required: ['radius'],
        additionalProperties: false,
      },
    },
    ['selection', 'matrix'],
  ),
  ...(['vertices', 'edges'] as const).map((kind) =>
    operation('slide', {
      selection: {
        type: 'object',
        properties: {[kind]: {...ids, minItems: 1}},
        required: [kind],
        additionalProperties: false,
      },
      factor: {
        oneOf: [
          {type: 'number', exclusiveMinimum: -1, exclusiveMaximum: 0},
          {type: 'number', exclusiveMinimum: 0, exclusiveMaximum: 1},
        ],
      },
    }),
  ),
  operation('join', {
    targets: {
      type: 'array',
      minItems: 1,
      maxItems: maxBatch - 1,
      items: {
        type: 'object',
        properties: {
          objectId: {type: 'string', minLength: 1},
          expectedInputHash: {type: 'string', minLength: 1},
          expectedGeneration: generation,
        },
        required: ['objectId', 'expectedInputHash', 'expectedGeneration'],
        additionalProperties: false,
      },
    },
  }),
  operation('separate', {selection}),
  operation('separate', {mode: {enum: ['loose', 'sources']}}),
]
export const topologyNames = Array.from(
  new Set(topologyOperations.map((s) => String(s.properties!.op.enum![0]))),
)

// The bridge advertises JSON Schema but delegates validation to each command.
// Interpret just the closed structures above. Rust checks geometry and live IDs.
function matches(value: unknown, schema: JsonSchema): boolean {
  if (schema.oneOf)
    return schema.oneOf.filter((s) => matches(value, s)).length === 1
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
        value <= (schema.maximum ?? Infinity) &&
        value > (schema.exclusiveMinimum ?? -Infinity) &&
        value < (schema.exclusiveMaximum ?? Infinity)
      )
    case 'string':
      return (
        typeof value === 'string' && value.length >= (schema.minLength ?? 0)
      )
    case 'boolean':
      return typeof value === 'boolean'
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
      ((op.op === 'join' || op.op === 'separate' || op.op === 'polyline') &&
        ops.length !== 1) ||
      (op.op === 'polyline' && op.closed === true && op.points.length < 3)
    )
      throw new AgentApiError(
        'INVALID_ARGUMENT',
        'Invalid topology operation. Submit join, separate or polyline alone.',
        {details: {field: 'ops', index}},
      )
  }
  return ops
}

export function multiTopologyBatch(input: unknown): MultiTopologyOp[] {
  const ops = topologyBatch(input)
  if (ops.some(({op}) => op === 'separate' || op === 'join'))
    throw new AgentApiError(
      'INVALID_ARGUMENT',
      'Join and separate require modeling.apply',
      {
        details: {field: 'ops', index: 0},
      },
    )
  return ops as MultiTopologyOp[]
}
