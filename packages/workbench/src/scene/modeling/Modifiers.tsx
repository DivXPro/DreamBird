import {booleanDraft} from './sharedModeling'
import {sharedUiEditing} from '../collaboration/sharedUiEditing'
import {importCommand} from '../collaboration/importTransport'
import {createImport} from './importBytes'
import {ToolButton, ToolHint} from './ModelToolbar'
import {Button, Input, Checkbox, Disclosure} from '../ui/controls'
import {Select, SelectItem} from '../ui/select'
import {
  Eye,
  Crosshair,
  ArrowsOutCardinal,
  PencilSimple,
  ArrowSquareOut,
  ArrowUp,
  ArrowDown,
  Trash,
  Shapes,
  SlidersHorizontal,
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
  booleanOps,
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
  const close = () => setEditor(undefined)
  const start = (request: CreateRequest) => {
    close()
    create(request)
  }
  const editing = shape.effects?.find((e) => e.id === editor)
  const t = useT()
  const [error, setError] = useState(false)
  const stack = modifierStack(shape)
  const shared = sharedMode ? sharedUiEditing(controller.object) : undefined
  const base = shared?.revision()
  const run = async (next?: Shape) => {
    setError(false)
    if (!next || !(await apply(next))) setError(true)
    else close()
  }
  return (
    <>
      <div className="cs-model-row cs-model-editors">
        <Button
          type="button"
          disabled={readOnly || (shape.effects?.length ?? 0) >= maxEffects}
          onClick={() => start({group: 'pattern'})}
        >
          <Shapes size={16} aria-hidden />
          {t('pg.modeling.generator')}
        </Button>
        <Button
          type="button"
          disabled={readOnly || (shape.effects?.length ?? 0) >= maxEffects}
          onClick={() => start({group: 'recipe'})}
        >
          <SlidersHorizontal size={16} aria-hidden />
          {t('pg.modeling.recipe')}
        </Button>
      </div>
      {sharedMode && (
        <ConstraintTools
          controller={controller}
          viewport={viewport}
          shape={shape}
          readOnly={readOnly}
          apply={apply}
        />
      )}
      {sharedMode ? (
        <GeometryTools
          controller={controller}
          revision={revision}
          viewport={viewport}
          disabled={readOnly || (shape.effects?.length ?? 0) >= maxEffects}
          onAsset={async (format, bytes) => {
            setError(false)
            const ok = await submitGeometry(
              controller,
              shared,
              base,
              shape,
              format,
              bytes,
            )
            if (!ok) setError(true)
            else close()
          }}
        />
      ) : (
        <>
          <GeometryTools
            controller={controller}
            revision={revision}
            viewport={viewport}
            disabled={readOnly || (shape.effects?.length ?? 0) >= maxEffects}
            onAsset={(format, bytes) =>
              start({
                group: 'recipe',
                asset: createImport(format, bytes),
              })
            }
          />
          <ConstraintTools
            controller={controller}
            viewport={viewport}
            shape={shape}
            readOnly={readOnly}
            apply={apply}
          />
        </>
      )}
      {editing?.kind === 'recipe' || editing?.kind === 'operation' ? (
        <RecipeEditor
          key={editing.id + revision}
          shape={shape}
          editing={editing}
          asset={editing.kind === 'recipe' ? editing.asset : undefined}
          readOnly={readOnly}
          run={run}
          close={close}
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
      {(!sharedMode ||
        sharedUiEditing(controller.object)?.accepts('boolean')) && (
        <BooleanTools
          controller={controller}
          viewport={viewport}
          shape={shape}
          readOnly={readOnly}
          run={run}
        />
      )}
      {stack.length > 0 && (
        <div style={{paddingBlock: 4}}>
          <strong style={row}>
            {t('pg.modeling.stack')} · {stack.length}
          </strong>
          {stack.map((m, i) => {
            const preset =
              m.kind === 'operation'
                ? m.op
                : m.kind === 'recipe'
                  ? m.asset?.format.toUpperCase() ??
                    recipes[presetFields(m.code).index]?.name
                  : undefined
            const label =
              t(
                'pg.modeling.' +
                  (m.kind === 'rectOpening'
                    ? 'opening'
                    : m.kind === 'chamfer'
                      ? 'bevel'
                      : m.kind === 'boolean'
                        ? m.operation
                        : m.kind === 'operation'
                          ? 'recipe'
                          : m.kind === 'meshEdit'
                            ? m.op
                            : m.kind === 'duplicateFaces'
                              ? 'mesh.duplicate'
                              : m.kind === 'move'
                                ? 'translate'
                                : m.kind),
              ) +
              (preset ? ' · ' + preset : '') +
              (m.kind === 'chamfer' ? '' : ' #' + m.id.replace(/^\D+/, ''))
            const group = (v: typeof m) =>
              v.kind === 'rectOpening' || v.kind === 'chamfer'
                ? v.kind
                : 'effect'
            const action = (kind: Parameters<typeof modifyStack>[2]) =>
              void run(modifyStack(shape, m.id, kind))
            const conflict = (act: Parameters<typeof modifyStack>[2]) =>
              stackConflict(modifyStack(shape, m.id, act))
            return (
              <div
                key={m.id}
                className="cs-modifier-step"
                data-modifier={m.id}
                data-current={
                  editor === m.id || activeId === m.id ? '' : undefined
                }
                data-failed={failedStep === m.id ? '' : undefined}
              >
                {failedStep === m.id && (
                  <strong style={{flexBasis: '100%'}}>
                    {t('pg.modeling.failedStep')} · {label}
                  </strong>
                )}
                <label
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    flex: 1,
                    minWidth: 0,
                    gap: 4,
                  }}
                >
                  <Checkbox
                    aria-label={
                      m.kind === 'rectOpening'
                        ? t('pg.modeling.stack') + ' #' + m.id.slice(7)
                        : undefined
                    }
                    checked={m.enabled !== false}
                    disabled={readOnly || !!conflict('toggle')}
                    title={
                      conflict('toggle')
                        ? t('pg.modeling.firstOnly')
                        : undefined
                    }
                    onCheckedChange={() => action('toggle')}
                  />
                  {label}
                </label>
                <Button
                  type="button"
                  className="cs-modifier-action"
                  title={t('pg.modeling.previewStep')}
                  aria-label={t('pg.modeling.previewStep') + ' ' + label}
                  disabled={readOnly}
                  onClick={() => inspect(m.id, false)}
                >
                  <Eye size={15} aria-hidden />
                </Button>
                {'anchors' in m &&
                  !(m.kind === 'meshEdit' && m.op === 'knife') && (
                    <Button
                      type="button"
                      className="cs-modifier-action"
                      title={t('pg.modeling.reselect')}
                      aria-label={t('pg.modeling.reselect') + ' ' + label}
                      disabled={readOnly}
                      onClick={() => inspect(m.id, true)}
                    >
                      <Crosshair size={15} aria-hidden />
                    </Button>
                  )}
                {(patternKinds.some((k) => k === m.kind) ||
                  (m.kind === 'operation' && operationGroup(m.op))) && (
                  <Button
                    type="button"
                    className="cs-modifier-action"
                    aria-label={t('pg.modeling.dragModifier') + ' ' + label}
                    title={t('pg.modeling.dragModifier')}
                    disabled={readOnly || !m.enabled}
                    onClick={() => {
                      close()
                      drag(m.id)
                    }}
                  >
                    <ArrowsOutCardinal size={15} aria-hidden />
                  </Button>
                )}
                {(quickKinds.includes(m.kind) ||
                  m.kind === 'recipe' ||
                  m.kind === 'operation' ||
                  m.kind === 'constraint' ||
                  m.kind === 'facePaint' ||
                  (m.kind === 'meshEdit' && m.amount !== undefined)) && (
                  <Button
                    type="button"
                    className="cs-modifier-action"
                    aria-label={t('pg.modeling.parameters') + ' ' + label}
                    title={t('pg.modeling.parameters')}
                    disabled={
                      readOnly ||
                      (!m.enabled &&
                        (m.kind === 'constraint' ||
                          m.kind === 'facePaint' ||
                          m.kind === 'meshEdit'))
                    }
                    onClick={() =>
                      m.kind === 'constraint' ||
                      m.kind === 'facePaint' ||
                      m.kind === 'meshEdit'
                        ? drag(m.id)
                        : setEditor(editor === m.id ? undefined : m.id)
                    }
                  >
                    <PencilSimple size={15} aria-hidden />
                  </Button>
                )}
                {m.kind === 'boolean' && m.source && (
                  <Button
                    type="button"
                    className="cs-modifier-action"
                    disabled={readOnly}
                    title={t('pg.modeling.freeze')}
                    aria-label={t('pg.modeling.freeze')}
                    onClick={() => {
                      const body = viewport
                        .operands(true)
                        .find((b) => b.id === m.source)
                      const triangles = body
                        ? body.ready() && snapshot(viewport.mesh, body.mesh)
                        : m.triangles
                      if (!triangles) {
                        setError(true)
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
                    }}
                  >
                    <ArrowSquareOut size={15} aria-hidden />
                  </Button>
                )}
                {([-1, 1] as const).map((d) => (
                  <Button
                    type="button"
                    className="cs-modifier-action"
                    key={d}
                    aria-label={
                      t(d < 0 ? 'pg.modeling.earlier' : 'pg.modeling.later') +
                      ' ' +
                      label
                    }
                    disabled={
                      readOnly ||
                      !stack[i + d] ||
                      group(stack[i + d]) !== group(m) ||
                      !!conflict(d)
                    }
                    title={
                      conflict(d)
                        ? t('pg.modeling.firstOnly')
                        : t(d < 0 ? 'pg.modeling.earlier' : 'pg.modeling.later')
                    }
                    onClick={() => action(d)}
                  >
                    {d < 0 ? <ArrowUp size={15} /> : <ArrowDown size={15} />}
                  </Button>
                ))}
                <Button
                  className="cs-modifier-action"
                  type="button"
                  title={t('pg.modeling.remove')}
                  aria-label={t('pg.modeling.remove') + ' ' + label}
                  disabled={readOnly}
                  onClick={() => action('delete')}
                >
                  <Trash size={15} aria-hidden />
                </Button>
              </div>
            )
          })}
        </div>
      )}
      {error && (
        <div role="alert" style={row}>
          {t('pg.modeling.rejected')}
        </div>
      )}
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
}: Omit<Props, 'apply'> & {
  controller: SolidController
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
        defaultOpen={standalone}
        onOpenChange={refresh}
        className="cs-model-section"
        label={t('pg.modeling.boolean')}
      >
        <div style={row}>
          <Select
            disabled={readOnly}
            className="cs-ui-input cs-model-field"
            aria-label={t('pg.modeling.boolean')}
            value={operation}
            onValueChange={(nextValue) => setOperation(nextValue as BooleanOp)}
          >
            {booleanOps.map((op) => (
              <SelectItem key={op} value={op}>
                {t('pg.modeling.' + op)}
              </SelectItem>
            ))}
          </Select>
          {!standalone && (
            <ToolButton
              icon={Eye}
              label={t('pg.modeling.previewStep')}
              aria-pressed={preview}
              disabled={disabled}
              onClick={() => setPreview(!preview)}
            />
          )}
        </div>
        <label style={row}>
          <Checkbox
            checked={linked}
            disabled={readOnly}
            onCheckedChange={(isChecked) => setLinked(isChecked)}
          />
          {t('pg.modeling.live')}
        </label>
        <div style={row}>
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
        </div>
        <BooleanPick
          viewport={viewport}
          disabled={disabled}
          standalone={standalone}
          onPick={(item) => select(item.key)}
        />
        {!standalone && (
          <ToolHint>
            {t(linked ? 'pg.modeling.liveHint' : 'pg.modeling.snapshot')}
          </ToolHint>
        )}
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
}: {
  shape: Shape
  editing?: Extract<Effect, {kind: 'recipe' | 'operation'}>
  asset?: RecipeAsset
  readOnly: boolean
  run: (shape: Shape) => void
  close: () => void
}) {
  const t = useT()
  return (
    <div style={{padding: 8}}>
      {asset && (
        <small>
          {t('pg.modeling.recipeImport')} · {asset.format.toUpperCase()}
        </small>
      )}
      <StudioRecipe
        initial={editing?.kind === 'recipe' ? editing.code : undefined}
        initialOperation={editing?.kind === 'operation' ? editing : undefined}
        cancel={close}
        disabled={readOnly}
        apply={(value) => {
          if (readOnly) return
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
          void run(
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
