import {validTrackName} from '../animationStrips/trackName'
import {PRIMITIVE_KINDS} from '../primitives'
import {
  isActionEditorComponent,
  validComponentCurve,
} from '../actionEditor/keys'
import {posePreset} from './domainPosePreset'
import {maxScriptLength, parseScenePipe, type Call} from '../agent/pipe/parser'
import {layerFields, stripFields} from '../agent/pipe/animationBlend'
import {textureFields, type SharedDomainContext} from './domainTexture'
import type {SharedEdit} from './shared'

export const sharedCapabilities = {
  replace_model: 'scene',
  retry_model: 'scene',
  repair_asset: 'scene',
  map_bones: 'scene',
  runtime_extension: 'exclusive',
  import_asset: 'scene',
  rename_asset: 'scene',
  delete_asset: 'scene',
  place_primitive: 'scene',
  place_model: 'scene',
  tree_layout: 'exclusive',
  forget_object: 'scene',
  forget_scene: 'scene',
  sequence_length: 'scene',
  collection: 'exclusive',
  display_name: 'exclusive',
  anchor: 'exclusive',
  anchor_parent: 'exclusive',
  anchor_create: 'scene',
  anchor_delete: 'scene',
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
  pose_contact: 'exclusive',
  gesture: 'exclusive',
  pose_key: 'exclusive',
  pose_clear: 'exclusive',
  pose_default: 'exclusive',
  pose_discard: 'exclusive',
  pose_preset: 'exclusive',
  fk: 'exclusive',
  ik: 'exclusive',
  mirror_pose: 'exclusive',
  rename_track: 'exclusive',
  blend_track: 'exclusive',
  blend_strip: 'exclusive',
  move_strip: 'exclusive',
  align_strips: 'exclusive',
  insert_strip: 'scene',
  pack_transform: 'scene',
  unpack_transform: 'scene',
  add_bone_track: 'scene',
  remove_bone_track: 'scene',
  action_create: 'scene',
  bake_animation: 'scene',
  remove_strip: 'scene',
  action_move: 'exclusive',
  action_key: 'exclusive',
  action_delete: 'exclusive',
  action_fork: 'exclusive',
  root_motion: 'exclusive',
  mesh: 'scene',
  joinMeshes: 'scene',
  separateMesh: 'scene',
  paste_object: 'exclusive',
  paste_snapshot: 'scene',
  duplicate: 'scene',
  name: 'scene',
  delete: 'scene',
  makeIndependent: 'scene',
  parent: 'scene',
  path_create: 'scene',
  camera_create: 'scene',
  camera_delete: 'scene',
  path_delete: 'scene',
  property: 'exclusive',
  modeling_key: 'exclusive',
  transform_key: 'exclusive',
  path: 'exclusive',
  path_orientation: 'exclusive',
  path_clip: 'exclusive',
  camera: 'exclusive',
  texture: 'exclusive',
} as const

export const sharedModelingOperations: ReadonlySet<string> = new Set<
  keyof typeof sharedCapabilities
>([
  'joinMeshes',
  'separateMesh',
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
  // Native sketches carry many points but a fixed command shape. Keep the
  // regular Pipe parser's script and step limits for the non-payload fields.
  const payload =
    /^target\s*=\s*mesh\s*\(\s*name\s*=\s*"(?:[^"\\\r\n]|\\.){1,384}"\s*,\s*(draw|profile)\s*=\s*/u.exec(
      source,
    )
  if (payload) {
    ensure(
      source.endsWith(')') && source[payload[0].length] === '"',
      '无效绘制参数',
    )
    const calls = parseScenePipe(payload[0] + '""' + ')')
    calls[0].options.set(
      payload[1],
      JSON.parse(source.slice(payload[0].length, -1)),
    )
    return calls
  }
  const prefix =
    /^target\s*\|\s*(meshEdit|modeling|bake_animation|runtime_extension|map_bones|repair_asset)\s*\(\s*/.exec(
      source,
    )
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
    case 'anchor_parent':
      check(args.length === 2 ? 2 : 1, [])
      if (args.length === 2)
        ensure(
          typeof b === 'number' && Number.isFinite(b) && b >= 0,
          '无效采样时间',
        )
      ensure(
        a === '' || (identifier(a) && /^(anchor|camera|model|bone):./.test(a)),
        '无效锚点父级',
      )
      break
    case 'anchor':
      check(2, [])
      ensure(
        typeof a === 'string' &&
          /^position\.[xyz]$/.test(a) &&
          Number.isFinite(b),
        '无效锚点位置',
      )
      break
    case 'replace_model':
      check(1, [])
      ensure(identifier(a), 'Invalid replacement')
      break
    case 'retry_model':
      check(0, [])
      break
    case 'repair_asset':
    case 'map_bones':
    case 'runtime_extension': {
      check(1, [])
      const prefix = text === 'runtime_extension' ? 'runtime:' : 'asset:'
      ensure(
        edit.uid.startsWith(prefix) &&
          identifier(edit.uid.slice(prefix.length)) &&
          typeof a === 'string',
        'Invalid extension or asset edit',
      )
      const value = JSON.parse(a)
      ensure(
        value && typeof value === 'object' && !Array.isArray(value),
        'Invalid command payload',
      )
      break
    }
    case 'import_asset':
    case 'rename_asset':
    case 'delete_asset':
      check(text === 'import_asset' ? 5 : text === 'rename_asset' ? 1 : 0, [])
      ensure(
        /^(model|animation|pose)-[a-f0-9]{64}$/.test(edit.uid),
        'Invalid model ID',
      )
      if (text !== 'delete_asset') ensure(identifier(a), 'Invalid model name')
      if (text === 'import_asset')
        ensure(
          identifier(b) &&
            args
              .slice(2)
              .every(
                (n) =>
                  typeof n === 'number' && Number.isSafeInteger(n) && n >= 0,
              ),
          'Invalid model metadata',
        )
      break
    case 'place_primitive':
    case 'place_model': {
      if (text === 'place_primitive')
        ensure(
          PRIMITIVE_KINDS.some((kind) => kind === a),
          '未知基础几何体类型',
        )
      check(2, ['name'])
      const key = options.get('name')
      ensure(
        identifier(a) &&
          identifier(key) &&
          key.length <= 64 &&
          !key.includes('/') &&
          !/^(camera|path|anchor|collection|scene|property):/.test(edit.uid),
        '无效模型或对象标识',
      )
      tuple(b, 3)
      break
    }
    case 'tree_layout':
      check(2, [])
      ensure(
        edit.uid === 'scene:tree' &&
          (a === 'hidden' || a === 'order') &&
          Array.isArray(b) &&
          b.length <= 4096 &&
          b.every(identifier),
        '无效树布局',
      )
      break
    case 'forget_object':
      check(1, [])
      ensure(identifier(a), '无效对象键')
      break
    case 'forget_scene':
      check(0, [])
      ensure(edit.uid === 'scene:Scene', '无效场景标识')
      break
    case 'sequence_length':
      check(1, [])
      ensure(
        edit.uid === 'scene:sequence' &&
          typeof a === 'number' &&
          Number.isFinite(a) &&
          a > 0,
        '无效时间轴长度',
      )
      break
    case 'collection': {
      ensure(
        edit.uid.startsWith('collection:') && identifier(edit.uid.slice(11)),
        '无效集合标识',
      )
      if (a === 'assign') {
        check(2, [])
        ensure(
          Array.isArray(b) &&
            b.length > 0 &&
            b.every(
              (pair) =>
                Array.isArray(pair) &&
                pair.length === 2 &&
                identifier(pair[0]) &&
                Array.isArray(pair[1]) &&
                pair[1].every(identifier),
            ),
          '无效集合分配',
        )
        break
      }
      ensure(
        a === 'create' ||
          a === 'rename' ||
          a === 'delete' ||
          a === 'move' ||
          a === 'remove' ||
          a === 'replace',
        '无效集合操作',
      )
      check(
        a === 'create' ? 3 : a === 'delete' ? 1 : 2,
        a === 'create' ? ['index'] : [],
      )
      if (options.has('index')) {
        const index = options.get('index')
        ensure(
          typeof index === 'number' &&
            Number.isSafeInteger(index) &&
            index >= 0,
          '无效集合位置',
        )
      }
      if (a === 'create' || a === 'rename')
        ensure(
          typeof b === 'string' &&
            b.length > 0 &&
            b.length <= 120 &&
            b.trim() === b &&
            !/[\x00-\x1f\x7f]/.test(b),
          '无效集合名称',
        )
      if (a !== 'rename' && a !== 'delete') {
        const ids = a === 'create' ? c : b
        ensure(
          Array.isArray(ids) &&
            ids.every(identifier) &&
            ids.length === new Set(ids).size &&
            (ids.length > 0 || a === 'create' || a === 'replace'),
          '无效成员列表',
        )
      }
      break
    }
    case 'display_name':
      check(1, [])
      ensure(
        typeof a === 'string' &&
          a.trim() === a &&
          a.length <= 120 &&
          !/[\x00-\x1f\x7f]/.test(a),
        '无效显示名',
      )
      break
    case 'position':
    case 'rotate':
    case 'scale': {
      const axes = options.has('axes') ? options.get('axes') : 'xyz'
      ensure(
        typeof axes === 'string' && /^(?:x|y|z|xy|xz|yz|xyz)$/.test(axes),
        '无效变换轴',
      )
      check(axes.length, ['inherit', 'axes'])
      ensure(
        !options.has('inherit') ||
          (typeof options.get('inherit') === 'string' &&
            /^(?:x|y|z|xy|xz|yz|xyz)$/.test(String(options.get('inherit')))),
        '无效继承轴',
      )
      tuple(args, axes.length)
      if (text === 'scale')
        ensure(
          args.every((n) => Number(n) > 0),
          '缩放值须为正数',
        )
      break
    }
    case 'material': {
      const scalar = [
        'emissive',
        'metalness',
        'roughness',
        'opacity',
        'transmission',
        'ior',
      ]
      check(args.length ? 1 : 0, ['slot', 'clear', ...scalar])
      const clear = options.get('clear') ?? []
      ensure(
        Array.isArray(clear) &&
          clear.length <= scalar.length + 1 &&
          new Set(clear).size === clear.length &&
          clear.every(
            (k) =>
              typeof k === 'string' &&
              (k === 'color' || scalar.includes(k)) &&
              !options.has(k),
          ),
        '无效材质重置字段',
      )
      ensure(
        clear.includes('color')
          ? a === ''
          : args.length
            ? typeof a === 'string' && /^#[0-9a-f]{6}$/i.test(a)
            : clear.length > 0 || scalar.some((k) => options.has(k)),
        '无效材质颜色',
      )
      for (const [key, value] of options) {
        if (key === 'clear') continue
        if (key === 'emissive') {
          ensure(
            typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value),
            '无效自发光颜色',
          )
          continue
        }
        ensure(
          key === 'slot'
            ? value === 0 || identifier(value)
            : typeof value === 'number' &&
                (key === 'ior'
                  ? value >= 1 && value <= 2.333
                  : value >= 0 && value <= 1),
          '材质参数超出范围',
        )
      }
      break
    }
    case 'joinMeshes': {
      check(1, [])
      const ids = JSON.parse(String(a))
      ensure(
        Array.isArray(ids) &&
          ids.length &&
          ids.length < 64 &&
          ids.every(identifier) &&
          new Set([edit.uid, ...ids]).size === ids.length + 1,
        '合并需要 2–64 个不同的网格',
      )
      break
    }
    case 'separateMesh': {
      check(a === 'selected' ? 3 : 2, [])
      ensure(
        ['sources', 'selected', 'loose'].includes(String(a)) &&
          identifier(b) &&
          b.length <= 240,
        '无效的分离参数',
      )
      if (a === 'selected') {
        const pick = JSON.parse(String(c))
        ensure(
          pick && typeof pick === 'object' && !Array.isArray(pick),
          '无效网格选区',
        )
        if ('mode' in pick) {
          ensure(
            ['vertex', 'edge', 'face'].includes(pick.mode) &&
              Array.isArray(pick.ids) &&
              pick.ids.length &&
              pick.ids.every((id: unknown) => Number.isSafeInteger(id)),
            '无效网格选区',
          )
        } else {
          const keys = Object.keys(pick)
          ensure(
            keys.length > 0 &&
              keys.every((key) => ['vertices', 'edges', 'faces'].includes(key)),
            '无效网格选区',
          )
          let total = 0
          for (const key of keys) {
            const ids = pick[key]
            ensure(
              Array.isArray(ids) &&
                ids.every((id: unknown) => Number.isSafeInteger(id)),
              '无效网格选区',
            )
            total += ids.length
          }
          ensure(total > 0, '无效网格选区')
        }
      }
      break
    }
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
      check(2, ['mode', 'targets', 'rotation', 'limits'])
      if (options.has('limits'))
        ensure(typeof options.get('limits') === 'boolean', 'limits 需要布尔值')
      if (options.has('rotation')) {
        const rotation = tuple(options.get('rotation'), 4)
        ensure(Math.hypot(...rotation) > 1e-10, '无效目标旋转')
      }
      if (options.has('targets')) {
        const raw = options.get('targets')
        ensure(
          options.get('mode') === 'fullbody' && typeof raw === 'string',
          '多个目标需要全身 IK',
        )
        const targets = JSON.parse(raw)
        ensure(
          Array.isArray(targets) && targets.length > 0 && targets.length < 64,
          '无效附加目标数量',
        )
        const ids = new Set([a])
        for (const point of targets) {
          ensure(
            Array.isArray(point) &&
              (point.length === 2 || point.length === 3) &&
              identifier(point[0]) &&
              !ids.has(point[0]),
            '控制点重复或无效',
          )
          ids.add(point[0])
          tuple(point[1], 3)
          if (point.length === 3)
            ensure(Math.hypot(...tuple(point[2], 4)) > 1e-10, '无效目标旋转')
        }
      }
      ensure(
        identifier(a) &&
          (!options.has('mode') ||
            options.get('mode') === 'local' ||
            options.get('mode') === 'fullbody'),
        '需要已登记的 IK 控制点和有效求解模式',
      )
      tuple(b, 3)
      break
    case 'mirror_pose':
      check(1, [])
      ensure(
        ['swap', 'leftToRight', 'rightToLeft'].includes(String(a)),
        '无效镜像方向',
      )
      break
    case 'pose_contact':
      check(2, [])
      ensure(identifier(a) && typeof b === 'string', '无效接触约束')
      break
    case 'pose_clear':
    case 'pose_discard':
      check(0, [])
      break
    case 'pose_default':
      check(1, [])
      ensure(
        a === '' || validSequenceValue('pose_key', 'pose', a),
        '无效默认姿势',
      )
      break
    case 'pose_preset':
      check(1, ['replace'])
      if (options.has('replace'))
        ensure(options.get('replace') === true, '无效姿势替换模式')
      if (a !== '' || !options.has('replace')) posePreset(a)
      break
    case 'fk':
      check(2, ['limits'])
      if (options.has('limits'))
        ensure(typeof options.get('limits') === 'boolean', 'limits 需要布尔值')
      ensure(
        identifier(a) && Math.hypot(...tuple(b, 4)) >= 1e-10,
        '无效骨骼或四元数',
      )
      break
    case 'pack_transform':
      check(2, [])
      ensure(
        identifier(a) &&
          typeof b === 'string' &&
          [
            '*',
            'position',
            'rotation',
            'scale',
            ...transformProperties,
          ].includes(b),
        '无效变换范围',
      )
      break
    case 'unpack_transform':
      check(2, [])
      ensure(identifier(a) && typeof b === 'boolean', '需要动画块和烘焙选项')
      break
    case 'add_bone_track':
    case 'remove_bone_track':
      check(1, [])
      ensure(identifier(a), '无效轨道标识')
      break
    case 'insert_strip':
      check(6, ['sourceInMs', 'curve'])
      ensure(
        identifier(a) &&
          identifier(b) &&
          identifier(c) &&
          typeof args[3] === 'number' &&
          Number.isFinite(args[3]) &&
          args[3] >= 0 &&
          typeof args[4] === 'number' &&
          Number.isFinite(args[4]) &&
          args[4] > 0 &&
          typeof args[5] === 'number' &&
          Number.isSafeInteger(args[5]) &&
          args[5] > 0,
        '无效动画片段',
      )
      break
    case 'align_strips': {
      check(5, [])
      const [, , , yaw] = tuple(args[4], 4)
      ensure(
        identifier(a) &&
          identifier(b) &&
          a !== b &&
          typeof c === 'number' &&
          Number.isFinite(c) &&
          c > 0 &&
          typeof args[3] === 'number' &&
          Number.isFinite(args[3]) &&
          args[3] >= 0 &&
          Math.abs(yaw) <= Math.PI,
        '无效过渡对齐参数',
      )
      break
    }
    case 'move_strip':
      check(2, ['start', 'source_in', 'source_out', 'repeat', 'curve'])
      for (const key of ['source_in', 'source_out', 'repeat']) {
        if (options.has(key))
          ensure(Number.isFinite(options.get(key)), '无效动画块时间')
      }
      ensure(
        identifier(a) &&
          identifier(b) &&
          (!options.has('start') || Number.isFinite(options.get('start'))),
        '无效动画块',
      )
      break
    case 'rename_track':
      check(2, [])
      ensure((a === '' || identifier(a)) && validTrackName(b), '无效轨道名称')
      break
    case 'blend_track':
    case 'blend_strip':
      check(1, text === 'blend_track' ? ['mode', ...layerFields] : stripFields)
      ensure(identifier(a) && options.size, '无效混合参数')
      break
    case 'root_motion':
      check(1, ['strip', 'settings'])
      ensure(
        identifier(options.get('strip')) && identifier(a),
        '缺少根运动参数',
      )
      break
    case 'bake_animation':
      check(1, [])
      ensure(typeof a === 'string', '烘焙数据无效')
      break
    case 'remove_strip':
      check(1, [])
      ensure(identifier(a), '无效动画块 ID')
      break
    case 'action_create':
      ensure(
        identifier(a) &&
          identifier(b) &&
          identifier(c) &&
          typeof args[3] === 'number' &&
          args[3] >= 0 &&
          typeof args[4] === 'number' &&
          args[4] > 0 &&
          identifier(args[5]),
        '无效轨道、动画块、动作或时间范围',
      )
      check(args[5].startsWith('bone:') ? 9 : 7, [])
      break
    case 'action_move':
    case 'action_key':
    case 'action_delete': {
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
        text === 'action_key'
          ? [
              'strip',
              'scope',
              'keyId',
              'replaces',
              'interpolation',
              'handles',
              'componentCurves',
            ]
          : ['strip', 'scope'],
      )
      ensure(
        !options.has('scope') ||
          ['all', 'strip'].includes(String(options.get('scope'))),
        '无效动作范围',
      )
      if (options.has('keyId'))
        ensure(identifier(options.get('keyId')), '无效关键帧 ID')
      if (options.has('replaces'))
        ensure(
          identifier(options.get('replaces')) &&
            identifier(options.get('keyId')) &&
            options.get('replaces') !== options.get('keyId'),
          '无效的替换关键帧',
        )
      if (options.has('interpolation'))
        ensure(
          ['hold', 'linear', 'bezier', 'default'].includes(
            String(options.get('interpolation')),
          ),
          '无效插值模式',
        )
      if (options.has('handles')) {
        ensure(
          options.get('interpolation') === 'bezier',
          '控制柄需要贝塞尔插值',
        )
        tuple(options.get('handles'), 4)
      }
      if (options.has('componentCurves')) {
        const raw = options.get('componentCurves')
        ensure(typeof raw === 'string', '无效分量曲线')
        const curves: unknown = JSON.parse(raw)
        ensure(
          curves &&
            typeof curves === 'object' &&
            !Array.isArray(curves) &&
            Object.entries(curves).every(
              ([name, curve]) =>
                isActionEditorComponent(name) &&
                (a.startsWith('bone:') || name.startsWith(a + '.')) &&
                validComponentCurve(curve) &&
                Object.keys(curve).every(
                  (key) => key === 'interpolation' || key === 'handles',
                ),
            ),
          '无效分量曲线',
        )
      }
      if (text === 'action_move')
        ensure(typeof c === 'number' && c >= 0 && c !== b, '无效移动时间')
      break
    }
    case 'action_fork':
      check(1, ['strip', 'revert'])
      ensure(
        identifier(a) && identifier(options.get('strip')),
        '无效动作或动画片段',
      )
      if (options.has('revert'))
        ensure(typeof options.get('revert') === 'boolean', '无效回退标记')
      break
    case 'mesh':
      check(0, ['name', 'draw', 'profile'])
      ensure(identifier(options.get('name')), '需要网格名称')
      ensure(
        !(options.has('draw') && options.has('profile')),
        '不能组合轮廓与自由绘制',
      )
      for (const k of ['draw', 'profile'])
        if (options.has(k))
          ensure(typeof options.get(k) === 'string', '需要绘制参数')
      break
    case 'paste_snapshot':
      check(3, [])
      ensure(
        identifier(a) &&
          a !== edit.uid &&
          typeof b === 'number' &&
          b >= 0 &&
          typeof c === 'number' &&
          c >= 0,
        '无效快照或时间',
      )
      break
    case 'paste_object':
      check(1, [])
      ensure(identifier(a) && a !== edit.uid, '需要不同的来源对象')
      break
    case 'duplicate':
      check(2, [])
      ensure(identifier(a) && identifier(b), '无效副本')
      break
    case 'name':
      check(1, [])
      ensure(identifier(a), '无效名称')
      break
    case 'anchor_create':
      check(1, [])
      ensure(
        edit.uid.startsWith('anchor:') && identifier(edit.uid.slice(7)),
        '无效锚点标识',
      )
      tuple(a, 3)
      break
    case 'anchor_delete':
    case 'camera_create':
    case 'camera_delete':
    case 'path_delete': {
      if (text === 'camera_create' && args.length) {
        check(2, [])
        tuple(a, 3)
        tuple(b, 3)
      } else check(0, [])
      const prefix =
        text === 'anchor_delete'
          ? 'anchor:'
          : text === 'path_delete'
            ? 'path:'
            : 'camera:'
      ensure(
        edit.uid.startsWith(prefix) &&
          identifier(edit.uid.slice(prefix.length)),
        '无效场景资源标识',
      )
      break
    }
    case 'path_create':
      check(2, ['position'])
      if (options.has('position')) tuple(options.get('position'), 3)
      ensure(
        edit.uid.startsWith('path:') &&
          identifier(edit.uid.slice(5)) &&
          identifier(a) &&
          typeof b === 'string',
        '无效路径名称、标识或控制点',
      )
      break
    case 'gesture':
    case 'pose_key':
    case 'property':
    case 'modeling_key':
    case 'transform_key':
    case 'path':
    case 'camera':
      const validPath = (path: unknown): path is string =>
        identifier(path) &&
        (text === 'property'
          ? path.length <= 240 &&
            path.split('.').length <= 16 &&
            path.split('.').every(identifier)
          : sequenceProperties[text].includes(path))
      if (
        text !== 'pose_key' &&
        (a === 'reset' ||
          a === 'add_track' ||
          a === 'make_static' ||
          a === 'set')
      ) {
        const writesValue = a === 'make_static' || a === 'set'
        check(writesValue ? 3 : 2, [])
        ensure(
          validPath(b) &&
            (!writesValue ||
              text === 'property' ||
              validSequenceValue(text, b, c)),
          '无效属性或数值',
        )
        break
      }
      if (
        text === 'gesture' ||
        text === 'modeling_key' ||
        text === 'transform_key' ||
        text === 'pose_key' ||
        text === 'property'
      )
        ensure(
          a === 'delete_key' ||
            a === 'move_key' ||
            a === 'paste_key' ||
            a === 'add_key' ||
            a === 'key' ||
            a === 'curve',
          '无效变换关键帧',
        )
      if (a === 'paste_key') {
        check(8, [])
        const [left, , right] = tuple(args[6], 4)
        ensure(
          identifier(c) &&
            validPath(b) &&
            typeof args[3] === 'number' &&
            (text === 'property' || validSequenceValue(text, b, args[4])) &&
            (args[5] === 'bezier' || args[5] === 'hold') &&
            left >= 0 &&
            left <= 1 &&
            right >= 0 &&
            right <= 1 &&
            typeof args[7] === 'boolean',
          '无效粘贴关键帧',
        )
        break
      }
      if (
        ['key', 'move_key', 'add_key', 'delete_key', 'curve'].includes(
          String(a),
        )
      ) {
        check(
          a === 'delete_key' ? 3 : a === 'add_key' || a === 'curve' ? 5 : 4,
          text === 'pose_key' && a === 'delete_key' ? ['inheritDefault'] : [],
        )
        if (options.has('inheritDefault'))
          ensure(options.get('inheritDefault') === true, '无效默认姿势恢复选项')
        if (a === 'curve') {
          ensure(args[3] === 'bezier' || args[3] === 'hold', '无效插值模式')
          const [left, , right] = tuple(args[4], 4)
          ensure(
            left >= 0 && left <= 1 && right >= 0 && right <= 1,
            '控制柄位置超出范围',
          )
        }
        if (a === 'add_key' && text !== 'property')
          ensure(
            text === 'pose_key' || text === 'gesture'
              ? validSequenceValue(text, String(b), args[4])
              : typeof args[4] === 'number',
            '无效关键帧值',
          )
        ensure(
          identifier(c) &&
            (a === 'delete_key' ||
              a === 'curve' ||
              ((text === 'pose_key' || text === 'gesture') && a === 'key'
                ? validSequenceValue(text, String(b), args[3])
                : (a === 'key' && text === 'property') ||
                  typeof args[3] === 'number')) &&
            validPath(b),
          '无效原生动画属性或关键帧',
        )
        break
      }
      ensure(text !== 'property', '无效属性操作')
      if (typeof a === 'string' && transformProperties.includes(a)) {
        check(2, [])
        ensure(
          sequenceProperties[text].includes(a) &&
            validSequenceValue(text, a, b),
          '无效变换属性',
        )
        break
      }
      if (text === 'camera') {
        check(a === 'aimTarget' && args.length === 3 ? 3 : 2, [])
        if (args.length === 3)
          ensure(
            typeof c === 'number' && Number.isFinite(c) && c >= 0,
            '无效采样时间',
          )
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
    case 'path_orientation':
      check(args.length ? 1 : 0, ['influence', 'tilt'])
      ensure(
        args.length
          ? a === 'default' || typeof a === 'boolean'
          : options.size > 0,
        '无效角色路径朝向',
      )
      if (options.has('influence'))
        ensure(
          options.get('influence') === 'default' ||
            bounded(options.get('influence'), 0, 1),
          '无效角色路径权重',
        )
      if (options.has('tilt'))
        ensure(
          options.get('tilt') === 'default' ||
            typeof options.get('tilt') === 'boolean',
          '无效角色路径倾斜',
        )
      break
    case 'path_clip':
      check(2, [])
      ensure(identifier(a) && typeof b === 'string', '无效路径片段标识或数据')
      break
    case 'texture':
      check(2, ['slot', 'inherit'])
      ensure(
        !options.has('inherit') ||
          (b === '' &&
            ['field', 'slot', 'overrides'].some(
              (value) => options.get('inherit') === value,
            )),
        '无效贴图继承范围',
      )
      ensure(
        !options.has('slot') || identifier(options.get('slot')),
        '无效材质槽',
      )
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
  if (op.text === 'insert_strip' && context && typeof context !== 'number')
    ensure(
      context.animationCatalog?.clips.has(String(op.args[2])),
      '动作未登记',
    )
  if (op.text === 'place_model' && context && typeof context !== 'number') {
    ensure(context.models?.has(String(op.args[0])), '模型资源未登记')
  }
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

const axes = (name: string) => ['x', 'y', 'z'].map((axis) => name + '.' + axis)
const poseProperties = [...axes('position'), ...axes('rotation')]
export const transformProperties = [...poseProperties, ...axes('scale')]
export const sequenceProperties = {
  gesture: ['gestureL', 'gestureR'],
  pose_key: ['pose'],
  modeling_key: [
    'modelingParams.width',
    'modelingParams.height',
    'modelingParams.depth',
  ],
  transform_key: transformProperties,
  path: ['progress', ...transformProperties],
  camera: [
    'fov',
    'focalLength',
    'sensorWidth',
    'sensorHeight',
    'pathProgress',
    'pathOffset',
    'pathInfluence',
    'pathRoll',
    ...poseProperties,
  ],
}

export function validSequenceValue(type: string, prop: string, value: unknown) {
  if (type === 'gesture') {
    if (!sequenceProperties.gesture.includes(prop) || typeof value !== 'string')
      return false
    if (!value) return true
    try {
      const {id} = JSON.parse(value)
      return identifier(id) && value === JSON.stringify({kind: 'lib', id})
    } catch {
      return false
    }
  }
  if (type === 'pose_key') {
    if (prop !== 'pose' || typeof value !== 'string') return false
    try {
      const {bones} = JSON.parse(value)
      return (
        JSON.stringify({
          kind: 'custom',
          bones: posePreset(JSON.stringify(bones)),
        }) === value
      )
    } catch {
      return false
    }
  }
  if (typeof value !== 'number' || !Number.isFinite(value)) return false
  if (type === 'modeling_key')
    return (
      sequenceProperties.modeling_key.includes(prop) &&
      bounded(value, 0.001, 10000)
    )
  if (transformProperties.includes(prop))
    return !prop.startsWith('scale.') || value > 0
  return type === 'path' ? bounded(value, 0, 1) : cameraValue(prop, value)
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
