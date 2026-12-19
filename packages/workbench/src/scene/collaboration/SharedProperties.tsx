import React, {useMemo, useState, useSyncExternalStore} from 'react'
import {useI18n} from '@dreamerbird/workbench/i18n'
import {Button} from '../ui/controls'
import type {EditCommand} from '../agent/editCommands'
import {sequenceProperties} from './domainPipe'
import {fields, readScene} from './domainScene'
import {textureFields} from './domainTexture'
import type {SharedWorkbench} from './sharedUi'

type Operation = EditCommand['operation']
type Field = [
  name: string,
  label: string,
  type: 'text' | 'number' | 'color' | 'vector' | string[],
  optional?: boolean,
]
type Action = {
  operation: Operation
  label: string
  fields: Field[]
  options?: Field[]
}

function actions(zh: boolean): Action[] {
  const strip: Field = ['strip', zh ? '动画块 ID' : 'Strip ID', 'text']
  const track: Field = ['track', zh ? '轨道 ID' : 'Track ID', 'text']
  const time: Field = ['time', zh ? '时间（秒）' : 'Time (s)', 'number']
  const channel: Field = ['channel', zh ? '通道' : 'Channel', 'text']
  const scope: Field = ['scope', zh ? '作用范围' : 'Scope', ['strip', 'all']]
  const key: Field = ['key', zh ? '关键帧 ID' : 'Key ID', 'text']
  const {camera, path} = sequenceProperties
  const list: Action[] = [
    {
      operation: 'anchor_parent',
      label: zh ? '锚点父级' : 'Anchor parent',
      fields: [
        [
          'parent',
          zh ? '父级 ID（留空解除）' : 'Parent ID (empty to unbind)',
          'text',
          true,
        ],
        ['at', zh ? '采样时间（秒）' : 'Sample time (seconds)', 'number', true],
      ],
    },
    {
      operation: 'material',
      label: zh ? '材质' : 'Material',
      fields: [['color', zh ? '颜色' : 'Color', 'color']],
      options: [
        ['roughness', zh ? '粗糙度' : 'Roughness', 'number', true],
        ['metalness', zh ? '金属度' : 'Metalness', 'number', true],
        ['opacity', zh ? '不透明度' : 'Opacity', 'number', true],
        ['transmission', zh ? '透射率' : 'Transmission', 'number', true],
        ['ior', zh ? '折射率' : 'IOR', 'number', true],
      ],
    },
    {
      operation: 'texture',
      label: zh ? '贴图' : 'Texture',
      fields: [
        ['field', zh ? '贴图槽' : 'Texture slot', textureFields],
        [
          'texture',
          zh ? '资源 ID（留空移除）' : 'Asset ID (empty to remove)',
          'text',
          true,
        ],
      ],
    },
    {
      operation: 'camera',
      label: zh ? '摄像机' : 'Camera',
      fields: [
        ['property', zh ? '属性' : 'Property', camera],
        ['value', zh ? '数值' : 'Value', 'number'],
      ],
    },
    {
      operation: 'path',
      label: zh ? '路径进度与变换' : 'Path progress and transform',
      fields: [
        ['property', zh ? '属性' : 'Property', path],
        ['value', zh ? '数值' : 'Value', 'number'],
      ],
    },
    {
      operation: 'path',
      label: zh ? '路径控制点' : 'Path point',
      fields: [
        ['property', zh ? '属性' : 'Property', ['point']],
        ['id', zh ? '控制点 ID' : 'Point ID', 'text'],
        ['point', 'X, Y, Z', 'vector'],
      ],
    },
    {
      operation: 'path',
      label: zh ? '控制点进度与倾斜' : 'Point timing and tilt',
      fields: [
        ['property', zh ? '属性' : 'Property', ['u', 'tilt']],
        ['id', zh ? '控制点 ID' : 'Point ID', 'text'],
        ['value', zh ? '数值' : 'Value', 'number'],
      ],
    },
    {
      operation: 'path',
      label: zh ? '闭合路径' : 'Closed path',
      fields: [
        ['property', zh ? '属性' : 'Property', ['closed']],
        ['closed', zh ? '闭合' : 'Closed', ['true', 'false']],
      ],
    },
    {
      operation: 'path_clip',
      label: zh ? '路径片段' : 'Path clip',
      fields: [['id', zh ? '片段 ID' : 'Clip ID', 'text']],
      options: [
        ['startMs', zh ? '开始（毫秒）' : 'Start (ms)', 'number', true],
        ['endMs', zh ? '结束（毫秒）' : 'End (ms)', 'number', true],
        ['orient', zh ? '沿路径朝向' : 'Orient', ['true', 'false'], true],
      ],
    },
    {
      operation: 'camera',
      label: zh ? '摄像机目标' : 'Camera targeting',
      fields: [
        ['property', zh ? '属性' : 'Property', ['aimTarget', 'pathKey']],
        [
          'target',
          zh
            ? '路径名称或 anchor:锚点名（留空解除）'
            : 'Path name or anchor:name (empty to unbind)',
          'text',
          true,
        ],
      ],
    },
    {
      operation: 'camera',
      label: zh ? '摄像机传感器适配' : 'Camera sensor fit',
      fields: [
        ['property', zh ? '属性' : 'Property', ['sensorFit']],
        ['fit', zh ? '适配' : 'Fit', ['FOV', 'AUTO', 'HORIZONTAL', 'VERTICAL']],
      ],
    },
    {
      operation: 'camera',
      label: zh ? '摄像机路径进度模式' : 'Camera path progress mode',
      fields: [
        ['property', zh ? '属性' : 'Property', ['pathProgressMode']],
        ['mode', zh ? '进度模式' : 'Mode', ['shared', 'independent']],
      ],
    },
    {
      operation: 'camera',
      label: zh ? '摄像机朝向' : 'Camera orientation',
      fields: [
        ['property', zh ? '属性' : 'Property', ['pathOrient', 'pathTilt']],
        ['enabled', zh ? '启用' : 'Enabled', ['true', 'false']],
      ],
    },
    {
      operation: 'blend_track',
      label: zh ? '轨道混合' : 'Track blend',
      fields: [track],
      options: [
        ['weight', zh ? '权重' : 'Weight', 'number', true],
        ['mute', zh ? '静音' : 'Mute', ['true', 'false'], true],
        ['solo', zh ? '独奏' : 'Solo', ['true', 'false'], true],
        ['mode', zh ? '模式' : 'Mode', ['additive', 'replace'], true],
      ],
    },
    {
      operation: 'root_motion',
      label: zh ? '根运动' : 'Root motion',
      fields: [
        [
          'mode',
          zh ? '模式' : 'Mode',
          ['auto', 'inPlace', 'apply', 'original'],
        ],
      ],
      options: [strip],
    },
    {
      operation: 'remove_strip',
      label: zh ? '移除动画块' : 'Remove strip',
      fields: [strip],
    },
    {
      operation: 'action_create',
      label: zh ? '新建动作与动画块' : 'Create action and strip',
      fields: [
        track,
        strip,
        ['action', zh ? '动作 ID' : 'Action ID', 'text'],
        ['start', zh ? '开始（秒）' : 'Start (s)', 'number'],
        ['duration', zh ? '时长（秒）' : 'Duration (s)', 'number'],
        channel,
        [
          'value',
          zh ? '初始分量（逗号分隔）' : 'Initial components (comma-separated)',
          'vector',
        ],
      ],
    },
    {
      operation: 'ik',
      label: zh ? '反向运动学' : 'Inverse kinematics',
      fields: [
        ['id', zh ? '控制点 ID' : 'Control ID', 'text'],
        ['target', 'X, Y, Z', 'vector'],
      ],
      options: [['mode', zh ? '求解模式' : 'Solver', ['local', 'fullbody']]],
    },
    {
      operation: 'path',
      label: zh ? '路径轮廓' : 'Path control points',
      fields: [
        ['property', zh ? '属性' : 'Property', ['points']],
        ['points', zh ? '控制点 JSON' : 'Control points JSON', 'text'],
      ],
    },
    {
      operation: 'action_key',
      label: zh ? '动作关键帧' : 'Action key',
      fields: [
        channel,
        time,
        [
          'value',
          zh ? '分量（逗号分隔）' : 'Components (comma-separated)',
          'vector',
        ],
      ],
      options: [
        strip,
        scope,
        [
          'keyId',
          zh ? '新增关键帧 ID（留空修改已有帧）' : 'New key ID (blank to edit)',
          'text',
          true,
        ],
        [
          'interpolation',
          zh ? '插值' : 'Interpolation',
          ['linear', 'hold', 'bezier'],
          true,
        ],
        ['handles', zh ? '贝塞尔控制柄' : 'Bezier handles', 'vector', true],
      ],
    },
    {
      operation: 'action_move',
      label: zh ? '移动动作关键帧' : 'Move action key',
      fields: [
        channel,
        time,
        ['to', zh ? '目标时间（秒）' : 'Destination (s)', 'number'],
      ],
      options: [strip, scope],
    },
    {
      operation: 'action_delete',
      label: zh ? '删除动作关键帧' : 'Delete action key',
      fields: [channel, time],
      options: [strip, scope],
    },
  ]
  for (const operation of ['path', 'camera'] as const)
    for (const method of ['key', 'move_key'])
      list.push({
        operation,
        label:
          (operation === 'path'
            ? zh
              ? '路径'
              : 'Path'
            : zh
              ? '摄像机'
              : 'Camera') +
          (method === 'key'
            ? zh
              ? '关键帧'
              : ' key'
            : zh
              ? '移动关键帧'
              : ' move key'),
        fields: [
          ['method', zh ? '操作' : 'Action', [method]],
          ['property', zh ? '属性' : 'Property', sequenceProperties[operation]],
          key,
          [
            'value',
            method === 'key' ? (zh ? '数值' : 'Value') : time[1],
            'number',
          ],
        ],
      })
  for (const operation of ['path', 'camera'] as const) {
    const title =
      operation === 'path' ? (zh ? '路径' : 'Path') : zh ? '摄像机' : 'Camera'
    const property: Field = [
      'property',
      zh ? '属性' : 'Property',
      sequenceProperties[operation],
    ]
    const method = (value: string): Field => [
      'method',
      zh ? '操作' : 'Action',
      [value],
    ]
    list.push(
      {
        operation,
        label: title + (zh ? '新增关键帧' : ' add key'),
        fields: [
          method('add_key'),
          property,
          key,
          time,
          ['value', zh ? '数值' : 'Value', 'number'],
        ],
      },
      {
        operation,
        label: title + (zh ? '删除关键帧' : ' delete key'),
        fields: [method('delete_key'), property, key],
      },
      {
        operation,
        label: title + (zh ? '曲线' : ' curve'),
        fields: [
          method('curve'),
          property,
          key,
          ['type', zh ? '插值' : 'Interpolation', ['bezier', 'hold']],
          ['handles', zh ? '控制柄' : 'Handles', 'vector'],
        ],
      },
    )
  }
  return list
}

export function SharedProperties({
  shared,
  uid,
}: {
  shared: SharedWorkbench
  uid: string
}) {
  const view = useSyncExternalStore(shared.subscribe, shared.view)
  const {language} = useI18n()
  const zh = language.startsWith('zh')
  const tools = view.targets
    .filter((t) => t.uid !== uid && t.operations.includes('boolean'))
    .map((t) => t.uid)
  const choices = actions(zh)
  if (tools.length)
    choices.push({
      operation: 'boolean',
      label: zh ? '布尔运算' : 'Boolean',
      fields: [
        ['operand', zh ? '工具物体' : 'Operand', tools],
        [
          'operation',
          zh ? '运算' : 'Operation',
          ['difference', 'union', 'intersection'],
        ],
      ],
      options: [['linked', zh ? '关联输入' : 'Link input', ['false', 'true']]],
    })
  const available = choices.filter(({operation}) =>
    shared.acceptsTarget(uid, operation),
  )
  const [selection, setSelection] = useState('')
  const action = available.find((a) => a.label === selection) ?? available[0]
  const [base, setBase] = useState<number>()
  const [invalid, setInvalid] = useState(false)
  const [uploading, setUploading] = useState(false)
  const busy =
    uploading || !view.online || view.editing || !!view.pending || !!view.lease
  const snapshot = view.snapshot?.state
  const item = useMemo(
    () => (snapshot ? readScene(snapshot).items.get(uid) : undefined),
    [snapshot, uid],
  )
  const [selectedSlot, setSelectedSlot] = useState('')
  const slots = item?.solid ? ['body_tbs0x9'] : item?.entry.materialSlots ?? []
  const slot = slots.includes(selectedSlot) ? selectedSlot : slots[0]
  const overrides = item?.props.materialOverrides
  const current = slot && fields(overrides) ? overrides[slot] : undefined
  const initialColor =
    fields(current) && typeof current.color === 'string'
      ? current.color
      : '#b8b8b8'
  const extraTargets =
    action?.operation === 'ik' ? Object.keys(item?.entry.rig?.points ?? {}) : []
  if (!action) return null
  async function submit(form: HTMLFormElement) {
    if (busy) return
    const data = new FormData(form)
    function value([name, , type]: Field) {
      const raw = String(data.get(name) ?? '').trim()
      if (type === 'number') return Number(raw)
      if (type === 'vector') {
        const values = raw.split(',').map((v) => (v.trim() ? Number(v) : NaN))
        if (!values.every(Number.isFinite)) throw new Error()
        return values
      }
      if (Array.isArray(type) && name !== 'operand' && type.includes('true'))
        return raw === 'true'
      return raw
    }
    try {
      const args = action.fields.map(value)
      const file = data.get('textureFile')
      if (action.operation === 'texture' && file instanceof File && file.size) {
        if (!shared.textures || args[1]) throw new Error()
        setUploading(true)
        try {
          args[1] = await shared.textures.upload(file)
        } finally {
          setUploading(false)
        }
      }
      const index = action.operation === 'action_create' ? 5 : 0
      if (
        (action.operation === 'action_key' ||
          action.operation === 'action_create') &&
        String(args[index]).startsWith('bone:')
      ) {
        const valueIndex = action.operation === 'action_create' ? 6 : 2
        const parts = args[valueIndex] as number[]
        if (parts.length !== 10) throw new Error()
        args.splice(
          valueIndex,
          1,
          parts.slice(0, 3),
          parts.slice(3, 7),
          parts.slice(7),
        )
      }
      const options = Object.fromEntries(
        (action.options ?? [])
          .filter(([name]) => data.get(name) !== '')
          .map((field) => [field[0], value(field)]),
      )
      if (
        (action.operation === 'material' || action.operation === 'texture') &&
        slot &&
        !item?.solid
      )
        options.slot = slot
      if (action.operation === 'ik') {
        const targets = extraTargets
          .filter((id) => data.get('ik:' + id))
          .map((id) => [id, value(['ik:' + id, id, 'vector'])])
        if (targets.length) options.targets = JSON.stringify(targets)
      }
      if (action.operation === 'path_clip') {
        if (!Object.keys(options).length) throw new Error()
        args.push(JSON.stringify(options))
      }
      setInvalid(false)
      void shared
        .submitTarget(
          {
            uid,
            operation: action.operation,
            args,
            options: action.operation === 'path_clip' ? undefined : options,
          },
          base ?? view.revision,
        )
        .then((ok) => {
          if (ok) setBase(undefined)
        })
    } catch {
      setInvalid(true)
    }
  }
  return (
    <section data-shared-properties={uid}>
      {action.operation === 'path' && (
        <Button
          type="button"
          disabled={busy}
          onClick={() => shared.drawPath(view.drawingPath ? undefined : uid)}
        >
          {view.drawingPath
            ? zh
              ? '取消绘制'
              : 'Cancel drawing'
            : zh
              ? '在视口追加控制点（回车确认）'
              : 'Draw points in viewport (Enter to apply)'}
        </Button>
      )}
      <select
        className="cs-ui-input"
        aria-label={zh ? '属性编辑' : 'Edit properties'}
        value={action.label}
        disabled={busy}
        onChange={(e) => {
          setSelection(e.target.value)
          setBase(undefined)
          setInvalid(false)
        }}
      >
        {available.map((a) => (
          <option key={a.label}>{a.label}</option>
        ))}
      </select>
      {(action.operation === 'material' || action.operation === 'texture') &&
        slots.length > 1 && (
          <label>
            {zh ? '材质槽' : 'Material slot'}
            <select
              className="cs-ui-input"
              value={slot}
              disabled={busy}
              onChange={(e) => {
                setSelectedSlot(e.target.value)
                setBase(undefined)
                setInvalid(false)
              }}
            >
              {slots.map((key) => (
                <option key={key}>{key}</option>
              ))}
            </select>
          </label>
        )}
      <form
        key={JSON.stringify([uid, action.label, slot, base ?? view.revision])}
        onChange={() => setBase((old) => old ?? view.revision)}
        onSubmit={(e) => {
          e.preventDefault()
          void submit(e.currentTarget)
        }}
      >
        <fieldset
          disabled={busy}
          style={{
            border: 0,
            margin: 0,
            padding: 0,
            minWidth: 0,
            display: 'grid',
            gap: 4,
          }}
        >
          {[...action.fields, ...(action.options ?? [])].map(
            ([name, label, type, optional]) => (
              <label key={name}>
                {label}
                {Array.isArray(type) ? (
                  <select className="cs-ui-input" name={name}>
                    {optional && <option value="">—</option>}
                    {type.map((v) => (
                      <option key={v}>{v}</option>
                    ))}
                  </select>
                ) : (
                  <input
                    className="cs-ui-input"
                    defaultValue={type === 'color' ? initialColor : undefined}
                    name={name}
                    type={type === 'vector' ? 'text' : type}
                    required={!optional}
                    step={type === 'number' ? 'any' : undefined}
                  />
                )}
              </label>
            ),
          )}
          {extraTargets.length > 0 && (
            <details>
              <summary>
                {zh
                  ? '附加全身目标（留空忽略）'
                  : 'Additional fullbody targets (optional)'}
              </summary>
              {extraTargets.map((id) => (
                <label key={id}>
                  {id}
                  <input
                    className="cs-ui-input"
                    placeholder="X, Y, Z"
                    name={'ik:' + id}
                  />
                </label>
              ))}
            </details>
          )}
          {shared.textures && action.operation === 'texture' && (
            <label>
              {zh
                ? '上传新贴图（资源 ID 留空）'
                : 'Upload texture (leave asset ID blank)'}
              <input
                name="textureFile"
                type="file"
                accept="image/png,image/jpeg,image/webp"
              />
            </label>
          )}
        </fieldset>
        {base !== undefined && base !== view.revision && (
          <Button
            type="button"
            disabled={busy}
            onClick={() => {
              setBase(undefined)
              setInvalid(false)
            }}
          >
            {zh ? '重新加载当前值' : 'Reload current values'}
          </Button>
        )}
        {invalid && (
          <span role="alert">{zh ? '输入无效' : 'Invalid input'}</span>
        )}
        <Button type="submit" disabled={busy}>
          {zh ? '应用' : 'Apply'}
        </Button>
      </form>
    </section>
  )
}
