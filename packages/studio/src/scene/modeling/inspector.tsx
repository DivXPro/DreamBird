import {ModelTool, type ModelToolRequest} from './ModelTool'
import {groupTools} from './operators'
import {operationGroup} from './modifierTools'
import {primitiveKinds} from './primitiveModel'
import {primitiveNames} from './primitiveLabels'
import {useModifierInspection} from './ModifierInspection'
import {Modifiers, TopologyEdit} from './Modifiers'
import {DirectEdit, type Viewport, type EditTarget} from './DirectEdit'
import {profileSideStart, bevelStart, patchStart} from './kernel'
import {OpeningHandles} from './OpeningHandles'
import type {FaceSelection} from './selection'
import React, {useEffect, useState, useSyncExternalStore} from 'react'
import {privateAPI} from '@dreamerbird/core'
import {usePrism} from '@dreamerbird/react'
import {val} from '@dreamerbird/dataverse'
import {useT} from '@dreamerbird/studio/i18n'
import {
  BasicNumberInput,
  PropertyNumberField,
  DetailPanelButton,
  findPropertyKeyframeAtPosition,
  togglePropertyKeyframe,
} from '../../runtime'
import {useProjectReadOnly, useProjectUserEditing} from '../projectUserEditing'
import type {SolidController} from './commands'
import {
  addOpening,
  generator,
  modifyStack,
  maxOpenings,
  maxEffects,
  dimensions,
  animatedDimension,
  type Solid,
  type Opening,
} from './document'
import {Sketch} from './Sketch'

function DimensionKeyframe({
  controller,
  name,
  disabled,
}: {
  controller: SolidController
  name: 'width' | 'height' | 'depth'
  disabled: boolean
}) {
  const t = useT()
  const object = controller.object
  const internal = privateAPI(object)
  const pointer = object.props.modelingParams[name]
  const sequence = internal.sheet.getSequence()
  const {onKey, interpolated} = usePrism(() => {
    const position = val(sequence.positionPrism)
    const keys = sequence.publicApi.getKeyframes(pointer)
    const current = findPropertyKeyframeAtPosition(
      keys,
      position,
      sequence.closestGridPosition(position),
    )
    const previous = keys.filter((key) => key.position < position).at(-1)
    const next = keys.find((key) => key.position > position)
    return {
      onKey: !!current,
      interpolated: !current && !!next && !!previous?.connectedRight,
    }
  }, [sequence, pointer])
  const label = t('pg.modeling.' + name)
  const action =
    t(onKey ? 'pg.modeling.removeKeyframe' : 'pg.modeling.addKeyframe') +
    ' ' +
    label
  return (
    <span style={{display: 'flex', alignItems: 'center', gap: 4}}>
      {interpolated && (
        <span
          title={t('pg.modeling.interpolated')}
          aria-label={t('pg.modeling.interpolated')}
        >
          ≈
        </span>
      )}
      <button
        type="button"
        aria-label={action}
        title={action}
        aria-pressed={onKey}
        disabled={disabled}
        onClick={() => togglePropertyKeyframe(internal, pointer)}
      >
        {onKey ? '◆' : '◇'}
      </button>
    </span>
  )
}

export function SolidInspector({
  controller,
  faces,
  viewport,
}: {
  viewport: Viewport
  controller: SolidController
  faces: FaceSelection
}) {
  const t = useT()
  const {
    size,
    shape,
    status,
    invalid,
    invalidEffect,
    detail,
    failedStep,
    failedFrame,
    missingTool,
    linkError,
  } = useSyncExternalStore(controller.subscribe, controller.read)
  const picking = useSyncExternalStore(faces.subscribe, faces.read)
  const role = picking?.role
  const faceLabel =
    role === undefined
      ? ''
      : role >= patchStart
        ? '#' + (role - patchStart + 1)
        : role >= bevelStart
          ? t('pg.modeling.bevel')
          : role >= profileSideStart
            ? '#' + (role - profileSideStart + 1)
            : role < 6
              ? ['+Z', '−Z', '+X', '−X', '+Y', '−Y'][role]
              : ['+X', '−X', '−Y', '+Y'][(role - 6) % 4]
  const locked = useProjectReadOnly(useProjectUserEditing(controller.projectId))
  const inspection = useModifierInspection(
    controller,
    faces,
    locked,
    viewport.mesh,
  )
  const readOnly = locked || !controller.editable || status !== 'ready'
  const [draft, setDraft] = useState<{initial: Solid; revision: string}>()
  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !controller.inspecting()) {
        if (faces.read()) {
          faces.stop()
          event.stopImmediatePropagation()
        }
        controller.cancel()
      }
    }
    window.addEventListener('keydown', escape)
    return () => {
      window.removeEventListener('keydown', escape)
      // The viewport owns the mode even when this section is collapsed.
      controller.cancel()
    }
  }, [controller, faces])
  useEffect(() => {
    if (locked) {
      faces.stop()
      setDraft(undefined)
      setDirect(undefined)
      setTool(undefined)
    }
  }, [locked, faces])
  const [direct, setDirect] = useState<EditTarget>()
  const [tool, setTool] = useState<ModelToolRequest>()
  const closeTool = () => setTool(undefined)
  const [active, setActive] = useState<string>()
  const cuts = shape.kind === 'box' ? shape.openings ?? [] : []
  const selectedId =
    picking?.mode === 'face' &&
    picking.pinned &&
    role !== undefined &&
    role >= 6 &&
    role < profileSideStart
      ? cuts.filter((c) => c.enabled)[Math.floor((role - 6) / 4)]?.id
      : undefined
  useEffect(() => {
    if (selectedId) setActive(selectedId)
  }, [selectedId])
  if (inspection.panel) return inspection.panel
  if (status === 'unsupported')
    return <div role="status">{t('pg.modeling.unsupported')}</div>
  function field(
    name: string,
    value: number,
    update: (value: number) => Solid,
    min = 0.001,
    dimension?: 'width' | 'height' | 'depth',
  ) {
    const label = t('pg.modeling.' + name)
    return (
      <div
        key={name}
        style={{
          display: 'grid',
          gridTemplateColumns: dimension ? '42% 1fr auto' : '42% 1fr',
          alignItems: 'center',
          paddingInline: 8,
          minHeight: 'var(--detail-row-height)',
        }}
      >
        <span>{label}</span>
        <PropertyNumberField>
          <BasicNumberInput
            cancelOnEscape
            aria-label={label}
            name={name}
            projectId={controller.projectId}
            suffix="m"
            value={value}
            inputMode="decimal"
            range={[min, 10000]}
            readOnly={readOnly}
            dragSnapSteps={[0.1, 0.01]}
            nudge={({deltaX}) => deltaX * 0.01}
            isValid={(v) => v >= min && v <= 10000}
            temporarilySetValue={(v) =>
              void controller.change(update(v), false)
            }
            discardTemporaryValue={controller.cancel}
            permanentlySetValue={(v) => void controller.change(update(v), true)}
          />
        </PropertyNumberField>
        {dimension && (
          <DimensionKeyframe
            controller={controller}
            name={dimension}
            disabled={readOnly}
          />
        )}
      </div>
    )
  }
  const cut = cuts.find((c) => c.id === active) ?? cuts[0]
  const index = cuts.indexOf(cut)
  const wall = (openings: Opening[]): Solid => ({
    size,
    shape: {...shape, kind: 'box', openings},
  })
  const withCut = (opening: Opening) =>
    wall(cuts.map((c) => (c.id === opening.id ? opening : c)))
  const addCut = (window: boolean) => {
    const next = addOpening(
      size,
      cuts,
      window,
      picking?.pinned ? picking.localX : undefined,
      shape.effects,
    )
    void controller.change(wall([...cuts, next]), true).then((ok) => {
      if (ok) setActive(next.id)
    })
  }
  const apply = (next: Solid['shape']) =>
    controller.change({shape: next, size}, true)
  const reorder = (delta: 1 | -1) => {
    setActive(cut.id)
    void apply(modifyStack(shape, cut.id, delta))
  }
  const primitive = shape.effects
    ?.slice()
    .reverse()
    .find(
      (e): e is Extract<typeof e, {kind: 'operation'}> =>
        e.enabled &&
        e.kind === 'operation' &&
        primitiveKinds.some((k) => k === e.op),
    )
  const generated = !!generator(shape) || !!primitive
  const cannotAdd =
    generated ||
    readOnly ||
    cuts.length >= maxOpenings ||
    !!(
      picking?.pinned &&
      (picking.mode !== 'face' ||
        picking.count !== 1 ||
        (role !== undefined && role > 1))
    )
  const actions: React.CSSProperties = {
    display: 'flex',
    gap: 5,
    padding: '5px 8px',
  }
  return (
    <>
      <div style={{...actions, flexWrap: 'wrap'}}>
        {(['vertex', 'edge'] as const).map((mode) => (
          <DetailPanelButton
            key={mode}
            type="button"
            disabled={readOnly}
            aria-pressed={picking?.mode === mode}
            style={{
              borderColor:
                picking?.mode === mode ? 'var(--theatre-accent)' : undefined,
            }}
            onClick={() => faces.toggle(mode)}
          >
            {t('pg.modeling.' + mode)}
          </DetailPanelButton>
        ))}
        <DetailPanelButton
          type="button"
          disabled={readOnly}
          aria-pressed={picking?.mode === 'face'}
          onClick={() => faces.toggle()}
          style={{
            borderColor:
              picking?.mode === 'face' ? 'var(--theatre-accent)' : undefined,
          }}
        >
          {t('pg.modeling.face')}
          {picking?.mode === 'face' && role !== undefined
            ? ' · ' + faceLabel
            : ''}
        </DetailPanelButton>
        {picking?.mode === 'face' &&
          picking.pinned &&
          picking.count === 1 &&
          role !== undefined &&
          role < bevelStart &&
          picking.point &&
          picking.normal && (
            <DetailPanelButton
              type="button"
              disabled={readOnly}
              onClick={() => {
                setDirect({
                  face: {point: picking.point!, normal: picking.normal!, role},
                })
                faces.stop()
              }}
            >
              {t('pg.modeling.push')}
            </DetailPanelButton>
          )}
      </div>
      <div
        style={{...actions, flexWrap: 'wrap'}}
        aria-label={t('pg.modeling.dragModifier')}
      >
        {groupTools.map((group) => (
          <DetailPanelButton
            key={group}
            type="button"
            data-tool-open={group}
            title={t('pg.modeling.dragModifier')}
            disabled={readOnly || (shape.effects?.length ?? 0) >= maxEffects}
            onClick={() => {
              if (group !== 'surface') faces.stop()
              setTool({group})
            }}
          >
            {t('pg.modeling.recipeGroup.' + group)}
          </DetailPanelButton>
        ))}
      </div>
      {tool && !locked && (
        <ModelTool
          request={tool}
          viewport={viewport}
          controller={controller}
          faces={faces}
          close={closeTool}
        />
      )}
      <TopologyEdit
        viewport={viewport}
        shape={shape}
        apply={apply}
        readOnly={readOnly}
        picking={picking}
      />
      {direct && !locked && (
        <DirectEdit
          controller={controller}
          target={direct}
          viewport={viewport}
          close={() => setDirect(undefined)}
        />
      )}
      {primitive ? (
        <div style={actions}>
          <DetailPanelButton
            type="button"
            disabled={readOnly}
            onClick={() => {
              faces.stop()
              setTool({group: 'modify', edit: primitive})
            }}
          >
            {
              primitiveNames()[
                primitiveKinds.findIndex((k) => k === primitive.op)
              ]
            }{' '}
            · {t('pg.modeling.dragModifier')}
          </DetailPanelButton>
        </div>
      ) : (
        dimensions
          .filter((k) => animatedDimension(shape, k))
          .map((k) =>
            field(
              k,
              size[k],
              (v) => ({shape, size: {...size, [k]: v}}),
              0.001,
              k,
            ),
          )
      )}
      {!generated &&
        field(
          'bevel',
          shape.bevel ?? 0,
          (value) => ({
            shape: {
              ...shape,
              bevel: value || undefined,
              bevelDisabled: undefined,
            },
            size,
          }),
          0,
        )}
      {primitive ? null : shape.kind === 'profile' ? (
        <div style={actions}>
          <DetailPanelButton
            type="button"
            disabled={readOnly}
            onClick={() => {
              faces.stop()
              setDraft({
                initial: {shape, size},
                revision: controller.revision(),
              })
            }}
          >
            {t('pg.modeling.edit')}
          </DetailPanelButton>
        </div>
      ) : (
        <>
          <div style={actions}>
            <DetailPanelButton
              type="button"
              disabled={cannotAdd}
              onClick={() => addCut(false)}
            >
              {t('pg.modeling.door')}
            </DetailPanelButton>
            <DetailPanelButton
              type="button"
              disabled={cannotAdd}
              onClick={() => addCut(true)}
            >
              {t('pg.modeling.window')}
            </DetailPanelButton>
          </div>
          {cuts.length > 1 && (
            <div
              style={{
                ...actions,
                display: 'grid',
                gridTemplateColumns: 'minmax(0,1fr) 34px 34px',
              }}
            >
              <select
                aria-label={t('pg.modeling.opening')}
                style={{
                  flex: 1,
                  minWidth: 0,
                  background: 'var(--theatre-ui-hover,#343637)',
                  color: 'inherit',
                  borderRadius: 4,
                }}
                disabled={status !== 'ready'}
                value={cut.id}
                onChange={(e) => {
                  faces.stop()
                  setActive(e.target.value)
                }}
              >
                {cuts.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.enabled ? '✓' : '○'} {t('pg.modeling.opening')} #
                    {c.id.slice(7)}
                  </option>
                ))}
              </select>
              <DetailPanelButton
                type="button"
                disabled={readOnly || index === 0}
                aria-label={t('pg.modeling.up')}
                onClick={() => reorder(-1)}
              >
                ↑
              </DetailPanelButton>
              <DetailPanelButton
                type="button"
                disabled={readOnly || index === cuts.length - 1}
                aria-label={t('pg.modeling.down')}
                onClick={() => reorder(1)}
              >
                ↓
              </DetailPanelButton>
            </div>
          )}
          {cut && (
            <React.Fragment key={cut.id}>
              <div style={actions}>
                <label
                  style={{
                    flex: 1,
                    display: 'flex',
                    alignItems: 'center',
                    gap: 5,
                  }}
                >
                  <input
                    type="checkbox"
                    disabled={readOnly}
                    checked={cut.enabled}
                    onChange={() =>
                      void apply(modifyStack(shape, cut.id, 'toggle'))
                    }
                  />
                  {t('pg.modeling.opening')}
                </label>
                <DetailPanelButton
                  type="button"
                  disabled={readOnly}
                  onClick={() =>
                    void apply(modifyStack(shape, cut.id, 'delete'))
                  }
                >
                  {t('pg.modeling.remove')}
                </DetailPanelButton>
              </div>
              {cut.enabled && (
                <div style={actions}>
                  <DetailPanelButton
                    type="button"
                    disabled={readOnly}
                    onClick={() => {
                      faces.stop()
                      setDirect({id: cut.id})
                    }}
                  >
                    {t('pg.modeling.dragOpening')}
                  </DetailPanelButton>
                </div>
              )}
              {cut.enabled && (
                <OpeningHandles
                  controller={controller}
                  size={size}
                  cut={cut}
                  cuts={cuts}
                  readOnly={readOnly}
                />
              )}
              {field('cutWidth', cut.width, (v) => withCut({...cut, width: v}))}
              {field('cutHeight', cut.height, (v) =>
                withCut({...cut, height: v}),
              )}
              {field(
                'centerX',
                cut.centerX,
                (v) => withCut({...cut, centerX: v}),
                -10000,
              )}
              {field(
                'bottom',
                cut.bottom,
                (v) => withCut({...cut, bottom: v}),
                0,
              )}
            </React.Fragment>
          )}
        </>
      )}
      <Modifiers
        controller={controller}
        inspect={inspection.inspect}
        activeId={
          selectedId ??
          (direct && 'modifier' in direct ? direct.modifier : undefined)
        }
        failedStep={failedStep}
        drag={(modifier) => {
          faces.stop()
          const step = shape.effects?.find((e) => e.id === modifier)
          if (step?.kind === 'operation') {
            const group = operationGroup(step.op)
            if (group) setTool({group, edit: step})
          } else setDirect({modifier})
        }}
        revision={controller.revision()}
        size={size}
        shape={shape}
        viewport={viewport}
        readOnly={readOnly}
        apply={apply}
      />
      {draft && !locked && (
        <Sketch
          initial={draft.initial}
          close={() => setDraft(undefined)}
          submit={(solid) => controller.change(solid, true, draft.revision)}
        />
      )}
      {status === 'loading' && (
        <div role="status" style={{padding: 8}}>
          {t('pg.modeling.evaluating')}
        </div>
      )}
      {failedFrame !== undefined && (
        <div role="alert" style={{padding: 8}}>
          {t('pg.modeling.invalidFrame')} {failedFrame}
        </div>
      )}
      {missingTool && !linkError && (
        <div role="status" style={{padding: 8}}>
          {t('pg.modeling.missingTool')}
        </div>
      )}
      {linkError && !invalid && (
        <div role="alert" style={{padding: 8}}>
          {t('pg.modeling.linkError')}
        </div>
      )}
      {invalid && (
        <div role="alert" style={{padding: 8}}>
          {failedStep && (
            <div>
              {t('pg.modeling.failedStep')} #{failedStep.slice(2)}
              {!locked &&
                controller.editable &&
                shape.effects?.some(
                  (e) => e.id === failedStep && 'anchors' in e,
                ) && (
                  <DetailPanelButton
                    type="button"
                    onClick={() => void inspection.inspect(failedStep, true)}
                  >
                    {t('pg.modeling.reselect')}
                  </DetailPanelButton>
                )}
            </div>
          )}
          {detail && <div style={{overflowWrap: 'anywhere'}}>{detail}</div>}
          {t(
            invalidEffect ? 'pg.modeling.rejected' : 'pg.modeling.invalid',
          )}{' '}
          {shape.kind === 'box' && cuts.length > 0 && t('pg.modeling.spacing')}
        </div>
      )}
      {status === 'failed' && (
        <div role="alert">
          {t('pg.modeling.failed')}{' '}
          <button type="button" onClick={controller.retry}>
            {t('pg.modeling.retry')}
          </button>
        </div>
      )}
    </>
  )
}
