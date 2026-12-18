import {ToolOptions, ToolHint} from './ModelToolbar'
import {ModelCount} from './ModelCount'
import {Radio} from '@base-ui/react/radio'
import {RadioGroup} from '@base-ui/react/radio-group'
import {BasicNumberInput} from '../../runtime'
import type {SolidController} from './commands'
import {sharedUiEditing} from '../collaboration/sharedUiEditing'
import {Button, Checkbox} from '../ui/controls'
import {Select, SelectItem} from '../ui/select'
import React, {useEffect, useLayoutEffect, useRef, useState} from 'react'
import {useT} from '@dreamerbird/workbench/i18n'
import {
  appendEffect,
  booleanOps,
  patternKinds,
  profileXZ,
  stackConflict,
  validEffect,
  uniformKnots,
  tiltAxes,
  withTilt,
  withCount,
  type Axis,
  type Dimensions,
  type Effect,
  type Pattern,
  type Shape,
  type Solid,
} from './document'

const line: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 5,
  paddingBlock: 3,
  flexWrap: 'wrap',
}

function defaults(kind: Pattern['kind'], size: Dimensions): Pattern {
  const {width: w, depth: d, height: h} = size
  const radius = Math.max(w, d)
  switch (kind) {
    case 'mirror':
      return {kind, axis: 'X', offset: w, keep: true}
    case 'linearArray':
      return {kind, axis: 'X', count: 3, spacing: 1.5 * w}
    case 'radialArray':
      return {kind, axis: 'Y', count: 6, step: 60, radius: 2 * radius}
    case 'sweep':
      return {
        kind,
        path: [0, Math.max(h, radius), 0, 2 * radius, Math.max(h, radius), 0],
      }
    case 'bezierSweep':
      return {
        kind,
        path: [0, 2, 0, 2, 2, 0, 2, 4, 0].map((v) => v * radius),
        segments: 16,
      }
    case 'arcSweep':
      return {
        kind,
        path: [2 - Math.SQRT2, Math.SQRT2, 0, 2, 2, 0].map((v) => v * radius),
        segments: 16,
      }
    case 'nurbsSweep':
      return {
        kind,
        path: [0, 2, 0, 2, 2, 0, 2, 4, 0].map((v) => v * radius),
        degree: 3,
        weights: [1, 1, 1, 1],
        knots: uniformKnots(4, 3),
        segments: 24,
      }
    case 'compositeSweep':
      return {
        kind,
        path: [0, 2, 0, 2, 2, 0, 2, 4, 0, 2, 6, 0, 0, 6, 0, 0, 8, 0].map(
          (v) => v * radius,
        ),
        segments: 32,
      }
    case 'revolve':
      return {kind, radius: w, angle: 360, segments: 32}
    case 'loft':
      return {kind, levels: [{x: 0, y: h, z: 0, sx: 0.6, sz: 0.6}]}
  }
}

// A field owns only its transient geometry. Blur/Enter and drag end use the
// same exact write, and a late blur after dismissal cannot replay a preview.
export function useLiveSolidEdit(
  controller: SolidController,
  revision: string,
  save: (solid: Solid) => Promise<boolean>,
) {
  const [sample, setSample] = useState<Solid>()
  const previewing = useRef(false)
  const active = useRef(false)
  const saving = useRef(false)
  const discard = () => {
    if (!previewing.current) return
    previewing.current = false
    setSample(undefined)
    if (controller.revision() === revision) controller.cancel()
  }
  useLayoutEffect(() => {
    active.current = true
    return () => {
      active.current = false
      discard()
    }
  }, [controller, revision])
  const edit = (solid: Solid, exact: boolean) => {
    if (!active.current || saving.current || controller.revision() !== revision)
      return
    if (!previewing.current && !controller.isExact()) return
    if (exact) {
      saving.current = true
      const hadPreview = previewing.current
      previewing.current = false
      setSample(undefined)
      const finish = (ok: boolean) => {
        saving.current = false
        if (!ok && hadPreview && controller.revision() === revision)
          controller.cancel()
      }
      void save(solid).then(finish, () => finish(false))
    } else {
      setSample(solid)
      previewing.current = true
      void controller.previewEdit(
        solid,
        revision,
        !!sharedUiEditing(controller.object),
      )
    }
  }
  return {edit, discard, sample}
}

export function ModifierEditor({
  controller,
  revision,
  shape,
  size,
  initial,
  initialPattern,
  disabled,
  toolbar,
  save,
}: {
  controller: SolidController
  revision: string
  shape: Shape
  size: Dimensions
  initial?: Effect
  initialPattern?: Pattern['kind']
  disabled: boolean
  toolbar?: boolean
  save: (s: Shape) => Promise<boolean>
}) {
  const t = useT()
  const label = (key: string) => t('pg.modeling.' + key)
  const {edit, discard, sample} = useLiveSolidEdit(
    controller,
    revision,
    (solid) => save(solid.shape),
  )
  const [candidate, setCandidate] = useState<Effect>()
  const effects = sample?.shape.effects
  const draft = initial
    ? effects?.find((effect) => effect.id === initial.id) ?? initial
    : effects?.[effects.length - 1] ?? candidate
  const next = (effect: Effect) =>
    initial
      ? {
          ...shape,
          effects: shape.effects?.map((e) =>
            e.id === initial.id ? effect : e,
          ),
        }
      : appendEffect(shape, effect)
  const section = profileXZ(shape, size)
  const minimumRadius = section.reduce(
    (min, v, i) => (i % 2 === 0 ? Math.max(min, -v) : min),
    0,
  )
  const set = (effect: Effect, exact = true) => {
    if (disabled) return
    const updated = next(effect)
    if (!initial && exact) setCandidate(effect)
    if (
      stackConflict(updated) ||
      !validEffect(effect) ||
      (effect.kind === 'revolve' && effect.radius < minimumRadius)
    ) {
      discard()
      return
    }
    edit({shape: updated, size}, exact)
  }
  const choose = (kind: Pattern['kind']) =>
    set({id: 'op1', enabled: true, ...defaults(kind, size)})
  // A specific shortcut already chose a generator. Keep its fields available
  // when the default geometry fails, without adding twice under StrictMode.
  const started = useRef(false)
  useEffect(() => {
    if (!initial && initialPattern && !started.current) {
      started.current = true
      choose(initialPattern)
    }
  }, [initialPattern])
  const picker = !initial && (
    <Select
      aria-label={label('generator')}
      className="cs-ui-input cs-model-field"
      disabled={disabled}
      value={draft?.kind ?? ''}
      onValueChange={(value) => choose(value as Pattern['kind'])}
    >
      <SelectItem value="" disabled>
        {label('generator')}
      </SelectItem>
      {patternKinds.map((k) => (
        <SelectItem key={k} value={k}>
          {label(k)}
        </SelectItem>
      ))}
    </Select>
  )
  if (!draft) return picker
  const conflict = stackConflict(next(draft))
  const field = (
    key: string,
    text: string,
    value: number,
    change: (n: number) => Effect,
    step: number,
    min = -100000,
    max = 100000,
  ) => {
    const integer = ['segments', 'degree', 'copies'].includes(key)
    const adjust = (n: number) => change(integer ? Math.round(n) : n)
    return (
      <BasicNumberInput
        cancelOnEscape
        projectId={
          sharedUiEditing(controller.object) ? undefined : controller.projectId
        }
        name={key}
        aria-label={text}
        className="cs-modifier-scrub"
        readOnly={disabled}
        value={value}
        inputMode={integer ? 'numeric' : 'decimal'}
        range={[min, max]}
        nudge={({deltaX}) => deltaX * (integer ? 0.1 : step)}
        dragSnapSteps={[step * 10, step]}
        isValid={(n) =>
          n >= min && n <= max && (!integer || Number.isInteger(n))
        }
        temporarilySetValue={(n) => set(adjust(n), false)}
        permanentlySetValue={(n) => set(adjust(n))}
        discardTemporaryValue={discard}
      />
    )
  }
  const num = (
    key: string,
    text: string,
    v: number,
    change: (n: number) => Effect,
    unit = 'm',
    step = 0.01,
    min?: number,
    max?: number,
    prefix?: Axis,
  ) => (
    <label key={key} className="cs-modifier-number">
      {!prefix && <span>{toolbar && key === 'spacing' ? '↔' : text}</span>}
      <span className="cs-modifier-value">
        {prefix && <span data-axis={prefix}>{prefix}</span>}
        {field(key, text, v, change, step, min, max)}
        {unit && <span aria-hidden>{unit}</span>}
      </span>
    </label>
  )
  const remove = (fn: () => void) => (
    <Button
      type="button"
      className="cs-modifier-action"
      onClick={fn}
      aria-label={label('remove')}
    >
      ×
    </Button>
  )
  const axisFields = ['X', 'Y', 'Z'] as const
  const triple = (
    values: number[],
    start: number,
    update: (v: number[]) => Effect,
  ) =>
    axisFields.map((k, j) =>
      num(
        k + start / 3,
        k + (start / 3 + ('path' in draft ? 1 : 0)),
        values[start + j],
        (n) => update(values.map((v, i) => (i === start + j ? n : v))),
        '',
      ),
    )
  const pathHeader = (weighted = false) => (
    <div className="cs-modifier-point" aria-hidden>
      <span>#</span>
      {axisFields.map((a) => (
        <span key={a} data-axis={a}>
          {a}
        </span>
      ))}
      {weighted && <span>{label('weight')}</span>}
    </div>
  )
  const oriented =
    draft.kind === 'mirror' ||
    draft.kind === 'linearArray' ||
    draft.kind === 'radialArray'
      ? draft
      : undefined
  return (
    <fieldset disabled={disabled} className="cs-modifier-fields">
      {initial ? (
        <legend>
          {label('parameters')} #{initial.id.slice(2)}
        </legend>
      ) : (
        picker
      )}
      {oriented ? (
        <>
          <div className="cs-modifier-row">
            <span>{label('axis')}</span>
            <RadioGroup<Axis>
              className="cs-modifier-axes"
              aria-label={label('axis')}
              disabled={disabled}
              value={oriented.axis}
              onValueChange={(axis) => set({...oriented, axis})}
            >
              {axisFields.map((a) => (
                <Radio.Root key={a} value={a} className="cs-modifier-axis">
                  {a}
                </Radio.Root>
              ))}
            </RadioGroup>
          </div>
        </>
      ) : (
        'axis' in draft && (
          <label className="cs-modifier-row">
            {label('axis')}
            <Select
              className="cs-ui-input cs-model-field"
              aria-label={label('axis')}
              value={draft.axis}
              onValueChange={(nextValue) =>
                set({...draft, axis: nextValue as Axis})
              }
            >
              {draft.kind === 'scale' &&
                ['XYZ', 'XY', 'XZ', 'YZ'].map((a) => (
                  <SelectItem key={a} value={a}>
                    {a}
                  </SelectItem>
                ))}
              {axisFields.map((k) => (
                <SelectItem key={k} value={k}>
                  {k}
                </SelectItem>
              ))}
            </Select>
          </label>
        )
      )}
      {draft.kind === 'mirror' && (
        <>
          {num('mirrorOffset', label('offset'), draft.offset, (offset) => ({
            ...draft,
            offset,
          }))}
          <label style={line}>
            <Checkbox
              checked={draft.keep}
              onCheckedChange={(isChecked) => set({...draft, keep: isChecked})}
            />
            {label('keep')}
          </label>
        </>
      )}
      {'count' in draft && (
        <ModelCount
          label={label('copies')}
          name="copies"
          min={2}
          max={128}
          value={draft.count}
          disabled={disabled}
          onChange={(n) => set(withCount(draft, n))}
          input={field(
            'copies',
            label('copies'),
            draft.count,
            (n) => withCount(draft, n),
            1,
            2,
            128,
          )}
        />
      )}
      {oriented && (
        <ToolOptions
          secondary={
            <>
              {draft.kind === 'linearArray' &&
                num('spacing', label('interval'), draft.spacing, (spacing) => ({
                  ...draft,
                  spacing,
                }))}
              {draft.kind === 'radialArray' && (
                <>
                  {num('radius', label('radius'), draft.radius, (radius) => ({
                    ...draft,
                    radius,
                  }))}
                  {num(
                    'step',
                    label('angleStep'),
                    draft.step,
                    (step) => ({...draft, step}),
                    '°',
                    1,
                  )}
                </>
              )}
            </>
          }
        >
          <div className="cs-modifier-row">
            <span>{label('angle')}</span>
            <div className="cs-modifier-angles">
              {tiltAxes(oriented.axis).map((a, i) =>
                num(
                  'tilt' + a,
                  label('angle') + ' ' + a,
                  oriented.tilt?.[i] ?? 0,
                  (value) => withTilt(oriented, i, value),
                  '°',
                  1,
                  -360,
                  360,
                  a,
                ),
              )}
            </div>
          </div>
        </ToolOptions>
      )}
      {('path' in draft || draft.kind === 'loft') && (
        <ToolOptions>
          {draft.kind === 'sweep' && (
            <>
              <div>{label('pathPoints')} · (0, 0, 0)</div>
              <div className="cs-modifier-points">
                {pathHeader()}
                {Array.from({length: draft.path.length / 3}, (_, i) => (
                  <div className="cs-modifier-point" key={i}>
                    <span>{i + 1}</span>
                    {triple(draft.path, i * 3, (path) => ({...draft, path}))}
                    {draft.path.length > 3 &&
                      remove(() =>
                        set({
                          ...draft,
                          path: draft.path.filter(
                            (_, j) => Math.floor(j / 3) !== i,
                          ),
                        }),
                      )}
                  </div>
                ))}
              </div>
              {draft.path.length < 192 && (
                <Button
                  type="button"
                  onClick={() => {
                    const p = draft.path
                    const end = p
                      .slice(-3)
                      .map((v, i) => 2 * v - (p[p.length - 6 + i] ?? 0))
                    set({...draft, path: [...p, ...end]})
                  }}
                >
                  {label('addPoint')}
                </Button>
              )}
            </>
          )}
          {(draft.kind === 'bezierSweep' || draft.kind === 'arcSweep') && (
            <>
              <div style={line}>{label('pathPoints')} · (0, 0, 0)</div>
              {Array.from({length: draft.path.length / 3}, (_, i) => (
                <div key={i}>
                  <div>
                    {i === draft.path.length / 3 - 1
                      ? label('endPoint')
                      : draft.kind === 'arcSweep'
                        ? label('viaPoint')
                        : label('controlPoint') + ' ' + (i + 1)}
                  </div>
                  <div style={line}>
                    {triple(draft.path, i * 3, (path) => ({...draft, path}))}
                  </div>
                </div>
              ))}
            </>
          )}
          {draft.kind === 'nurbsSweep' && (
            <>
              {num(
                'degree',
                label('degree'),
                draft.degree,
                (degree) => ({
                  ...draft,
                  degree,
                  knots: uniformKnots(draft.weights.length, degree),
                }),
                '',
                1,
                2,
                Math.min(5, draft.weights.length - 1),
              )}
              <div>{label('pathPoints')}</div>
              <div className="cs-modifier-points" data-weighted>
                {pathHeader(true)}
                {draft.weights.map((weight, i) => (
                  <div className="cs-modifier-point" key={i}>
                    <span>{i}</span>
                    {i === 0
                      ? axisFields.map((a) => <span key={a}>0</span>)
                      : triple(draft.path, (i - 1) * 3, (path) => ({
                          ...draft,
                          path,
                        }))}
                    {num(
                      'weight' + i,
                      label('weight') + ' ' + i,
                      weight,
                      (n) => ({
                        ...draft,
                        weights: draft.weights.map((v, j) => (j === i ? n : v)),
                      }),
                      '',
                      0.01,
                      0.001,
                      1000,
                    )}
                    {i > 0 &&
                      draft.weights.length > 3 &&
                      remove(() => {
                        const weights = draft.weights.filter((_, j) => j !== i)
                        const degree = Math.min(
                          draft.degree,
                          weights.length - 1,
                        )
                        set({
                          ...draft,
                          path: draft.path.filter(
                            (_, j) => Math.floor(j / 3) !== i - 1,
                          ),
                          weights,
                          degree,
                          knots: uniformKnots(weights.length, degree),
                        })
                      })}
                  </div>
                ))}
              </div>
              {draft.weights.length < 32 && (
                <Button
                  type="button"
                  onClick={() => {
                    const p = draft.path
                    const end = p
                      .slice(-3)
                      .map((v, i) => 2 * v - (p[p.length - 6 + i] ?? 0))
                    const weights = [...draft.weights, 1]
                    set({
                      ...draft,
                      path: [...p, ...end],
                      weights,
                      knots: uniformKnots(weights.length, draft.degree),
                    })
                  }}
                >
                  {label('addPoint')}
                </Button>
              )}
              {draft.knots
                .slice(draft.degree + 1, draft.weights.length)
                .map((knot, i) =>
                  num(
                    'knot' + i,
                    label('knot') + ' ' + (i + 1),
                    knot,
                    (n) => ({
                      ...draft,
                      knots: draft.knots.map((v, j) =>
                        j === i + draft.degree + 1 ? n : v,
                      ),
                    }),
                    '',
                    0.01,
                    0,
                    1,
                  ),
                )}
            </>
          )}
          {draft.kind === 'compositeSweep' && (
            <>
              <div>{label('pathPoints')} · (0, 0, 0)</div>
              <div className="cs-modifier-points">
                {pathHeader()}
                {Array.from({length: draft.path.length / 3}, (_, i) => (
                  <div className="cs-modifier-point" key={i}>
                    <span>{i + 1}</span>
                    {triple(draft.path, i * 3, (path) => ({...draft, path}))}
                  </div>
                ))}
              </div>
              {draft.path.length < 72 && (
                <Button
                  type="button"
                  onClick={() => {
                    const p = draft.path
                    const end = p.slice(-3),
                      previous = p.slice(-6, -3)
                    const delta = end.map((v, i) => v - previous[i])
                    set({
                      ...draft,
                      path: [
                        ...p,
                        ...[1, 2, 3].flatMap((n) =>
                          end.map((v, i) => v + n * delta[i]),
                        ),
                      ],
                      segments: Math.max(
                        draft.segments,
                        (p.length / 9 + 1) * 3,
                      ),
                    })
                  }}
                >
                  {label('addPiece')}
                </Button>
              )}
              {draft.path.length > 18 && (
                <Button
                  type="button"
                  onClick={() => set({...draft, path: draft.path.slice(0, -9)})}
                >
                  {label('removePiece')}
                </Button>
              )}
            </>
          )}
          {draft.kind === 'loft' && (
            <>
              {draft.levels.map((l, i) => {
                const update = (patch: Partial<typeof l>) => ({
                  ...draft,
                  levels: draft.levels.map((s, k) =>
                    i === k ? {...s, ...patch} : s,
                  ),
                })
                return (
                  <div
                    key={i}
                    style={{
                      borderBottom: '1px solid var(--cs-theme-border, #373b3d)',
                      paddingBlock: 4,
                    }}
                  >
                    <div style={line}>
                      <b>
                        {label('section')} {i + 1}
                      </b>
                      {num('levelY' + i, 'Y', l.y, (y) => update({y}))}
                      {draft.levels.length > 1 &&
                        remove(() =>
                          set({
                            ...draft,
                            levels: draft.levels.filter((_, k) => i !== k),
                          }),
                        )}
                    </div>
                    <div style={line}>
                      {num('levelX' + i, 'X', l.x, (x) => update({x}))}
                      {num('levelZ' + i, 'Z', l.z, (z) => update({z}))}
                    </div>
                    <div style={line}>
                      {num('scaleX' + i, 'X ×', l.sx, (sx) => update({sx}), '')}
                      {num('scaleZ' + i, 'Z ×', l.sz, (sz) => update({sz}), '')}
                    </div>
                    <label style={line}>
                      <Checkbox
                        checked={!!l.points}
                        onCheckedChange={(isChecked) =>
                          set(update({points: isChecked ? section : undefined}))
                        }
                      />
                      {label('custom')}
                    </label>
                    {l.points && (
                      <div style={{maxHeight: 180, overflowY: 'auto'}}>
                        {Array.from({length: l.points.length / 2}, (_, j) => (
                          <div style={line} key={j}>
                            {['X', 'Z'].map((k, a) =>
                              num(
                                k + i + '-' + j,
                                k + (j + 1),
                                l.points![j * 2 + a],
                                (n) =>
                                  update({
                                    points: l.points!.map((v, b) =>
                                      b === j * 2 + a ? n : v,
                                    ),
                                  }),
                              ),
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )
              })}
              {draft.levels.length < 64 && (
                <Button
                  type="button"
                  onClick={() => {
                    const last = draft.levels[draft.levels.length - 1]
                    set({
                      ...draft,
                      levels: [
                        ...draft.levels,
                        {...last, y: last.y + size.height, sx: 1, sz: 1},
                      ],
                    })
                  }}
                >
                  {label('addSection')}
                </Button>
              )}
            </>
          )}
        </ToolOptions>
      )}
      {draft.kind === 'revolve' && (
        <>
          <ToolHint>
            {label('revolveHint')} {minimumRadius} m
          </ToolHint>
          {num(
            'radius',
            label('radius'),
            draft.radius,
            (radius) => ({...draft, radius}),
            'm',
            0.01,
            minimumRadius,
          )}
          {num(
            'angle',
            label('angle'),
            draft.angle,
            (angle) => ({...draft, angle}),
            '°',
            1,
            0.01,
            360,
          )}
        </>
      )}
      {(draft.kind === 'bezierSweep' ||
        draft.kind === 'arcSweep' ||
        draft.kind === 'revolve' ||
        draft.kind === 'nurbsSweep' ||
        draft.kind === 'compositeSweep') &&
        num(
          'segments',
          label('segments'),
          draft.segments,
          (segments) => ({...draft, segments}),
          '',
          1,
          draft.kind === 'compositeSweep' ? draft.path.length / 3 : 3,
          draft.kind === 'revolve' ? 128 : 64,
        )}
      {draft.kind === 'scale' &&
        num(
          'factor',
          t('pg.gizmo.scale'),
          draft.factor,
          (factor) => ({...draft, factor}),
          '×',
          0.01,
          0.001,
          10000,
        )}
      {draft.kind === 'rotate' &&
        num(
          'angle',
          label('angle'),
          draft.angle,
          (angle) => ({...draft, angle}),
          '°',
          1,
          -359.999,
          359.999,
        )}
      {draft.kind === 'planeCut' &&
        num('offset', label('offset'), draft.offset, (offset) => ({
          ...draft,
          offset,
        }))}
      {(draft.kind === 'rotate' ||
        draft.kind === 'move' ||
        draft.kind === 'scale') &&
        draft.radius !== undefined &&
        num(
          'radius',
          label('proportional') + ' · ' + label('radius'),
          draft.radius,
          (radius) => ({...draft, radius}),
          'm',
          0.01,
          0.001,
          10000,
        )}
      {(draft.kind === 'move' || draft.kind === 'duplicateFaces') && (
        <div style={line}>
          {triple(draft.delta, 0, (delta) => ({...draft, delta}))}m
        </div>
      )}
      {draft.kind === 'boolean' && (
        <Select
          aria-label={label('boolean')}
          className="cs-ui-input cs-model-field"
          value={draft.operation}
          onValueChange={(nextValue) =>
            set({...draft, operation: nextValue as typeof draft.operation})
          }
        >
          {booleanOps.map((k) => (
            <SelectItem value={k} key={k}>
              {label(k)}
            </SelectItem>
          ))}
        </Select>
      )}
      {draft.kind === 'faceDetail' && (
        <>
          {num('inset', label('inset'), draft.inset, (inset) => ({
            ...draft,
            inset,
          }))}
          {num('raise', label('raise'), draft.depth, (depth) => ({
            ...draft,
            depth,
          }))}
        </>
      )}
      {draft.kind === 'shell' &&
        num(
          'thickness',
          label('thickness'),
          draft.thickness,
          (thickness) => ({...draft, thickness}),
          'm',
          0.01,
          0.001,
        )}
      {draft.kind === 'fillet' && (
        <>
          {num(
            'radius',
            label('radius'),
            draft.radius,
            (radius) => ({...draft, radius}),
            'm',
            0.01,
            0.001,
          )}
          {num(
            'segments',
            label('segments'),
            draft.segments,
            (segments) => ({...draft, segments}),
            '',
            1,
            1,
            16,
          )}
        </>
      )}
      {'width' in draft &&
        num('edgeWidth', label('edgeWidth'), draft.width, (width) => ({
          ...draft,
          width,
        }))}
      {draft.kind === 'loopCut' &&
        num(
          'cutPosition',
          label('cutPosition'),
          draft.ratio * 100,
          (n) => ({...draft, ratio: n / 100}),
          '%',
          1,
        )}
      {conflict && (
        <div role="alert" style={line}>
          {label('firstOnly')}
        </div>
      )}
    </fieldset>
  )
}
