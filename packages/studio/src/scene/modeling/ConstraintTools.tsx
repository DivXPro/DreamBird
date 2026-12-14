import React, {useState} from 'react'
import {useT} from '@dreamerbird/studio/i18n'
import {DetailPanelButton as Button} from '../../runtime'
import type {Viewport} from './DirectEdit'
import {
  appendEffect,
  maxEffects,
  validEffect,
  type Shape,
  type Axis,
} from './document'
import {relativeBounds, type Constraint} from './topology'

const field: React.CSSProperties = {
  width: '100%',
  minWidth: 0,
  boxSizing: 'border-box',
  color: 'inherit',
  background: 'var(--theatre-ui-hover,#343637)',
  padding: 4,
  border: '1px solid #8884',
  borderRadius: 4,
}

export function ConstraintTools({
  viewport,
  shape,
  readOnly,
  apply,
}: {
  viewport: Viewport
  shape: Shape
  readOnly: boolean
  apply: (shape: Shape) => Promise<boolean>
}) {
  const t = useT()
  const [tools, setTools] = useState(viewport.operands)
  const [id, setId] = useState('')
  const [source, setSource] = useState('')
  const [mode, setMode] = useState<Constraint['mode']>('above')
  const [axis, setAxis] = useState<Axis>('Y')
  const [gap, setGap] = useState('0')
  const [failed, setFailed] = useState(false)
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
  async function submit() {
    setFailed(false)
    try {
      const tool = viewport.operands().find((b) => b.id === source)
      if (!tool || (id && !selected)) throw new Error()
      const values = {
        kind: 'constraint' as const,
        source,
        axis,
        mode,
        gap: Number(gap),
        bounds: relativeBounds(viewport.mesh, tool.mesh),
      }
      const shapeNext = selected
        ? {
            ...shape,
            effects: shape.effects?.map((e) =>
              e.id === id ? {...selected, ...values} : e,
            ),
          }
        : appendEffect(shape, values)
      if (
        !validEffect({...values, id: id || 'op1', enabled: true}) ||
        !(await apply(shapeNext))
      )
        throw new Error()
      edit('')
    } catch {
      setFailed(true)
    }
  }
  return (
    <details
      data-constraint-tools
      onToggle={() => setTools(viewport.operands())}
      style={{padding: '6px 8px'}}
    >
      <summary style={{cursor: 'pointer'}}>
        {t('pg.modeling.constraint')}
      </summary>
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
        {!!constraints.length && (
          <select
            aria-label={t('pg.modeling.constraint')}
            style={field}
            value={id}
            onChange={(e) => edit(e.target.value)}
          >
            <option value="">{t('pg.modeling.constraintNew')}</option>
            {constraints.map((c) => (
              <option key={c.id} value={c.id}>
                {'#' +
                  c.id.slice(2) +
                  ' · ' +
                  c.axis +
                  ' · ' +
                  t('pg.modeling.constraint.' + c.mode)}
              </option>
            ))}
          </select>
        )}
        <select
          style={field}
          value={source}
          onFocus={() => setTools(viewport.operands())}
          onChange={(e) => setSource(e.target.value)}
          aria-label={t('pg.modeling.constraintSource')}
        >
          <option value="">{t('pg.modeling.constraintSource')}</option>
          {tools.map((b) => (
            <option key={b.id} value={b.id}>
              {b.key}
            </option>
          ))}
        </select>
        <div style={{display: 'grid', gridTemplateColumns: '54px 1fr', gap: 6}}>
          <select
            style={field}
            aria-label={t('pg.modeling.axis')}
            value={axis}
            onChange={(e) => setAxis(e.target.value as Axis)}
          >
            {['X', 'Y', 'Z'].map((v) => (
              <option key={v}>{v}</option>
            ))}
          </select>
          <select
            style={field}
            aria-label={t('pg.modeling.constraintMode')}
            value={mode}
            onChange={(e) => setMode(e.target.value as Constraint['mode'])}
          >
            {['above', 'below', 'center', 'min', 'max'].map((v) => (
              <option key={v} value={v}>
                {t('pg.modeling.constraint.' + v)}
              </option>
            ))}
          </select>
        </div>
        <label>
          {t('pg.modeling.constraintGap')} (m)
          <input
            style={field}
            type="number"
            step="any"
            value={gap}
            onChange={(e) => setGap(e.target.value)}
          />
        </label>
        <Button
          type="button"
          onClick={() => void submit()}
          disabled={
            !source ||
            !gap.trim() ||
            !Number.isFinite(+gap) ||
            Math.abs(+gap) > 10000 ||
            (!id && (shape.effects?.length ?? 0) >= maxEffects)
          }
        >
          {t('pg.modeling.apply')}
        </Button>
        {failed && <div role="alert">{t('pg.modeling.linkError')}</div>}
      </fieldset>
    </details>
  )
}
