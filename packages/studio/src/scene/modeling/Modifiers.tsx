import {referenceSelection} from './references'
import React, {useState} from 'react'
import {useT} from '@dreamerbird/studio/i18n'
import {DetailPanelButton as Button} from '../../runtime'
import {
  appendEffect,
  booleanOps,
  modifierStack,
  modifyStack,
  maxEffects,
  type BooleanOp,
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
  size,
  readOnly,
  shape,
  apply,
}: Omit<Props, 'viewport'> & {
  picking: ReturnType<FaceSelection['read']>
  size: Dimensions
}) {
  const t = useT()
  const [delta, setDelta] = useState(['0', '0', '0'])
  if (!picking?.pinned || !picking.anchors) return null
  const anchors = picking.anchors
  const disabled = readOnly || (shape.effects?.length ?? 0) >= maxEffects
  return (
    <>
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
          type="button"
          disabled={
            disabled ||
            !delta.every((v) => v.trim() && Number.isFinite(Number(v))) ||
            !delta.some(Number)
          }
          onClick={() =>
            void apply(
              appendEffect(shape, {
                kind: 'move',
                ...referenceSelection(shape, size, anchors),
                delta: delta.map(Number),
              }),
            )
          }
        >
          {t('pg.modeling.translate')}
        </Button>
        {picking.mode === 'edge' && (
          <Button
            type="button"
            disabled={disabled}
            onClick={() =>
              void apply(
                appendEffect(shape, {
                  kind: 'split',
                  ...referenceSelection(shape, size, anchors),
                }),
              )
            }
          >
            {t('pg.modeling.split')}
          </Button>
        )}
      </div>
    </>
  )
}

export function Modifiers({shape, viewport, readOnly, apply}: Props) {
  const t = useT()
  const [operation, setOperation] = useState<BooleanOp>('difference')
  const [source, setSource] = useState('')
  const [tools, setTools] = useState(viewport.operands)
  const [error, setError] = useState(false)
  const stack = modifierStack(shape)
  const refresh = () => setTools(viewport.operands())
  const run = async (next?: Shape) => {
    setError(false)
    if (!next) setError(true)
    else await apply(next)
  }
  const start = () => {
    const tool = viewport.operands().find((b) => b.key === source)
    const triangles = tool && snapshot(viewport.mesh, tool.mesh)
    void run(
      triangles
        ? appendEffect(shape, {kind: 'boolean', operation, triangles})
        : undefined,
    )
  }
  return (
    <>
      <details onToggle={refresh} style={{padding: '6px 0'}}>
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
            onClick={start}
          >
            {t('pg.modeling.apply')}
          </Button>
        </div>
        <div style={{...row, opacity: 0.75, lineHeight: 1.4}}>
          {t('pg.modeling.snapshot')}
        </div>
      </details>
      {stack.length > 0 && (
        <div style={{paddingBlock: 4}}>
          <strong style={row}>
            {t('pg.modeling.stack')} · {stack.length}
          </strong>
          {stack.map((m, i) => {
            const label =
              t(
                'pg.modeling.' +
                  (m.kind === 'rectOpening'
                    ? 'opening'
                    : m.kind === 'chamfer'
                      ? 'bevel'
                      : m.kind === 'boolean'
                        ? m.operation
                        : m.kind === 'move'
                          ? 'translate'
                          : 'split'),
              ) + (m.kind === 'chamfer' ? '' : ' #' + m.id.replace(/^\D+/, ''))
            const group = (v: typeof m) =>
              v.kind === 'rectOpening' || v.kind === 'chamfer'
                ? v.kind
                : 'effect'
            const action = (kind: Parameters<typeof modifyStack>[2]) =>
              void run(modifyStack(shape, m.id, kind))
            return (
              <div key={m.id} style={row} data-modifier={m.id}>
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
                    disabled={readOnly}
                    onChange={() => action('toggle')}
                  />
                  {label}
                </label>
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
                      group(stack[i + d]) !== group(m)
                    }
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
