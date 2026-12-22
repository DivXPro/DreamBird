import {ModifierMenu, type ModifierAction} from './ModifierMenu'
import {Checkbox as Check} from '@base-ui/react/checkbox'
import {BooleanButtons} from './BooleanButtons'
import {booleanDraft} from './sharedModeling'
import {sharedUiEditing} from '../collaboration/sharedUiEditing'
import {importCommand} from '../collaboration/importTransport'
import {createImport} from './importBytes'
import {ToolHint} from './ModelToolbar'
import {Button, Input, Checkbox, Disclosure} from '../ui/controls'
import {Select, SelectItem} from '../ui/select'
import {PropertyPanelSection} from '../../runtime'
import {
  ArrowsOutCardinal,
  Code,
  Cube,
  Eye,
  EyeSlash,
  CaretDown,
  CaretRight,
  DotsSixVertical,
  Intersect,
  SquaresFour,
  Stack,
  Swatches,
  type Icon,
} from '@phosphor-icons/react'
import {meshReferences, applyMeshStep, type MeshStep} from './meshStep'
import {operationGroup, quickKinds} from './modifierTools'
import {hasRoom, operator, toolsFor, type ToolRequest} from './operators'
import {BooleanPick, BooleanPreview} from './BooleanPick'
import {ConstraintTools} from './ConstraintTools'
import {GeometryTools, type RecipeAsset} from './GeometryTools'
import {operationCode, presetFields, recipes} from './recipes'
import {StudioRecipe} from './StudioRecipe'
import type {SolidController} from './commands'
import {ModifierEditor} from './ModifierEditor'
import React, {useState} from 'react'
import {useT} from '@dreamerbird/workbench/i18n'
import {
  appendEffect,
  modifierStack,
  modifyStack,
  maxEffects,
  patternKinds,
  stackConflict,
  validLength,
  type BooleanOp,
  type Effect,
  type Shape,
  type Dimensions,
} from './document'
import {snapshot} from './topology'
import type {Viewport} from './DirectEdit'
import type {FaceSelection} from './selection'

type Props = {
  viewport: Viewport
  readOnly: boolean
  shape: Shape
  apply: (shape: Shape) => Promise<boolean>
}
const row: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 4,
  padding: '4px 8px',
}

export function TopologyEdit({
  picking,
  readOnly,
  shape,
  apply,
  viewport,
}: Props & {
  picking: ReturnType<FaceSelection['read']>
}) {
  const t = useT()
  const [delta, setDelta] = useState(['0', '0', '0'])
  const [depth, setDepth] = useState('0.2')
  const [inset, setInset] = useState('0')
  const [ratio, setRatio] = useState('50')
  const [width, setWidth] = useState('0.05')
  const [thickness, setThickness] = useState('0.1')
  const [radius, setRadius] = useState('0.1')
  const [segments, setSegments] = useState('4')
  if (!picking || shape.editable) return null
  if (!picking.pinned || !picking.anchors) return null
  const submit = (step: MeshStep) => {
    const refs = meshReferences(viewport.mesh, picking, step.tool)
    void apply(applyMeshStep(shape, picking, refs, step))
  }
  const parts = picking.parts ?? []
  const disabled = readOnly || !hasRoom(shape)
  const available = toolsFor(picking, false, !disabled)
  const command = (tool: (typeof available)[number]) => ({
    'data-model-command': operator(tool).id,
  })
  const single = picking.count === 1
  const measure = (
    label: string,
    value: string,
    update: (v: string) => void,
  ) => (
    <label className="cs-model-measure">
      {t('pg.modeling.' + label)}
      <Input
        className="cs-ui-input cs-model-field"
        type="number"
        min="0"
        step="0.01"
        value={value}
        disabled={disabled}
        onChange={(e) => update(e.target.value)}
        name={label}
      />
      m
    </label>
  )
  return (
    <>
      {picking.mode === 'face' && (
        <>
          <div className="cs-model-row cs-topology-row">
            {measure('inset', inset, setInset)}
            {measure('raise', depth, setDepth)}
          </div>
          <div className="cs-model-row cs-topology-row">
            <Button
              {...command('E')}
              type="button"
              disabled={
                !available.includes('E') ||
                parts.length > 64 ||
                ![inset, depth].every(
                  (v) =>
                    v.trim() && (Number(v) === 0 || validLength(Number(v))),
                ) ||
                Number(inset) + Number(depth) === 0
              }
              onClick={() =>
                submit({tool: 'E', inset: Number(inset), depth: Number(depth)})
              }
            >
              {t('pg.modeling.faceDetail')}
            </Button>
          </div>
        </>
      )}
      {single && picking.mode === 'face' && (
        <div className="cs-model-row cs-topology-row">
          {measure('thickness', thickness, setThickness)}
          <Button
            {...command('H')}
            type="button"
            disabled={
              !available.includes('H') || !validLength(Number(thickness))
            }
            onClick={() => submit({tool: 'H', thickness: Number(thickness)})}
          >
            {t('pg.modeling.shell')}
          </Button>
        </div>
      )}
      {picking.mode === 'edge' && (
        <div className="cs-model-row cs-topology-row">
          {measure('radius', radius, setRadius)}
          <label className="cs-model-measure">
            {t('pg.modeling.segments')}
            <Input
              name="segments"
              className="cs-ui-input cs-model-field"
              type="number"
              min={1}
              max={16}
              step={1}
              value={segments}
              disabled={disabled}
              onChange={(e) => setSegments(e.target.value)}
            />
          </label>
          <Button
            {...command('B')}
            type="button"
            disabled={
              !available.includes('B') ||
              parts.length < 1 ||
              parts.length > 64 ||
              !validLength(Number(radius)) ||
              !Number.isInteger(Number(segments)) ||
              Number(segments) < 1 ||
              Number(segments) > 16
            }
            onClick={() =>
              submit({
                tool: 'B',
                radius: Number(radius),
                segments: Number(segments),
              })
            }
          >
            {t('pg.modeling.fillet')}
          </Button>
        </div>
      )}
      {picking.mode === 'edge' && (
        <div className="cs-model-row cs-topology-row">
          {measure('edgeWidth', width, setWidth)}
          <Button
            {...command('V')}
            type="button"
            disabled={
              !available.includes('V') ||
              parts.length > 64 ||
              !validLength(Number(width))
            }
            onClick={() => submit({tool: 'V', width: Number(width)})}
          >
            {t(single ? 'pg.modeling.edgeBevel' : 'pg.modeling.bevelEdges')}
          </Button>
        </div>
      )}
      {single && picking.mode === 'edge' && (
        <div className="cs-model-row cs-topology-row">
          <label className="cs-model-measure">
            {t('pg.modeling.cutPosition')}
            <Input
              name="cutPosition"
              type="number"
              className="cs-ui-input cs-model-field"
              min={1}
              max={99}
              step={1}
              value={ratio}
              disabled={disabled}
              onChange={(e) => setRatio(e.target.value)}
            />{' '}
            %
          </label>
          <Button
            {...command('L')}
            type="button"
            disabled={
              !available.includes('L') ||
              !(Number(ratio) >= 1 && Number(ratio) <= 99)
            }
            onClick={() => submit({tool: 'L', ratio: Number(ratio) / 100})}
          >
            {t('pg.modeling.loopCut')}
          </Button>
        </div>
      )}
      {parts.length === 2 && picking.mode === 'vertex' && (
        <div className="cs-model-row cs-topology-row">
          <Button
            {...command('J')}
            type="button"
            disabled={!available.includes('J')}
            onClick={() => submit({tool: 'J'})}
          >
            {t('pg.modeling.weld')}
          </Button>
        </div>
      )}
      {parts.length === 2 && picking.mode === 'face' && (
        <div className="cs-model-row cs-topology-row">
          <Button
            {...command('F')}
            type="button"
            disabled={!available.includes('F')}
            onClick={() => submit({tool: 'F'})}
          >
            {t('pg.modeling.bridge')}
          </Button>
        </div>
      )}
      <div className="cs-model-row cs-topology-row">
        {['X', 'Y', 'Z'].map((axis, i) => (
          <label key={axis} style={{...row, flex: 1, minWidth: 0, padding: 0}}>
            {axis}
            <Input
              aria-label={'Δ' + axis}
              type="number"
              step="0.01"
              disabled={disabled}
              className="cs-ui-input cs-model-field"
              value={delta[i]}
              onChange={(e) =>
                setDelta(delta.map((v, j) => (i === j ? e.target.value : v)))
              }
            />
          </label>
        ))}{' '}
        m
      </div>
      <div className="cs-model-row cs-topology-row">
        <Button
          {...command('G')}
          type="button"
          disabled={
            !available.includes('G') ||
            !delta.every((v) => v.trim() && Number.isFinite(Number(v))) ||
            !delta.some(Number)
          }
          onClick={() => submit({tool: 'G', delta: delta.map(Number)})}
        >
          {t('pg.modeling.translate')}
        </Button>
        {single && picking.mode === 'edge' && (
          <Button
            {...command('T')}
            type="button"
            disabled={!available.includes('T')}
            onClick={() => submit({tool: 'T'})}
          >
            {t('pg.modeling.split')}
          </Button>
        )}
      </div>
    </>
  )
}

// Both entry points use the captured session and revision, including
// when reading a large local file spans a remote edit.
export async function submitGeometry(
  controller: SolidController,
  shared: ReturnType<typeof sharedUiEditing>,
  base: number | undefined,
  shape: Shape,
  format: Parameters<typeof importCommand>[1],
  bytes: Uint8Array,
) {
  if (
    base === undefined ||
    !shared?.ready() ||
    !shared.accepts('modeling') ||
    shared.revision() !== base
  )
    return false
  const next = appendEffect(shape, {kind: 'recipe', code: 'result = base'})
  return shared.submit(
    [
      {
        object: controller.object,
        ...importCommand(next.effects!.at(-1)!.id, format, bytes),
      },
    ],
    base,
  )
}

type CreateRequest = Extract<ToolRequest, {group: 'pattern' | 'recipe'}>

export function Modifiers({
  booleanFallback,
  controller,
  inspect,
  create,
  failedStep,
  activeId,
  drag,
  revision,
  shape,
  size,
  viewport,
  readOnly,
  apply,
  sharedMode,
}: Props & {
  booleanFallback: React.ReactNode
  controller: SolidController
  inspect: (id: string, reselect: boolean) => void
  create: (request: CreateRequest) => void
  failedStep?: string
  activeId?: string
  size: Dimensions
  revision: string
  drag: (id: string) => void
  sharedMode?: boolean
}) {
  const [editor, setEditor] = useState<string>()
  const [addingBoolean, setAddingBoolean] = useState(false)
  const [moving, setMoving] = useState<string>()
  const [stackOpen, setStackOpen] = useState(false)
  const [error, setError] = useState(false)
  const [failureDetail, setFailureDetail] = useState<string>()
  const close = () => {
    setEditor(undefined)
    setAddingBoolean(false)
    setError(false)
    setFailureDetail(undefined)
  }
  const start = (request: CreateRequest) => {
    setStackOpen(true)
    close()
    create(request)
  }
  const editing = shape.effects?.find((e) => e.id === editor)
  const t = useT()
  const stack = modifierStack(shape)
  const shared = sharedMode ? sharedUiEditing(controller.object) : undefined
  const base = shared?.revision()
  const run = async (next?: Shape) => {
    setError(false)
    setFailureDetail(undefined)
    if (!next || !(await apply(next))) {
      const current = controller.read()
      setError(!current.invalid)
      setFailureDetail(current.detail)
      return false
    }
    close()
    return true
  }
  const text = (key: string) => t('pg.modeling.' + key)
  const full = readOnly || !hasRoom(shape)
  const additions: ModifierAction[] = []
  if (!booleanFallback && (!sharedMode || shared?.accepts('boolean')))
    additions.push({
      label: text('boolean'),
      run: () => {
        setEditor(undefined)
        setAddingBoolean(true)
        setStackOpen(true)
        setError(false)
        setFailureDetail(undefined)
      },
    })
  for (const initialOp of patternKinds) {
    if (
      !['mirror', 'linearArray', 'radialArray'].includes(initialOp) &&
      (shape.kind === 'mesh' || stack.some((m) => m.enabled !== false))
    )
      continue
    additions.push({
      label: text(initialOp),
      run: () => start({group: 'pattern', initialOp}),
    })
  }
  additions.push(
    {label: text('generator'), run: () => start({group: 'pattern'})},
    {label: text('recipe'), run: () => start({group: 'recipe'})},
  )
  const group = (m: (typeof stack)[number]) =>
    m.kind === 'rectOpening' || m.kind === 'chamfer' ? m.kind : 'effect'
  function move(from: number, to: number) {
    if (
      readOnly ||
      from < 0 ||
      from === to ||
      group(stack[from]) !== group(stack[to])
    )
      return
    const step = from < to ? 1 : -1
    let next = shape
    for (let i = from; i !== to; i += step)
      next = modifyStack(next, stack[from].id, step)
    if (!stackConflict(next)) void run(next)
    else {
      setError(true)
      setFailureDetail(undefined)
    }
  }
  return (
    <>
      <PropertyPanelSection
        className="cs-modifier-stack"
        data-property-section="modifiers"
        title={text('stack')}
        count={stack.length}
        open={stackOpen}
        onOpenChange={setStackOpen}
        action={<ModifierMenu actions={additions} disabled={full} />}
      >
        <div className="cs-property-section-tools">
          <GeometryTools
            importOnly
            controller={controller}
            revision={revision}
            viewport={viewport}
            disabled={full}
            onAsset={async (format, bytes) => {
              if (!sharedMode)
                return start({
                  group: 'recipe',
                  asset: createImport(format, bytes),
                })
              const ok = await submitGeometry(
                controller,
                shared,
                base,
                shape,
                format,
                bytes,
              )
              setError(!ok)
              setFailureDetail(ok ? undefined : controller.read().detail)
              if (ok) close()
            }}
          />
        </div>
        {booleanFallback}
        {addingBoolean && !booleanFallback && (
          <BooleanTools
            controller={controller}
            viewport={viewport}
            shape={shape}
            readOnly={readOnly}
            run={run}
            onCancel={close}
          />
        )}
        <div className="cs-property-items">
          {stack.map((m, i) => {
            const preset =
              m.kind === 'operation'
                ? m.op
                : m.kind === 'recipe'
                  ? m.asset?.format.toUpperCase() ??
                    recipes[presetFields(m.code).index]?.name
                  : undefined
            const kind =
              m.kind === 'rectOpening'
                ? 'opening'
                : m.kind === 'chamfer'
                  ? 'bevel'
                  : m.kind === 'meshEdit'
                    ? m.op
                    : m.kind === 'duplicateFaces'
                      ? 'mesh.duplicate'
                      : m.kind === 'move'
                        ? 'translate'
                        : m.kind
            const key =
              preset && operationGroup(preset) === 'surface'
                ? 'surface.' + preset
                : preset === 'extrude2d'
                  ? 'extrude'
                  : preset
            const title =
              m.kind === 'boolean'
                ? text('boolean') + ' · ' + text(m.operation)
                : m.kind === 'recipe' || m.kind === 'operation'
                  ? text('customRecipe')
                  : text(kind)
            const label =
              title +
              (m.kind === 'chamfer' ? '' : ' #' + m.id.replace(/^\D+/, ''))
            const presetLabel = (name: string) => {
              const translated = text(name)
              return translated.startsWith('pg.modeling.') ? name : translated
            }
            const fieldLabel = (name: string) => {
              const translated = t('pg.modeling.recipeField.' + name)
              return translated.startsWith('pg.modeling.') ? name : translated
            }
            const parts: string[] = []
            if (m.kind === 'operation') {
              parts.push(presetLabel(m.op))
              for (const [name, value] of Object.entries(m.params).slice(0, 2))
                parts.push(
                  `${fieldLabel(name)} ${
                    Array.isArray(value) ? `[${value.length}]` : String(value)
                  }`,
                )
            } else if (m.kind === 'recipe') {
              if (m.asset) parts.push(m.asset.format.toUpperCase())
              const matched = recipes[presetFields(m.code).index]
              if (matched) parts.push(presetLabel(matched.name))
              else if (!m.asset) parts.push(text('recipeCustom'))
            } else if ('axis' in m) {
              parts.push(m.axis)
            }
            if ('count' in m) parts.push(String(m.count))
            if (m.kind === 'linearArray') parts.push(`${m.spacing} m`)
            if (m.kind === 'radialArray')
              parts.push(`${m.radius} m`, `${m.step}°`)
            if (m.kind === 'boolean') parts.push(text(m.operation))
            if (m.kind === 'facePaint') parts.push(text('facePaint'))
            const summary = parts.length
              ? parts.join(' · ')
              : '#' + m.id.replace(/^\D+/, '')
            const KindIcon: Icon =
              m.kind === 'recipe' || m.kind === 'operation'
                ? Code
                : m.kind === 'boolean'
                  ? Intersect
                  : m.kind === 'constraint'
                    ? ArrowsOutCardinal
                    : m.kind === 'facePaint'
                      ? Swatches
                      : m.kind === 'meshEdit' || m.kind === 'duplicateFaces'
                        ? SquaresFour
                        : patternKinds.some((pattern) => pattern === m.kind)
                          ? Stack
                          : Cube
            const action = (kind: Parameters<typeof modifyStack>[2]) =>
              void run(modifyStack(shape, m.id, kind))
            const conflict = (act: Parameters<typeof modifyStack>[2]) =>
              stackConflict(modifyStack(shape, m.id, act))
            const external =
              m.kind === 'constraint' ||
              m.kind === 'facePaint' ||
              (m.kind === 'meshEdit' && m.amount !== undefined)
            const editable =
              external ||
              quickKinds.includes(m.kind) ||
              m.kind === 'recipe' ||
              m.kind === 'operation'
            const expanded = editor === m.id
            const actions: ModifierAction[] = [
              {label: text('previewStep'), run: () => inspect(m.id, false)},
            ]
            if ('anchors' in m && !(m.kind === 'meshEdit' && m.op === 'knife'))
              actions.push({
                label: text('reselect'),
                run: () => inspect(m.id, true),
              })
            if (
              patternKinds.some((k) => k === m.kind) ||
              (m.kind === 'operation' && operationGroup(m.op))
            )
              actions.push({
                label: text('dragModifier'),
                disabled: !m.enabled,
                run: () => {
                  close()
                  drag(m.id)
                },
              })
            if (m.kind === 'boolean' && m.source)
              actions.push({
                label: text('freeze'),
                run: () => {
                  const body = viewport
                    .operands(true)
                    .find((b) => b.id === m.source)
                  const triangles = body
                    ? body.ready() && snapshot(viewport.mesh, body.mesh)
                    : m.triangles
                  if (!triangles) {
                    setError(true)
                    setFailureDetail(undefined)
                    return
                  }
                  void run({
                    ...shape,
                    effects: shape.effects?.map((e) =>
                      e === m
                        ? {
                            kind: 'boolean',
                            operation: m.operation,
                            id: m.id,
                            enabled: m.enabled,
                            triangles,
                          }
                        : e,
                    ),
                  })
                },
              })
            if (
              m.kind !== 'rectOpening' &&
              m.kind !== 'chamfer' &&
              !full &&
              !(sharedMode && m.kind === 'boolean')
            ) {
              actions.push({
                label: text('copyModifier'),
                run: () => {
                  const appended = appendEffect(shape, m)
                  const copy = appended.effects?.at(-1)
                  if (copy) void run(modifyStack(appended, copy.id, 'toggle'))
                },
              })
            }
            for (const d of [-1, 1] as const)
              actions.push({
                label: text(d < 0 ? 'earlier' : 'later'),
                disabled:
                  !stack[i + d] ||
                  group(stack[i + d]) !== group(m) ||
                  !!conflict(d),
                run: () => action(d),
              })
            actions.push({
              label: text('remove'),
              disabled: readOnly,
              run: () => action('delete'),
            })
            const Visible = m.enabled === false ? EyeSlash : Eye
            const Arrow = expanded ? CaretDown : CaretRight
            const canMove =
              !readOnly &&
              stack.some((other) => other !== m && group(other) === group(m))
            return (
              <article
                key={m.id}
                className="cs-property-item cs-modifier-step"
                data-property-item=""
                data-expanded={expanded ? '' : undefined}
                data-modifier={m.id}
                data-current={activeId === m.id ? '' : undefined}
                data-failed={failedStep === m.id ? '' : undefined}
                onDragOver={(e) => {
                  if (
                    moving &&
                    moving !== m.id &&
                    stack.some((v) => v.id === moving && group(v) === group(m))
                  ) {
                    e.preventDefault()
                    e.currentTarget.dataset.drop =
                      stack.findIndex((item) => item.id === moving) < i
                        ? 'after'
                        : 'before'
                  }
                }}
                onDragLeave={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node))
                    delete e.currentTarget.dataset.drop
                }}
                onDrop={(e) => {
                  if (!moving) return
                  e.preventDefault()
                  delete e.currentTarget.dataset.drop
                  move(
                    stack.findIndex((v) => v.id === moving),
                    i,
                  )
                  setMoving(undefined)
                }}
              >
                <div className="cs-step-head">
                  <span
                    className="cs-step-grip"
                    draggable={canMove}
                    title={text('reorder')}
                    onDragStart={(e) => {
                      e.dataTransfer.effectAllowed = 'move'
                      e.dataTransfer.setData('text/plain', m.id)
                      setMoving(m.id)
                    }}
                    onDragEnd={() => setMoving(undefined)}
                  >
                    <DotsSixVertical size={17} aria-hidden />
                  </span>
                  <Check.Root
                    className="cs-modifier-action cs-step-eye"
                    aria-label={label}
                    checked={m.enabled !== false}
                    disabled={readOnly || !!conflict('toggle')}
                    title={conflict('toggle') ? text('firstOnly') : label}
                    onCheckedChange={() => action('toggle')}
                  >
                    <Visible size={16} />
                  </Check.Root>
                  <span className="cs-step-icon" aria-hidden>
                    <KindIcon size={14} />
                  </span>
                  {editable ? (
                    <Button
                      className="cs-step-name"
                      aria-label={text('parameters') + ' ' + label}
                      aria-expanded={external ? undefined : expanded}
                      disabled={readOnly || (external && !m.enabled)}
                      onClick={() => {
                        setAddingBoolean(false)
                        if (external) {
                          close()
                          drag(m.id)
                        } else {
                          setError(false)
                          setFailureDetail(undefined)
                          setEditor(expanded ? undefined : m.id)
                        }
                      }}
                    >
                      <span className="cs-step-copy">
                        <span className="cs-step-title">{title}</span>
                        <span className="cs-step-summary">{summary}</span>
                      </span>
                      <Arrow size={13} />
                    </Button>
                  ) : (
                    <span className="cs-step-name">
                      <span className="cs-step-copy">
                        <span className="cs-step-title">{title}</span>
                        <span className="cs-step-summary">{summary}</span>
                      </span>
                    </span>
                  )}
                  <ModifierMenu
                    name={label}
                    actions={actions}
                    disabled={readOnly}
                  />
                </div>
                {failedStep === m.id && (
                  <div className="cs-property-item-error">
                    {text('failedStep')} · {label}
                  </div>
                )}
                {expanded && (
                  <div className="cs-step-body">
                    {editing?.kind === 'recipe' ||
                    editing?.kind === 'operation' ? (
                      <RecipeEditor
                        key={editing.id + revision}
                        shape={shape}
                        editing={editing}
                        asset={
                          editing.kind === 'recipe' ? editing.asset : undefined
                        }
                        variant="item"
                        readOnly={readOnly}
                        run={run}
                        close={close}
                        failureDetail={failureDetail}
                      />
                    ) : (
                      editing && (
                        <ModifierEditor
                          key={editor}
                          shape={shape}
                          size={size}
                          initial={editing}
                          controller={controller}
                          revision={revision}
                          save={apply}
                          disabled={readOnly}
                        />
                      )
                    )}
                    {editing?.kind === 'boolean' && (
                      <>
                        {!sharedMode && (
                          <div className="cs-modifier-row">
                            <span>{text('operand')}</span>
                            <Select
                              className="cs-ui-input cs-model-field"
                              disabled={readOnly}
                              aria-label={text('operand')}
                              value={editing.source ?? ''}
                              onValueChange={(id) => {
                                const tool = viewport
                                  .operands()
                                  .find((item) => item.id === id)
                                const triangles =
                                  tool && snapshot(viewport.mesh, tool.mesh)
                                if (!triangles) {
                                  setError(true)
                                  setFailureDetail(undefined)
                                  return
                                }
                                void run({
                                  ...shape,
                                  effects: shape.effects?.map((item) =>
                                    item === editing
                                      ? {
                                          ...editing,
                                          triangles,
                                          ...(editing.source
                                            ? {source: id}
                                            : {}),
                                        }
                                      : item,
                                  ),
                                })
                              }}
                            >
                              {!editing.source && (
                                <SelectItem value="">
                                  {text('replaceSnapshot')}
                                </SelectItem>
                              )}
                              {viewport.operands().map((item) => (
                                <SelectItem key={item.id} value={item.id}>
                                  {item.key}
                                </SelectItem>
                              ))}
                            </Select>
                          </div>
                        )}
                        <ToolHint>
                          {text(editing.source ? 'liveHint' : 'snapshot')}
                        </ToolHint>
                      </>
                    )}
                  </div>
                )}
              </article>
            )
          })}
        </div>
        {error &&
          editing?.kind !== 'recipe' &&
          editing?.kind !== 'operation' && (
            <div className="cs-property-error" role="alert">
              {failureDetail || t('pg.modeling.rejected')}
            </div>
          )}
      </PropertyPanelSection>
      <ConstraintTools
        controller={controller}
        viewport={viewport}
        shape={shape}
        readOnly={readOnly}
        apply={apply}
      />
    </>
  )
}

export function BooleanTools({
  controller,
  viewport,
  shape,
  readOnly,
  run,
  initialOp,
  standalone,
  onCancel,
}: Omit<Props, 'apply'> & {
  controller: SolidController
  onCancel?: () => void
  initialOp?: BooleanOp
  standalone?: boolean
  run: (shape?: Shape) => void
}) {
  const t = useT()
  const [booleanPreview, setBooleanPreview] =
    useState<ReturnType<Viewport['operands']>[number]>()
  const [linked, setLinked] = useState(false)
  const [operation, setOperation] = useState<BooleanOp>(
    initialOp ?? 'difference',
  )
  const [preview, setPreview] = useState(false)
  const [tools, setTools] = useState(viewport.operands)
  const refresh = () => setTools(viewport.operands())
  const disabled = readOnly || (shape.effects?.length ?? 0) >= maxEffects
  const select = (key: string) => {
    if (!key || disabled) return
    const tool = viewport.operands().find((b) => b.key === key)
    if (preview && tool) return setBooleanPreview(tool)
    const triangles = tool && snapshot(viewport.mesh, tool.mesh)
    void run(
      triangles && tool
        ? booleanDraft(shape, operation, triangles, tool.id, linked)
        : undefined,
    )
  }
  return (
    <>
      {booleanPreview && (
        <BooleanPreview
          viewport={viewport}
          controller={controller}
          operand={booleanPreview}
          operation={operation}
          linked={linked}
          close={() => setBooleanPreview(undefined)}
        />
      )}
      <Disclosure
        data-boolean-tools
        defaultOpen
        onOpenChange={refresh}
        className="cs-model-section"
        label={t('pg.modeling.boolean')}
      >
        <div className={standalone ? undefined : 'cs-boolean-form'}>
          <BooleanButtons
            value={operation}
            disabled={readOnly}
            onChange={setOperation}
          />
          <div className="cs-boolean-operand">
            <Select
              className="cs-ui-input cs-model-field"
              disabled={disabled}
              aria-label={t('pg.modeling.operand')}
              value=""
              onFocus={refresh}
              onValueChange={select}
            >
              <SelectItem value="">{t('pg.modeling.operand')}</SelectItem>
              {tools.map((b) => (
                <SelectItem key={b.key} value={b.key}>
                  {b.key}
                </SelectItem>
              ))}
            </Select>
            <BooleanPick
              compact
              viewport={viewport}
              disabled={disabled}
              standalone={standalone}
              onPick={(item) => select(item.key)}
            />
          </div>
          <div className="cs-boolean-link">
            <label>
              <Checkbox
                checked={linked}
                disabled={readOnly}
                onCheckedChange={setLinked}
              />
              {t('pg.modeling.live')}
            </label>
            {!standalone && (
              <ToolHint>
                {t(linked ? 'pg.modeling.liveHint' : 'pg.modeling.snapshot')}
              </ToolHint>
            )}
          </div>
          {!standalone && (
            <div className="cs-boolean-actions">
              <Button onClick={onCancel}>{t('pg.modeling.cancel')}</Button>
              <Button
                aria-pressed={preview}
                disabled={disabled}
                onClick={() => setPreview(!preview)}
              >
                <Eye size={16} aria-hidden />
                {t('pg.modeling.previewStep')}
              </Button>
            </div>
          )}
        </div>
      </Disclosure>
      {standalone && <ToolHint>{t('pg.modeling.pickInViewport')}</ToolHint>}
    </>
  )
}

export function RecipeEditor({
  shape,
  editing,
  asset,
  readOnly,
  run,
  close,
  variant = 'operator',
  failureDetail,
}: {
  shape: Shape
  editing?: Extract<Effect, {kind: 'recipe' | 'operation'}>
  asset?: RecipeAsset
  readOnly: boolean
  run: (shape: Shape) => Promise<boolean>
  close: () => void
  variant?: 'item' | 'operator'
  failureDetail?: string
}) {
  const t = useT()
  return (
    <div className="cs-recipe-editor-shell">
      {asset && (
        <small className="cs-recipe-asset">
          {t('pg.modeling.recipeImport')} · {asset.format.toUpperCase()}
        </small>
      )}
      <StudioRecipe
        initial={editing?.kind === 'recipe' ? editing.code : undefined}
        initialOperation={editing?.kind === 'operation' ? editing : undefined}
        cancel={close}
        disabled={readOnly}
        variant={variant}
        failureDetail={failureDetail}
        apply={async (value) => {
          if (readOnly) return false
          const updated = asset
            ? {
                kind: 'recipe' as const,
                asset,
                code:
                  value.kind === 'operation'
                    ? operationCode(value)
                    : value.code,
              }
            : value
          return run(
            editing?.kind === 'recipe' || editing?.kind === 'operation'
              ? {
                  ...shape,
                  effects: shape.effects?.map((e) =>
                    e.id === editing.id
                      ? {
                          ...updated,
                          id: editing.id,
                          enabled: editing.enabled,
                        }
                      : e,
                  ),
                }
              : appendEffect(shape, updated),
          )
        }}
      />
    </div>
  )
}
