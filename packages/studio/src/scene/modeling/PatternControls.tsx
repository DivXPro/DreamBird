import React from 'react'
import {useT} from '@dreamerbird/studio/i18n'
import {tiltAxes, type Axis} from './document'
import {
  parameters,
  type Parameter,
  type PatternHandle,
  type PatternStep,
} from './patternHandles'

export type PatternSelection = {
  parameter: Parameter
  axis: Axis
  index: number
  section: number
}

export function PatternControls({
  step,
  handles,
  selection,
  select,
  busy,
  commit,
}: {
  step: PatternStep
  handles: PatternHandle[]
  selection: PatternSelection
  select: (next: PatternSelection) => void
  busy: boolean
  commit: (next: PatternStep) => void
}) {
  const t = useT()
  const {parameter, axis, index, section} = selection
  const active = handles[index]
  const label = (key: string) => t('pg.modeling.' + key)
  const title = (p: Parameter) => {
    if (p === 'sx' || p === 'sz')
      return t('pg.gizmo.scale') + (p === 'sx' ? ' X' : ' Z')
    if ((p === 'tilt0' || p === 'tilt1') && 'axis' in step)
      return label('angle') + ' ' + tiltAxes(step.axis)[p === 'tilt0' ? 0 : 1]
    return label(p)
  }
  const position =
    parameter === 'pathPoints' ||
    parameter === 'section' ||
    parameter === 'custom'
  const unit =
    position || ['interval', 'radius', 'offset'].includes(parameter)
      ? ' m'
      : ['angle', 'angleStep', 'tilt0', 'tilt1'].includes(parameter)
        ? '°'
        : parameter === 'sx' || parameter === 'sz'
          ? '×'
          : ''
  const choices = parameters(step)
  const axes = ['X', 'Y', 'Z'] as const
  const sectionControl = step.kind === 'loft' && parameter !== 'custom'
  const numbered =
    parameter === 'custom' ? 'vertex' : sectionControl ? 'section' : parameter
  return (
    <>
      {choices.length > 1 && (
        <select
          name="patternParameter"
          className="cs-ui-input"
          style={{maxWidth: 148}}
          aria-label={label('parameters')}
          disabled={busy}
          value={parameter}
          onChange={(e) => {
            const next = e.target.value as Parameter
            const level = parameter === 'custom' ? section : index
            select({
              parameter: next,
              index: step.kind === 'loft' && next !== 'custom' ? level : 0,
              section: step.kind === 'loft' ? level : 0,
              axis: next === 'custom' && axis === 'Y' ? 'X' : axis,
            })
          }}
        >
          {choices.map((p) => (
            <option key={p} value={p}>
              {title(p)}
            </option>
          ))}
        </select>
      )}
      {'axis' in step && (
        <label>
          {label('axis')}{' '}
          <select
            className="cs-ui-input"
            aria-label={label('axis')}
            disabled={busy}
            value={step.axis}
            onChange={(e) => commit({...step, axis: e.target.value as Axis})}
          >
            {axes.map((a) => (
              <option key={a}>{a}</option>
            ))}
          </select>
        </label>
      )}
      {step.kind === 'mirror' && (
        <label>
          <input
            type="checkbox"
            disabled={busy}
            checked={step.keep}
            onChange={(e) => commit({...step, keep: e.target.checked})}
          />
          {label('keep')}
        </label>
      )}
      {parameter === 'custom' && step.kind === 'loft' && (
        <select
          className="cs-ui-input"
          aria-label={label('section')}
          value={section}
          disabled={busy}
          onChange={(e) =>
            select({...selection, index: 0, section: Number(e.target.value)})
          }
        >
          {step.levels.map((_, i) => (
            <option key={i} value={i}>
              {label('section')} #{i + 1}
            </option>
          ))}
        </select>
      )}
      {(handles.length > 1 || sectionControl || parameter === 'pathPoints') && (
        <select
          className="cs-ui-input"
          aria-label={label(numbered)}
          value={index}
          disabled={busy}
          onChange={(e) =>
            select({...selection, index: Number(e.target.value)})
          }
        >
          {handles.map((_, i) => (
            <option key={i} value={i}>
              #{parameter === 'weight' ? i : i + 1}
            </option>
          ))}
        </select>
      )}
      {position &&
        axes.map(
          (a) =>
            (parameter !== 'custom' || a !== 'Y') && (
              <button
                type="button"
                className="cs-ui-button"
                key={a}
                aria-pressed={axis === a}
                disabled={busy}
                onClick={() => select({...selection, axis: a})}
              >
                {a}
              </button>
            ),
        )}
      <span data-control-value style={{minWidth: 'max-content'}}>
        {position ? axis : title(parameter)} {Number(active.value.toFixed(6))}
        {unit}
      </span>
      <form
        style={{display: 'flex', gap: 6}}
        onSubmit={(e) => {
          e.preventDefault()
          const field = e.currentTarget.elements.namedItem(
            'patternValue',
          ) as HTMLInputElement
          if (!busy && field.valueAsNumber !== active.value)
            commit(active.change(field.valueAsNumber))
        }}
      >
        <input
          key={[parameter, section, index, axis, active.value].join('/')}
          name="patternValue"
          type="number"
          required
          step="any"
          className="cs-ui-input"
          aria-label={title(parameter) + (position ? ' ' + axis : '')}
          style={{width: 84}}
          disabled={busy}
          defaultValue={active.value}
        />
        <button
          type="submit"
          className="cs-ui-button"
          data-primary
          disabled={busy}
        >
          {label('apply')}
        </button>
      </form>
    </>
  )
}
