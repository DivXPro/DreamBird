import React, {useMemo, useState} from 'react'
import type {InspectorSection} from '../../panels/DetailPanel/sharedInspector'
import type {CreationKind} from '../../panels/SequenceEditorPanel/sharedTimelineEditor'
import {PropertyPanelSection} from '../../uiComponents/propertyPanel'
import {Button} from '../ui/controls'
import type {EditCommand} from '../agent/editCommands'
import {sequenceProperties} from './domainPipe'
import {fields, readScene} from './domainScene'
import {PointFields} from './PointFields'
import {TimelineActionFields} from './TimelineActionFields'
import {TimelineKeyFields} from './TimelineKeyFields'
import {anchorParentOptionsFor} from '../aimTargets'
import {materialTextureReads, textureFields} from './domainTexture'
import type {SharedWorkbench} from './sharedUi'

type Operation = EditCommand['operation']
type Field = [
  name: string,
  label: string,
  type: 'text' | 'number' | 'color' | 'vector' | string[],
  optional?: boolean,
]
type Section = InspectorSection | CreationKind
type Action = {
  section: Section
  operation: Operation
  label: string
  fields: Field[]
  options?: Field[]
  nativePath?: boolean
}

function actions(zh: boolean): Action[] {
  const strip: Field = ['strip', zh ? '动画块' : 'Strip', 'text']
  const track: Field = ['track', zh ? '轨道' : 'Track', 'text']
  const time: Field = ['time', zh ? '时间（秒）' : 'Time (s)', 'number']
  const channel: Field = ['channel', zh ? '通道' : 'Channel', 'text']
  const scope: Field = ['scope', zh ? '作用范围' : 'Scope', ['strip', 'all']]
  const key: Field = ['key', zh ? '关键帧' : 'Key', 'text']
  const list: Action[] = [
    {
      section: 'parent',
      operation: 'anchor_parent',
      label: zh ? '按指定时间绑定父级' : 'Bind parent at a specific time',
      fields: [
        ['parent', zh ? '父级' : 'Parent', 'text', true],
        ['at', zh ? '采样时间（秒）' : 'Sample time (seconds)', 'number', true],
      ],
    },
    {
      section: 'material',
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
      section: 'material',
      operation: 'texture',
      label: zh ? '贴图' : 'Texture',
      fields: [
        ['field', zh ? '贴图槽' : 'Texture slot', textureFields],
        ['texture', zh ? '资源' : 'Asset', 'text', true],
      ],
    },
    {
      section: 'path',
      operation: 'path',
      label: zh ? '路径控制点' : 'Path point',
      nativePath: true,
      fields: [
        ['property', zh ? '属性' : 'Property', ['point']],
        ['id', zh ? '控制点' : 'Point', 'text'],
        ['point', 'X, Y, Z', 'vector'],
      ],
    },
    {
      section: 'path',
      operation: 'path',
      label: zh ? '控制点进度与倾斜' : 'Point timing and tilt',
      nativePath: true,
      fields: [
        ['property', zh ? '属性' : 'Property', ['u', 'tilt']],
        ['id', zh ? '控制点' : 'Point', 'text'],
        ['value', zh ? '数值' : 'Value', 'number'],
      ],
    },
    {
      section: 'path',
      operation: 'path',
      label: zh ? '闭合路径' : 'Closed path',
      nativePath: true,
      fields: [
        ['property', zh ? '属性' : 'Property', ['closed']],
        ['closed', zh ? '闭合' : 'Closed', ['true', 'false']],
      ],
    },
    {
      section: 'action_create',
      operation: 'action_create',
      label: zh ? '新建动作片段' : 'Create action and strip',
      fields: [
        track,
        strip,
        ['action', zh ? '动作' : 'Action', 'text'],
        ['start', zh ? '开始（秒）' : 'Start (s)', 'number'],
        ['duration', zh ? '时长（秒）' : 'Duration (s)', 'number'],
        channel,
        ['value', zh ? '初始分量' : 'Initial components', 'vector'],
      ],
    },
    {
      section: 'transform',
      operation: 'ik',
      label: zh ? '反向运动学' : 'Inverse kinematics',
      fields: [
        ['id', zh ? '控制点' : 'Control', 'text'],
        ['target', 'X, Y, Z', 'vector'],
      ],
      options: [['mode', zh ? '求解模式' : 'Solver', ['local', 'fullbody']]],
    },
    {
      section: 'path',
      operation: 'path',
      label: zh ? '批量替换控制点' : 'Replace all points',
      fields: [
        ['property', zh ? '属性' : 'Property', ['points']],
        ['points', zh ? '控制点' : 'Points', 'text'],
      ],
    },
    {
      section: 'action_key',
      operation: 'action_key',
      label: zh ? '动作关键帧' : 'Action key',
      fields: [channel, time, ['value', zh ? '分量' : 'Components', 'vector']],
      options: [
        strip,
        scope,
        ['keyId', zh ? '新增关键帧' : 'New key', 'text', true],
        [
          'interpolation',
          zh ? '插值' : 'Interpolation',
          ['linear', 'hold', 'bezier'],
          true,
        ],
        ['handles', zh ? '贝塞尔控制柄' : 'Bezier handles', 'vector', true],
      ],
    },
  ]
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
    list.push({
      section: 'keyframe',
      operation,
      label: title + (zh ? '新增关键帧' : ' add key'),
      fields: [
        method('add_key'),
        property,
        key,
        time,
        ['value', zh ? '数值' : 'Value', 'number'],
      ],
    })
  }
  return list
}

const catalogs = {en: actions(false), zh: actions(true)}

export function SharedProperties({
  shared,
  view,
  uid,
  disabled,
  created,
  currentValues,
  nativePath,
  section,
  zh,
}: {
  shared: SharedWorkbench
  view: ReturnType<SharedWorkbench['view']>
  uid: string
  disabled: boolean
  created?: (stripId: string) => void
  currentValues: unknown
  nativePath: boolean
  section: Section
  zh: boolean
}) {
  const tools =
    section !== 'modeling'
      ? []
      : view.targets
          .filter((t) => t.uid !== uid && t.operations.includes('boolean'))
          .map((t) => t.uid)
  const choices = (zh ? catalogs.zh : catalogs.en).filter(
    (a) => a.section === section,
  )
  if (tools.length)
    choices.push({
      section: 'modeling',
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
  const available = choices.filter(
    (choice) =>
      !(nativePath && choice.nativePath) &&
      shared.acceptsTarget(uid, choice.operation),
  )
  if (!available.length) return null
  const editor = (
    <ActionEditor
      {...{
        available,
        uid,
        shared,
        disabled,
        view,
        zh,
        nativePath,
        section,
        created,
        currentValues,
      }}
    />
  )
  if (section === 'material' || section === 'path') {
    const title =
      section === 'material'
        ? zh
          ? '材质'
          : 'Material'
        : nativePath
          ? available[0].label
          : zh
            ? '路径控制点'
            : 'Path points'
    return (
      <PropertyPanelSection title={title} defaultOpen={!nativePath}>
        {editor}
      </PropertyPanelSection>
    )
  }
  if (section === 'parent' || section === 'transform') {
    return (
      <details className="cs-shared-options" data-parameter-group={section}>
        <summary>{available[0].label}</summary>
        {editor}
      </details>
    )
  }
  return editor
}

function ActionEditor({
  available,
  uid,
  shared,
  disabled,
  view,
  zh,
  created,
  currentValues,
  nativePath,
  section,
}: {
  available: Action[]
  uid: string
  shared: SharedWorkbench
  disabled: boolean
  view: ReturnType<SharedWorkbench['view']>
  zh: boolean
  created?: (stripId: string) => void
  currentValues: unknown
  nativePath: boolean
  section: Section
}) {
  const [selection, setSelection] = useState('')
  const action =
    available.find((a) => a.label === selection) ??
    (section === 'keyframe'
      ? available.find((a) => a.fields[0][2][0] === 'add_key')
      : undefined) ??
    available[0]
  const [base, setBase] = useState<number>()
  const [invalid, setInvalid] = useState(false)
  const [uploading, setUploading] = useState(false)
  const busy = uploading || disabled
  const snapshot = view.snapshot?.state
  const scene = useMemo(
    () => (snapshot ? readScene(snapshot) : undefined),
    [snapshot, uid],
  )
  const item = scene?.items.get(uid)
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
  const operation = action.operation
  const fixed = action.fields[0][2]
  const method = Array.isArray(fixed) ? fixed[0] : ''
  const target = view.targets.find((t) => t.uid === uid)
  const textures = new Map<string, string>()
  if (operation === 'texture' && scene) {
    for (const source of scene.items.values()) {
      for (const resource of materialTextureReads(source)) {
        const id = resource.slice('texture:'.length)
        if (!textures.has(id))
          textures.set(id, source.key + ' · ' + (textures.size + 1))
      }
    }
  }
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
        if (!shared.textures) throw new Error()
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
          .filter(([name]) => data.has(name) && data.get(name) !== '')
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
      setInvalid(false)
      void shared
        .submitTarget(
          {
            uid,
            operation: action.operation,
            args,
            options,
          },
          base ?? view.revision,
        )
        .then((ok) => {
          if (ok) {
            setBase(undefined)
            created?.(String(data.get('strip') ?? ''))
          } else if (created) setInvalid(true)
        })
    } catch {
      setInvalid(true)
    }
  }
  return (
    <div data-shared-properties={uid} data-property-group={section}>
      {section === 'path' && !nativePath && (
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
      {available.length > 1 && (
        <div role="group" className="cs-shared-options">
          {available.map((choice) => (
            <Button
              key={choice.label}
              type="button"
              aria-pressed={choice === action}
              data-selected={choice === action}
              disabled={busy}
              onClick={() => {
                if (choice === action) return
                setSelection(choice.label)
                setBase(undefined)
                setInvalid(false)
              }}
            >
              {choice.label}
            </Button>
          ))}
        </div>
      )}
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
        <fieldset disabled={busy}>
          {section === 'action_create' || section === 'action_key' ? (
            <TimelineActionFields {...{shared, uid, operation, zh}} />
          ) : section === 'keyframe' ? (
            <TimelineKeyFields {...{shared, operation, zh, currentValues}} />
          ) : section === 'path' || operation === 'ik' ? (
            <PointFields
              {...{shared, uid, operation, zh}}
              property={method}
              onEdit={() => setBase((old) => old ?? view.revision)}
            />
          ) : (
            [...action.fields, ...(action.options ?? [])].map(
              ([name, label, type, optional]) =>
                name === 'parent' ? (
                  <label key={name}>
                    {zh ? '父级' : 'Parent'}
                    <select
                      name={name}
                      defaultValue={String(
                        (target && scene?.objects[target.key]?.parent) || '',
                      )}
                    >
                      {Object.entries(
                        anchorParentOptionsFor(target?.key ?? ''),
                      ).map(([id, title]) => (
                        <option key={id} value={id}>
                          {title}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : name === 'texture' ? (
                  <label key={name}>
                    {zh ? '场景贴图' : 'Scene texture'}
                    <select name={name}>
                      <option value="">{zh ? '无贴图' : 'No texture'}</option>
                      {[...textures].map(([id, title]) => (
                        <option key={id} value={id}>
                          {title}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : Array.isArray(type) &&
                  type.length === 1 &&
                  !optional &&
                  name !== 'operand' ? (
                  <input key={name} type="hidden" name={name} value={type[0]} />
                ) : (
                  <label key={name}>
                    {label}
                    {Array.isArray(type) ? (
                      <select className="cs-ui-input" name={name}>
                        {optional && <option value="">—</option>}
                        {type.map((v) => (
                          <option key={v} value={v}>
                            {name === 'operand'
                              ? view.targets.find((t) => t.uid === v)?.key ?? v
                              : name === 'field'
                                ? [
                                    'Base color',
                                    'Normal',
                                    'Roughness',
                                    'Metalness',
                                    'Emission',
                                  ].map((title, i) =>
                                    zh
                                      ? [
                                          '基础色',
                                          '法线',
                                          '粗糙度',
                                          '金属度',
                                          '自发光',
                                        ][i]
                                      : title,
                                  )[textureFields.indexOf(v)]
                                : v === 'true'
                                  ? zh
                                    ? '是'
                                    : 'Yes'
                                  : v === 'false'
                                    ? zh
                                      ? '否'
                                      : 'No'
                                    : v}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        className="cs-ui-input"
                        defaultValue={
                          type === 'color'
                            ? initialColor
                            : name === 'at'
                              ? shared.studio.sceneProps.project.sheet('Scene')
                                  .sequence.position
                              : undefined
                        }
                        name={name}
                        type={type === 'vector' ? 'text' : type}
                        required={!optional}
                        step={type === 'number' ? 'any' : undefined}
                      />
                    )}
                  </label>
                ),
            )
          )}
          {shared.textures && action.operation === 'texture' && (
            <label>
              {zh ? '上传新贴图' : 'Upload texture'}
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
          {created ? (zh ? '创建' : 'Create') : zh ? '应用' : 'Apply'}
        </Button>
      </form>
    </div>
  )
}
