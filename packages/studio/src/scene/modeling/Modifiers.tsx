import {meshReferences, applyMeshStep, type MeshStep} from './meshStep'
import {operationGroup, quickKinds} from './modifierTools'
import {hasRoom, operator, toolsFor} from './operators'
import {BooleanPick, BooleanPreview} from './BooleanPick'
import {ConstraintTools} from './ConstraintTools'
import {GeometryTools, type RecipeAsset} from './GeometryTools'
import {operationCode, presetFields, recipes} from './recipes'
import {StudioRecipe} from './StudioRecipe'
import type {SolidController} from './commands'
import {ModifierEditor} from './ModifierEditor'
import React, {useState} from 'react'
import {useT} from '@dreamerbird/studio/i18n'
import {DetailPanelButton as Button} from '../../runtime'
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
const field: React.CSSProperties = {
  flex: 1,
  minWidth: 0,
  width: '100%',
  color: 'inherit',
  background: 'var(--theatre-ui-hover,#343637)',
  borderRadius: 4,
  border: '1px solid #8884',
  padding: 4,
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
  if (!picking) return null
  const hint = (
    <div style={{padding: '4px 8px', opacity: 0.8}}>
      <div>
        {t('pg.modeling.multi')} · {picking.count ?? 0}
      </div>
      <div>{t('pg.modeling.boxPick')}</div>
    </div>
  )
  if (!picking.pinned || !picking.anchors) return hint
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
    <label style={{...row, flex: 1, minWidth: 0, padding: 0}}>
      {t('pg.modeling.' + label)}
      <input
        style={field}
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
      {hint}
      {picking.mode === 'face' && (
        <>
          <div style={row}>
            {measure('inset', inset, setInset)}
            {measure('raise', depth, setDepth)}
          </div>
          <div style={row}>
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
        <div style={row}>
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
        <div style={row}>
          {measure('radius', radius, setRadius)}
          <label style={{...row, flex: 1, minWidth: 0, padding: 0}}>
            {t('pg.modeling.segments')}
            <input
              name="segments"
              style={field}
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
        <div style={row}>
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
        <div style={row}>
          <label style={{...row, flex: 1, minWidth: 0, padding: 0}}>
            {t('pg.modeling.cutPosition')}
            <input
              name="cutPosition"
              type="number"
              style={field}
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
        <div style={row}>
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
        <div style={row}>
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
      <div style={row}>
        {['X', 'Y', 'Z'].map((axis, i) => (
          <label key={axis} style={{...row, flex: 1, minWidth: 0, padding: 0}}>
            {axis}
            <input
              aria-label={'Δ' + axis}
              type="number"
              step="0.01"
              disabled={disabled}
              style={field}
              value={delta[i]}
              onChange={(e) =>
                setDelta(delta.map((v, j) => (i === j ? e.target.value : v)))
              }
            />
          </label>
        ))}{' '}
        m
      </div>
      <div style={row}>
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

export function Modifiers({
  controller,
  inspect,
  failedStep,
  activeId,
  drag,
  revision,
  shape,
  size,
  viewport,
  readOnly,
  apply,
}: Props & {
  controller: SolidController
  inspect: (id: string, reselect: boolean) => void
  failedStep?: string
  activeId?: string
  size: Dimensions
  revision: string
  drag: (id: string) => void
}) {
  const [draft, setDraft] = useState<{
    revision: string
    id: string
    asset?: RecipeAsset
  }>()
  const editor = draft?.revision === revision ? draft.id : undefined
  const setEditor = (id?: string) => setDraft(id ? {id, revision} : undefined)
  const close = () => setEditor(undefined)
  const editing = shape.effects?.find((e) => e.id === editor)
  const t = useT()
  const [error, setError] = useState(false)
  const stack = modifierStack(shape)
  const run = async (next?: Shape) => {
    setError(false)
    if (!next) setError(true)
    else if (await apply(next)) close()
  }
  return (
    <>
      <div style={row}>
        <Button
          type="button"
          disabled={readOnly || (shape.effects?.length ?? 0) >= maxEffects}
          onClick={() => setEditor(editor === 'new' ? undefined : 'new')}
        >
          {t('pg.modeling.generator')}
        </Button>
        <Button
          type="button"
          disabled={readOnly || (shape.effects?.length ?? 0) >= maxEffects}
          onClick={() => setEditor(editor === 'recipe' ? undefined : 'recipe')}
        >
          {t('pg.modeling.recipe')}
        </Button>
      </div>
      <GeometryTools
        controller={controller}
        revision={revision}
        viewport={viewport}
        disabled={readOnly || (shape.effects?.length ?? 0) >= maxEffects}
        onAsset={(asset) => setDraft({revision, id: 'recipe', asset})}
      />
      <ConstraintTools
        controller={controller}
        viewport={viewport}
        shape={shape}
        readOnly={readOnly}
        apply={apply}
      />
      {editing?.kind === 'recipe' ||
      editing?.kind === 'operation' ||
      editor === 'recipe' ? (
        <RecipeEditor
          key={editor + (draft?.asset ? 'asset' : '')}
          shape={shape}
          editing={
            editing?.kind === 'operation' || editing?.kind === 'recipe'
              ? editing
              : undefined
          }
          asset={editing?.kind === 'recipe' ? editing.asset : draft?.asset}
          readOnly={readOnly}
          run={run}
          close={close}
        />
      ) : (
        (editing || editor === 'new') && (
          <ModifierEditor
            key={editor}
            shape={shape}
            size={size}
            initial={editing}
            close={close}
            save={apply}
            disabled={readOnly}
          />
        )
      )}
      <BooleanTools
        controller={controller}
        viewport={viewport}
        shape={shape}
        readOnly={readOnly}
        run={run}
      />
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
                style={{...row, flexWrap: 'wrap'}}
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
                  <input
                    type="checkbox"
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
                    onChange={() => action('toggle')}
                  />
                  {label}
                </label>
                <button
                  type="button"
                  style={{...field, flex: '0 0 26px'}}
                  title={t('pg.modeling.previewStep')}
                  aria-label={t('pg.modeling.previewStep') + ' ' + label}
                  disabled={readOnly}
                  onClick={() => inspect(m.id, false)}
                >
                  ◉
                </button>
                {'anchors' in m &&
                  !(m.kind === 'meshEdit' && m.op === 'knife') && (
                    <button
                      type="button"
                      style={{...field, flex: '0 0 26px'}}
                      title={t('pg.modeling.reselect')}
                      aria-label={t('pg.modeling.reselect') + ' ' + label}
                      disabled={readOnly}
                      onClick={() => inspect(m.id, true)}
                    >
                      ◎
                    </button>
                  )}
                {(patternKinds.some((k) => k === m.kind) ||
                  (m.kind === 'operation' && operationGroup(m.op))) && (
                  <button
                    type="button"
                    style={{...field, flex: '0 0 26px'}}
                    aria-label={t('pg.modeling.dragModifier') + ' ' + label}
                    title={t('pg.modeling.dragModifier')}
                    disabled={readOnly || !m.enabled || !!editor}
                    onClick={() => drag(m.id)}
                  >
                    ✥
                  </button>
                )}
                {(quickKinds.includes(m.kind) ||
                  m.kind === 'constraint' ||
                  m.kind === 'facePaint' ||
                  (m.kind === 'meshEdit' && m.amount !== undefined) ||
                  m.kind === 'recipe' ||
                  m.kind === 'operation') && (
                  <button
                    type="button"
                    style={{...field, flex: '0 0 26px'}}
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
                    ✎
                  </button>
                )}
                {m.kind === 'boolean' && m.source && (
                  <button
                    type="button"
                    style={{...field, flex: '0 0 auto', width: 'auto'}}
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
                    ↗
                  </button>
                )}
                {([-1, 1] as const).map((d) => (
                  <button
                    type="button"
                    style={{...field, flex: '0 0 26px'}}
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
                    title={conflict(d) ? t('pg.modeling.firstOnly') : undefined}
                    onClick={() => action(d)}
                  >
                    {d < 0 ? '↑' : '↓'}
                  </button>
                ))}
                <button
                  style={{...field, flex: '0 0 26px'}}
                  type="button"
                  aria-label={t('pg.modeling.remove') + ' ' + label}
                  disabled={readOnly}
                  onClick={() => action('delete')}
                >
                  ×
                </button>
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
  modal,
}: Omit<Props, 'apply'> & {
  controller: SolidController
  initialOp?: BooleanOp
  modal?: boolean
  run: (shape?: Shape) => void
}) {
  const t = useT()
  const [booleanPreview, setBooleanPreview] =
    useState<ReturnType<Viewport['operands']>[number]>()
  const [linked, setLinked] = useState(false)
  const [operation, setOperation] = useState<BooleanOp>(
    initialOp ?? 'difference',
  )
  const [source, setSource] = useState('')
  const [tools, setTools] = useState(viewport.operands)
  const refresh = () => setTools(viewport.operands())
  const start = () => {
    const tool = viewport.operands().find((b) => b.key === source)
    const triangles = tool && snapshot(viewport.mesh, tool.mesh)
    void run(
      triangles
        ? appendEffect(shape, {
            kind: 'boolean',
            operation,
            triangles,
            ...(linked ? {source: tool?.id} : {}),
          })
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
      <details
        data-boolean-tools
        open={modal || undefined}
        onToggle={refresh}
        style={{padding: '6px 0'}}
      >
        <summary
          style={{
            cursor: 'pointer',
            display: 'list-item',
            listStylePosition: 'inside',
            padding: '6px 8px',
            background: 'var(--theatre-ui-hover,#343637)',
          }}
        >
          {t('pg.modeling.boolean')}
        </summary>
        <div style={row}>
          <select
            style={field}
            disabled={readOnly}
            aria-label={t('pg.modeling.operand')}
            value={source}
            onFocus={refresh}
            onChange={(e) => setSource(e.target.value)}
          >
            <option value="">{t('pg.modeling.operand')}</option>
            {tools.map((b) => (
              <option key={b.key} value={b.key}>
                {b.key}
              </option>
            ))}
          </select>
        </div>
        {!modal && (
          <BooleanPick
            viewport={viewport}
            disabled={readOnly}
            onPick={(item) => {
              refresh()
              setSource(item.key)
              setBooleanPreview(item)
            }}
          />
        )}
        <div style={row}>
          <select
            disabled={readOnly}
            style={field}
            aria-label={t('pg.modeling.boolean')}
            value={operation}
            onChange={(e) => setOperation(e.target.value as BooleanOp)}
          >
            {booleanOps.map((op) => (
              <option key={op} value={op}>
                {t('pg.modeling.' + op)}
              </option>
            ))}
          </select>
          <Button
            type="button"
            disabled={
              readOnly || !source || (shape.effects?.length ?? 0) >= maxEffects
            }
            onClick={() =>
              setBooleanPreview(
                viewport.operands().find((item) => item.key === source),
              )
            }
          >
            {t('pg.modeling.previewStep')}
          </Button>
          <Button
            type="button"
            disabled={
              readOnly || !source || (shape.effects?.length ?? 0) >= maxEffects
            }
            onClick={start}
          >
            {t('pg.modeling.apply')}
          </Button>
        </div>
        <label style={row}>
          <input
            type="checkbox"
            checked={linked}
            disabled={readOnly}
            onChange={(e) => setLinked(e.target.checked)}
          />
          {t('pg.modeling.live')}
        </label>
        <div style={{...row, opacity: 0.75, lineHeight: 1.4}}>
          {t(linked ? 'pg.modeling.liveHint' : 'pg.modeling.snapshot')}
        </div>
      </details>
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
