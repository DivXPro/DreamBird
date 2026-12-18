import {AgentApiError} from './errors'
import type {JsonSchema} from './types'
import type {MaterialValues} from '../materials/types'
import {requireObject, requireFiniteNumber} from './validation'

export const materialValueProperties: Record<string, JsonSchema> = {
  color: {type: 'string', description: '#RRGGBB'},
  metalness: {type: 'number', description: '0..1'},
  roughness: {type: 'number', description: '0..1'},
  emissive: {type: 'string', description: '#RRGGBB'},
  opacity: {type: 'number', minimum: 0, maximum: 1},
  transmission: {type: 'number', minimum: 0, maximum: 1},
  ior: {type: 'number', minimum: 1, maximum: 2.333},
  mapBlobId: {type: 'string', description: '贴图 blob ID;空字符串恢复原图'},
  normalMapBlobId: {type: 'string'},
  roughnessMapBlobId: {type: 'string'},
  metalnessMapBlobId: {type: 'string'},
  emissiveMapBlobId: {type: 'string'},
}

export const materialValuesSchema: JsonSchema = {
  type: 'object',
  properties: materialValueProperties,
  additionalProperties: false,
}

export function validateMaterialValues(
  value: unknown,
): Partial<MaterialValues> {
  const values = requireObject(value)
  const entries = Object.entries(values)
  if (entries.length === 0) {
    throw new AgentApiError('INVALID_ARGUMENT', 'values 不能为空对象')
  }
  for (const [key, input] of entries) {
    if (!Object.hasOwn(materialValueProperties, key)) {
      throw new AgentApiError('INVALID_ARGUMENT', `未知材质属性: ${key}`)
    }
    if (
      ['metalness', 'roughness', 'opacity', 'transmission', 'ior'].includes(key)
    ) {
      const number = requireFiniteNumber(input, `values.${key}`)
      const [min, max] = key === 'ior' ? [1, 2.333] : [0, 1]
      if (number < min || number > max) {
        throw new AgentApiError(
          'INVALID_ARGUMENT',
          `values.${key} 必须在 ${min}..${max} 范围内`,
        )
      }
    } else if (key === 'color' || key === 'emissive') {
      if (typeof input !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(input)) {
        throw new AgentApiError(
          'INVALID_ARGUMENT',
          `values.${key} 必须是 #RRGGBB 颜色`,
        )
      }
    } else if (typeof input !== 'string') {
      throw new AgentApiError(
        'INVALID_ARGUMENT',
        `values.${key} 必须是贴图 blob ID 或空字符串`,
      )
    }
  }
  return values as Partial<MaterialValues>
}
