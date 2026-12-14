import {Button, Input, Checkbox} from '../ui/controls'
import {Select, SelectItem} from '../ui/select'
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
        <Select
          name="patternParameter"
          className="cs-ui-input"
          style={{maxWidth: 148}}
          aria-label={label('parameters')}
          disabled={busy}
          value={parameter}
          onValueChange={(nextValue) => {
            const next = nextValue as Parameter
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
            <SelectItem key={p} value={p}>
              {title(p)}
            </SelectItem>
          ))}
        </Select>
      )}
      {'axis' in step && (
        <label>
          {label('axis')}{' '}
          <Select
            className="cs-ui-input"
            aria-label={label('axis')}
            disabled={busy}
            value={step.axis}
            onValueChange={(nextValue) =>
              commit({...step, axis: nextValue as Axis})
            }
          >
            {axes.map((a) => (
              <SelectItem key={a} value={a}>
                {a}
              </SelectItem>
            ))}
          </Select>
        </label>
      )}
      {step.kind === 'mirror' && (
        <label>
          <Checkbox
            disabled={busy}
            checked={step.keep}
            onCheckedChange={(isChecked) => commit({...step, keep: isChecked})}
          />
          {label('keep')}
        </label>
      )}
      {parameter === 'custom' && step.kind === 'loft' && (
        <Select
          className="cs-ui-input"
          aria-label={label('section')}
          value={section}
          disabled={busy}
          onValueChange={(nextValue) =>
            select({...selection, index: 0, section: Number(nextValue)})
          }
        >
          {step.levels.map((_, i) => (
            <SelectItem key={i} value={i}>
              {label('section')} #{i + 1}
            </SelectItem>
          ))}
        </Select>
      )}
      {(handles.length > 1 || sectionControl || parameter === 'pathPoints') && (
        <Select
          className="cs-ui-input"
          aria-label={label(numbered)}
          value={index}
          disabled={busy}
          onValueChange={(nextValue) =>
            select({...selection, index: Number(nextValue)})
          }
        >
          {handles.map((_, i) => (
            <SelectItem key={i} value={i}>
              #{parameter === 'weight' ? i : i + 1}
            </SelectItem>
          ))}
        </Select>
      )}
      {position &&
        axes.map(
          (a) =>
            (parameter !== 'custom' || a !== 'Y') && (
              <Button
                type="button"
                className="cs-ui-button"
                key={a}
                aria-pressed={axis === a}
                disabled={busy}
                onClick={() => select({...selection, axis: a})}
              >
                {a}
              </Button>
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
        <Input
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
        <Button
          type="submit"
          className="cs-ui-button"
          data-primary
          disabled={busy}
        >
          {label('apply')}
        </Button>
      </form>
    </>
  )
}
