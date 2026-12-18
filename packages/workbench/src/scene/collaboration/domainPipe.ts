import {maxScriptLength, parseScenePipe, type Call} from '../agent/pipe/parser'
import {layerFields, stripFields} from '../agent/pipe/animationBlend'
import {textureFields, type SharedDomainContext} from './domainTexture'
import type {SharedEdit} from './shared'

export const sharedCapabilities = {
  position: 'parallel',
  rotate: 'parallel',
  scale: 'parallel',
  material: 'exclusive',
  boolean: 'exclusive',
  bevel: 'exclusive',
  resize: 'exclusive',
  modeling: 'exclusive',
  meshEdit: 'exclusive',
  applyModifiers: 'exclusive',
  convertTopology: 'exclusive',
  restoreTopology: 'exclusive',
  fk: 'exclusive',
  ik: 'exclusive',
  blend_track: 'exclusive',
  blend_strip: 'exclusive',
  move_strip: 'exclusive',
  action_move: 'exclusive',
  action_key: 'exclusive',
  action_delete: 'exclusive',
  root_motion: 'exclusive',
  mesh: 'scene',
  duplicate: 'scene',
  name: 'scene',
  delete: 'scene',
  makeIndependent: 'scene',
  parent: 'scene',
  path: 'exclusive',
  path_clip: 'exclusive',
  camera: 'exclusive',
  texture: 'exclusive',
} as const

export const sharedModelingOperations: ReadonlySet<string> = new Set<
  keyof typeof sharedCapabilities
>([
  'meshEdit',
  'modeling',
  'applyModifiers',
  'convertTopology',
  'restoreTopology',
  'boolean',
  'bevel',
  'resize',
])

export function ensure(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message)
}
export function identifier(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    !!value &&
    value.trim() === value &&
    value.length <= 256 &&
    !/[\u0000-\u001f]/u.test(value) &&
    !(value in Object.prototype) &&
    value !== 'prototype'
  )
}
export function tuple(value: unknown, size: number): number[] {
  ensure(
    Array.isArray(value) &&
      value.length === size &&
      value.every(Number.isFinite),
    '无效的数值向量',
  )
  return value
}
// Large selections are a single opaque JSON argument, never an expanded Pipe script.
function parseBoundEdit(source: string) {
  if (source.length <= maxScriptLength) return parseScenePipe(source)
  ensure(source.length <= 8 * 1024 * 1024, '建模命令超过提交限制')
  const prefix = /^target\s*\|\s*(meshEdit|modeling)\s*\(\s*/.exec(source)
  ensure(prefix && source.endsWith(')'), '仅建模数组可超过脚本长度上限')
  const end = source.lastIndexOf('"')
  ensure(
    end > prefix[0].length && source[prefix[0].length] === '"',
    '需要建模数组',
  )
  const tail = source.slice(end + 1)
  ensure(/^\s*(?:,\s*generation\s*=\s*\d+\s*)?\)$/.test(tail), '无效建模选项')
  const calls = parseScenePipe('target | ' + prefix[1] + '("[]"' + tail)
  calls[0].args[0] = JSON.parse(source.slice(prefix[0].length, end + 1))
  return calls
}

export function validateEdit(edit: SharedEdit): Call {
  ensure(
    identifier(edit?.uid) && typeof edit.source === 'string',
    '无效对象标识',
  )
  const calls = parseBoundEdit(edit.source)
  const op = calls[0]
  const {text, args, options} = op
  ensure(
    calls.length === 1 &&
      (text === 'mesh' ? op.binding === 'target' : op.target === 'target'),
    '仅允许单个 target 操作',
  )
  const [a, b, c] = args
  function check(count: number, keys: string[]) {
    ensure(
      args.length === count &&
        [...options.keys()].every((key) => keys.includes(key)),
      '无效参数',
    )
  }
  switch (text) {
    case 'position':
    case 'rotate':
    case 'scale':
      check(3, [])
      tuple(args, 3)
      if (text === 'scale')
        ensure(
          args.every((n) => Number(n) > 0),
          '缩放值须为正数',
        )
      break
    case 'material':
      check(1, [
        'slot',
        'metalness',
        'roughness',
        'opacity',
        'transmission',
        'ior',
      ])
      ensure(typeof a === 'string' && /^#[0-9a-f]{6}$/i.test(a), '无效材质颜色')
      for (const [key, value] of options)
        ensure(
          typeof value === 'number' &&
            (key === 'slot'
              ? value === 0
              : key === 'ior'
                ? value >= 1 && value <= 2.333
                : value >= 0 && value <= 1),
          '材质参数超出范围',
        )
      break
    case 'meshEdit':
    case 'modeling':
      check(1, text === 'meshEdit' ? ['generation'] : [])
      ensure(
        typeof a === 'string' && Array.isArray(JSON.parse(a)),
        '需要 JSON 数组',
      )
      if (options.has('generation')) {
        const generation = options.get('generation')
        ensure(
          typeof generation === 'number' &&
            Number.isSafeInteger(generation) &&
            generation >= 0,
          '网格代际须为非负整数',
        )
      }
      break
    case 'boolean':
      check(2, ['linked'])
      ensure(
        identifier(a) &&
          ['difference', 'intersection', 'union'].includes(String(b)) &&
          (!options.has('linked') ||
            typeof options.get('linked') === 'boolean'),
        '无效布尔输入',
      )
      break
    case 'bevel':
      check(1, [])
      ensure(typeof a === 'number' && a > 0, '无效倒角')
      break
    case 'resize':
      check(3, [])
      ensure(
        identifier(a) && identifier(b) && typeof c === 'number',
        '无效修改器参数',
      )
      break
    case 'ik':
      check(2, ['mode'])
      ensure(
        identifier(a) &&
          (!options.has('mode') || options.get('mode') === 'local'),
        '仅支持已登记的局部 IK 控制点',
      )
      tuple(b, 3)
      break
    case 'fk':
      check(2, [])
      ensure(
        identifier(a) && Math.hypot(...tuple(b, 4)) >= 1e-10,
        '无效骨骼或四元数',
      )
      break
    case 'move_strip':
      check(2, ['start'])
      ensure(
        identifier(a) &&
          identifier(b) &&
          (!options.has('start') || Number.isFinite(options.get('start'))),
        '无效动画块',
      )
      break
    case 'blend_track':
    case 'blend_strip':
      check(1, text === 'blend_track' ? ['mode', ...layerFields] : stripFields)
      ensure(identifier(a) && options.size, '无效混合参数')
      break
    case 'root_motion':
      check(1, ['strip'])
      ensure(
        identifier(options.get('strip')) && identifier(a),
        '缺少根运动参数',
      )
      break
    case 'action_move':
    case 'action_key':
    case 'action_delete':
      ensure(
        identifier(a) &&
          typeof b === 'number' &&
          b >= 0 &&
          identifier(options.get('strip')),
        '无效关键帧',
      )
      check(
        text === 'action_delete'
          ? 2
          : text === 'action_key' && a.startsWith('bone:')
            ? 5
            : 3,
        ['strip', 'scope'],
      )
      ensure(
        !options.has('scope') ||
          ['all', 'strip'].includes(String(options.get('scope'))),
        '无效动作范围',
      )
      if (text === 'action_move')
        ensure(typeof c === 'number' && c >= 0 && c !== b, '无效移动时间')
      break
    case 'mesh':
      check(0, ['name'])
      ensure(identifier(options.get('name')), '需要网格名称')
      break
    case 'duplicate':
      check(2, [])
      ensure(identifier(a) && identifier(b), '无效副本')
      break
    case 'name':
      check(1, [])
      ensure(identifier(a), '无效名称')
      break
    case 'path':
    case 'camera':
      if (a === 'key' || a === 'move_key') {
        check(4, [])
        ensure(
          identifier(c) &&
            typeof args[3] === 'number' &&
            (text === 'path'
              ? b === 'progress'
              : [
                  'fov',
                  'focalLength',
                  'sensorWidth',
                  'sensorHeight',
                  'pathProgress',
                  'pathOffset',
                  'pathInfluence',
                  'pathRoll',
                ].includes(String(b))),
          '无效原生动画属性或关键帧',
        )
        break
      }
      if (text === 'camera') {
        check(2, [])
        ensure(
          typeof a === 'string' && cameraValue(a, b),
          '无效摄像机属性或参数',
        )
        break
      }
      ensure(typeof a === 'string', '无效路径属性')
      if (a === 'points') {
        check(2, [])
        ensure(typeof b === 'string', '需要控制点 JSON')
      } else if (a === 'closed') {
        check(2, [])
        ensure(typeof b === 'boolean', '需要闭合状态')
      } else if (a === 'progress') {
        check(2, [])
        ensure(bounded(b, 0, 1), '路径进度超出范围')
      } else {
        check(3, [])
        ensure(identifier(b), '无效控制点标识')
        if (a === 'point') tuple(c, 3)
        else
          ensure(
            a === 'u'
              ? bounded(c, 0, 1)
              : a === 'tilt' && typeof c === 'number',
            '无效路径属性或参数',
          )
      }
      break
    case 'path_clip':
      check(2, [])
      ensure(identifier(a) && typeof b === 'string', '无效路径片段标识或数据')
      break
    case 'texture':
      check(2, [])
      ensure(
        typeof a === 'string' &&
          textureFields.includes(a) &&
          (b === '' || identifier(b)),
        '无效贴图槽或资源标识',
      )
      break
    case 'parent':
      check(1, [])
      ensure(a === '' || identifier(a), '无效父级标识')
      break
    case 'delete':
    case 'makeIndependent':
    case 'applyModifiers':
    case 'convertTopology':
    case 'restoreTopology':
      check(0, [])
      break
    default:
      throw new Error('不支持的协作操作 ' + text)
  }
  return op
}
export function sharedOperation(
  edit: SharedEdit,
  context?: SharedDomainContext,
): string
export function sharedOperation(edit: SharedEdit): string
export function sharedOperation(
  edit: SharedEdit,
  context?: SharedDomainContext | number,
): string {
  const op = validateEdit(edit)
  if (op.text === 'texture' && context && typeof context !== 'number') {
    const id = op.args[1]
    ensure(
      context.textures &&
        (id === '' || (typeof id === 'string' && context.textures.has(id))),
      '贴图资源未登记',
    )
  }
  return op.text
}

export function matchesTransformEdit(
  edit: SharedEdit,
  initial: SharedEdit,
  operation: string,
) {
  return (
    ['position', 'rotate', 'scale'].includes(operation) &&
    edit.uid === initial.uid &&
    sharedOperation(edit) === operation
  )
}

function bounded(value: unknown, minimum: number, maximum: number) {
  return typeof value === 'number' && value >= minimum && value <= maximum
}

export function cameraValue(field: string, value: unknown) {
  switch (field) {
    case 'fov':
      return bounded(value, 1, 179)
    case 'focalLength':
    case 'sensorWidth':
    case 'sensorHeight':
      return bounded(value, 1, Number.MAX_VALUE)
    case 'sensorFit':
      return (
        typeof value === 'string' &&
        ['FOV', 'AUTO', 'HORIZONTAL', 'VERTICAL'].includes(value)
      )
    case 'pathKey':
    case 'aimTarget':
      return value === '' || identifier(value)
    case 'pathProgressMode':
      return value === 'shared' || value === 'independent'
    case 'pathProgress':
    case 'pathInfluence':
      return bounded(value, 0, 1)
    case 'pathOffset':
      return bounded(value, -1, 1)
    case 'pathOrient':
    case 'pathTilt':
      return typeof value === 'boolean'
    case 'pathRoll':
      return typeof value === 'number'
    default:
      return false
  }
}
