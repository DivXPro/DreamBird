import {Eye, Plus} from '@phosphor-icons/react'
import {ToolApply, ToolCancel, ToolButton} from './ModelToolbar'
import {ModelPanel} from './ModelPanel'
import {Input, Slider, Disclosure} from '../ui/controls'
import {Select, SelectItem} from '../ui/select'
import {PropertyPanelSection} from '../../uiComponents/propertyPanel'
import {confirmOnEnter} from './modalInput'
import React, {useEffect, useState} from 'react'
import type {SolidController} from './commands'
import {useToolPreview} from './useToolPreview'
import {useT} from '@dreamerbird/workbench/i18n'
import type {Viewport} from './DirectEdit'
import {BooleanPick} from './BooleanPick'
import {appendEffect, validEffect, type Shape, type Axis} from './document'
import {constraintModes, hasRoom} from './operators'
import {relativeBounds, type Constraint} from './topology'

export function ConstraintTools({
  controller,
  viewport,
  shape,
  readOnly,
  apply,
  initialOp,
  edit: initial,
  standalone,
}: {
  controller: SolidController
  viewport: Viewport
  shape: Shape
  readOnly: boolean
  initialOp?: Constraint['mode']
  edit?: Constraint
  standalone?: boolean
  apply: (shape: Shape) => Promise<boolean>
}) {
  const t = useT()
  const [tools, setTools] = useState(viewport.operands)
  const [id, setId] = useState(initial?.id ?? '')
  const [source, setSource] = useState(initial?.source ?? '')
  const [mode, setMode] = useState<Constraint['mode']>(
    initial?.mode ?? initialOp ?? 'above',
  )
  const [axis, setAxis] = useState<Axis>(initial?.axis ?? 'Y')
  const [gap, setGap] = useState(String(initial?.gap ?? 0))
  const [adding, setAdding] = useState(false)
  const [failed, setFailed] = useState(false)
  const [draft, setDraft] = useState<{shape: Shape; id: string; gap: number}>()
  const constraints =
    shape.effects?.filter((e): e is Constraint => e.kind === 'constraint') ?? []
  const selected = constraints.find((e) => e.id === id)
  function edit(key: string) {
    const e = constraints.find((item) => item.id === key)
    setId(key)
    setSource(e?.source ?? '')
    setAxis(e?.axis ?? 'Y')
    setMode(e?.mode ?? 'above')
    setGap(String(e?.gap ?? 0))
    setFailed(false)
  }
  async function submit(preview = false) {
    setFailed(false)
    const tool = viewport.operands().find((b) => b.id === source)
    if (!tool || (id && !selected)) {
      setFailed(true)
      return
    }
    const values = {
      kind: 'constraint' as const,
      source,
      axis,
      mode,
      gap: Number(gap),
      bounds: relativeBounds(viewport.mesh, tool.mesh),
    }
    if (!validEffect({...values, id: id || 'op1', enabled: true})) {
      setFailed(true)
      return
    }
    const next = selected
      ? {
          ...shape,
          effects: shape.effects?.map((e) =>
            e.id === id ? {...selected, ...values} : e,
          ),
        }
      : appendEffect(shape, values)
    const effect = id || next.effects![next.effects!.length - 1].id
    if (preview) setDraft({shape: next, id: effect, gap: values.gap})
    else if (await apply(next)) edit('')
    else setFailed(true)
  }
  const content = (
    <>
      {draft && (
        <ConstraintPreview
          controller={controller}
          draft={draft}
          close={() => {
            setDraft(undefined)
            if (!standalone) edit('')
          }}
        />
      )}
      {!standalone && !adding && !constraints.length ? (
        <ToolButton
          icon={Plus}
          label={t('pg.modeling.constraintNew')}
          disabled={readOnly || !hasRoom(shape)}
          onClick={() => setAdding(true)}
        />
      ) : (
        <fieldset
          disabled={readOnly}
          style={{
            display: 'grid',
            gridTemplateColumns: 'minmax(0,1fr)',
            gap: 6,
            border: 0,
            padding: '6px 0',
            margin: 0,
            minWidth: 0,
          }}
        >
          {!standalone && !!constraints.length && (
            <Select
              aria-label={t('pg.modeling.constraint')}
              className="cs-ui-input cs-model-field"
              value={id}
              onValueChange={(nextValue) => edit(nextValue)}
            >
              <SelectItem value="">{t('pg.modeling.constraintNew')}</SelectItem>
              {constraints.map((c) => (
                <SelectItem key={c.id} value={c.id}>
                  {'#' +
                    c.id.slice(2) +
                    ' · ' +
                    c.axis +
                    ' · ' +
                    t('pg.modeling.constraint.' + c.mode)}
                </SelectItem>
              ))}
            </Select>
          )}
          <Select
            className="cs-ui-input cs-model-field"
            value={source}
            onFocus={() => setTools(viewport.operands())}
            onValueChange={(nextValue) => setSource(nextValue)}
            aria-label={t('pg.modeling.constraintSource')}
          >
            <SelectItem value="">
              {t('pg.modeling.constraintSource')}
            </SelectItem>
            {tools.map((b) => (
              <SelectItem key={b.id} value={b.id}>
                {b.key}
              </SelectItem>
            ))}
          </Select>
          {!standalone && (
            <BooleanPick
              viewport={viewport}
              disabled={readOnly}
              onPick={(item) => {
                setTools(viewport.operands())
                setSource(item.id)
              }}
            />
          )}
          <div
            style={{display: 'grid', gridTemplateColumns: '54px 1fr', gap: 6}}
          >
            <Select
              className="cs-ui-input cs-model-field"
              aria-label={t('pg.modeling.axis')}
              value={axis}
              onValueChange={(nextValue) => setAxis(nextValue as Axis)}
            >
              {['X', 'Y', 'Z'].map((v) => (
                <SelectItem key={v} value={v}>
                  {v}
                </SelectItem>
              ))}
            </Select>
            <Select
              className="cs-ui-input cs-model-field"
              aria-label={t('pg.modeling.constraintMode')}
              value={mode}
              onValueChange={(nextValue) =>
                setMode(nextValue as Constraint['mode'])
              }
            >
              {constraintModes.map((v) => (
                <SelectItem key={v} value={v}>
                  {t('pg.modeling.constraint.' + v)}
                </SelectItem>
              ))}
            </Select>
          </div>
          <label>
            {t('pg.modeling.constraintGap')} (m)
            <Input
              className="cs-ui-input cs-model-field"
              type="number"
              step="any"
              value={gap}
              onChange={(e) => setGap(e.target.value)}
            />
          </label>
          <ToolButton
            icon={Eye}
            label={t('pg.modeling.previewStep')}
            disabled={!source || readOnly || (!id && !hasRoom(shape))}
            onClick={() => void submit(true)}
          />
          <ToolApply
            onClick={() => void submit(false)}
            disabled={
              !source ||
              !gap.trim() ||
              !Number.isFinite(+gap) ||
              Math.abs(+gap) > 10000 ||
              (!id && !hasRoom(shape))
            }
          />
          {failed && <div role="alert">{t('pg.modeling.linkError')}</div>}
        </fieldset>
      )}
    </>
  )
  if (standalone)
    return (
      <Disclosure
        data-constraint-tools
        defaultOpen
        onOpenChange={() => setTools(viewport.operands())}
        className="cs-model-section"
        label={t('pg.modeling.constraint')}
      >
        {content}
      </Disclosure>
    )
  return (
    <PropertyPanelSection
      data-constraint-tools
      data-property-section="constraints"
      title={t('pg.modeling.constraints')}
      defaultOpen={false}
      onToggle={() => setTools(viewport.operands())}
    >
      {content}
    </PropertyPanelSection>
  )
}

function ConstraintPreview({
  controller,
  draft,
  close,
}: {
  controller: SolidController
  draft: {shape: Shape; id: string; gap: number}
  close: () => void
}) {
  const t = useT()
  const [gap, setGap] = useState(String(draft.gap))
  const {initial, preview, commit, cancel, status} = useToolPreview(
    controller,
    close,
  )
  useEffect(() => {
    const value = Number(gap)
    const shape = {
      ...draft.shape,
      effects: draft.shape.effects?.map((effect) =>
        effect.id === draft.id && effect.kind === 'constraint'
          ? {...effect, gap: value}
          : effect,
      ),
    }
    preview(
      gap.trim() && Number.isFinite(value) && Math.abs(value) <= 10000
        ? {...initial, shape}
        : undefined,
    )
  }, [gap])
  return (
    <ModelPanel
      tool="constraint"
      onConfirm={commit}
      dock="toolbar"
      aria-label={t('pg.modeling.constraint')}
      className="cs-model-preview"
      onKeyDown={confirmOnEnter(commit)}
      onDismiss={() => {
        cancel()
      }}
    >
      <label>
        {t('pg.modeling.constraintGap')} (m)
        <Input
          className="cs-ui-input"
          type="number"
          step="any"
          value={gap}
          onChange={(event) => setGap(event.target.value)}
        />
      </label>
      <Slider
        aria-label={t('pg.modeling.constraintGap')}
        min={Math.max(-10000, draft.gap - 10)}
        max={Math.min(10000, draft.gap + 10)}
        step={0.01}
        value={Number(gap) || 0}
        onValueChange={(nextValue) => setGap(String(nextValue))}
      />
      {status === 'invalid' && (
        <div role="alert">{t('pg.modeling.failed')}</div>
      )}
      <ToolApply
        disabled={
          status === 'idle' || status === 'invalid' || status === 'saving'
        }
        onClick={commit}
      />
      <ToolCancel onClick={cancel} />
    </ModelPanel>
  )
}
