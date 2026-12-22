import {inspectorChange} from './inspectorChange'
import {registerShortcuts} from '../interaction'
import {Button, Checkbox} from '../ui/controls'
import {Select, SelectItem} from '../ui/select'
import {
  PropertyPanelField,
  PropertyPanelSection,
} from '../../uiComponents/propertyPanel'
import {
  Diamond,
  Door,
  SquaresFour,
  ArrowsOutLineVertical,
  ArrowUp,
  ArrowDown,
} from '@phosphor-icons/react'
import {ModelTool, type ModelToolRequest} from './ModelTool'
import {adjustment, toolsFor} from './operators'
import {modelActions} from './useSolidActions'
import {primitiveKinds} from './primitiveModel'
import {primitiveNames} from './primitiveLabels'
import {useModifierInspection} from './ModifierInspection'
import {Modifiers, TopologyEdit} from './Modifiers'
import {useSharedInspector} from '../../panels/DetailPanel/sharedInspector'
import {DirectEdit, type Viewport, type EditTarget} from './DirectEdit'
import {profileSideStart, bevelStart, patchStart} from './kernel'
import {OpeningHandles} from './OpeningHandles'
import type {FaceSelection} from './selection'
import React, {useEffect, useState, useSyncExternalStore} from 'react'
import {privateAPI} from '@dreamerbird/core'
import {usePrism} from '@dreamerbird/react'
import {val} from '@dreamerbird/dataverse'
import {useT} from '@dreamerbird/workbench/i18n'
import {
  BasicNumberInput,
  PropertyNumberField,
  findPropertyKeyframeAtPosition,
  togglePropertyKeyframe,
  capturePropertyEdit,
} from '../../runtime'
import {useProjectReadOnly, useProjectUserEditing} from '../projectUserEditing'
import {useSharedUiEditing} from '../collaboration/sharedUiEditing'
import {isPropSequenced} from '../agent/propAccess'
import type {SolidController} from './commands'
import {
  generator,
  modifyStack,
  dimensions,
  animatedDimension,
  type Solid,
  type Opening,
} from './document'
import {Sketch} from './Sketch'
import {SemanticTools} from './SemanticTools'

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
  const {onKey, interpolated, animated} = usePrism(() => {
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
      animated: keys.length > 0,
      interpolated: !current && !!next && !!previous?.connectedRight,
    }
  }, [sequence, pointer])
  const label = t('pg.modeling.' + name)
  const action =
    t(onKey ? 'pg.modeling.removeKeyframe' : 'pg.modeling.addKeyframe') +
    ' ' +
    label
  return (
    <span
      className="cs-dimension-key"
      data-animation-state={onKey ? 'keyed' : animated ? 'animated' : 'static'}
    >
      {interpolated && (
        <span
          title={t('pg.modeling.interpolated')}
          aria-label={t('pg.modeling.interpolated')}
        >
          ≈
        </span>
      )}
      <Button
        type="button"
        aria-label={action}
        title={action}
        aria-pressed={onKey}
        disabled={disabled}
        onClick={() => togglePropertyKeyframe(internal, pointer)}
      >
        <Diamond size={14} weight={onKey ? 'fill' : 'regular'} aria-hidden />
      </Button>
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
  const SharedInspector = useSharedInspector(controller.projectId)
  const shared = useSharedUiEditing(controller.object, 'modeling')
  const sharedBoolean = useSharedUiEditing(controller.object, 'boolean')
  const keyed = useSharedUiEditing(controller.object, 'modeling_key')
  const sharedReady = useSyncExternalStore(
    shared?.subscribe ?? (() => () => {}),
    () => shared?.ready() ?? false,
  )
  const inspection = useModifierInspection(
    controller,
    faces,
    locked && !sharedReady,
    viewport.mesh,
  )
  const readOnly =
    (locked && !sharedReady) || !controller.editable || status !== 'ready'
  const [draft, setDraft] = useState<{
    initial: Solid
    edit: ReturnType<typeof inspectorChange>
  }>()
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
    const unsubscribe = registerShortcuts('modeling', escape)
    return () => {
      unsubscribe()
      // The viewport owns the mode even when this section is collapsed.
      controller.cancel()
    }
  }, [controller, faces])
  useEffect(() => {
    if (locked && !shared) {
      faces.stop()
      setDraft(undefined)
      setDirect(undefined)
      setTool(undefined)
    }
  }, [locked, shared, faces])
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
  const booleanFallback = SharedInspector &&
    sharedBoolean &&
    (!shared ||
      !controller.editable ||
      status === 'unsupported' ||
      status === 'failed') && (
      <SharedInspector
        section="modeling"
        object={privateAPI(controller.object).publicApi}
        nativePath={false}
      />
    )
  if (inspection.panel) return inspection.panel
  if (status === 'unsupported')
    return (
      <>
        <div role="status">{t('pg.modeling.unsupported')}</div>
        {booleanFallback && (
          <PropertyPanelSection title={t('pg.modeling.stack')} defaultOpen>
            {booleanFallback}
          </PropertyPanelSection>
        )}
      </>
    )
  const edit = inspectorChange(controller)
  function field(
    name: string,
    value: number,
    update: (value: number) => Solid,
    min = 0.001,
    dimension?: 'width' | 'height' | 'depth',
    binding?: [string, string],
  ) {
    const label = t('pg.modeling.' + name)
    const sequenced =
      !!dimension &&
      isPropSequenced(controller.object, 'modelingParams.' + dimension)
    const keyEditor =
      dimension && keyed && (sequenced || !shared)
        ? capturePropertyEdit(privateAPI(controller.object), [
            controller.object.props.modelingParams[dimension],
          ])
        : undefined
    const disabled =
      dimension && keyed
        ? !keyed.ready() || !controller.editable || status !== 'ready'
        : readOnly
    return (
      <PropertyPanelField
        key={name}
        className="cs-model-dimension"
        label={label}
        htmlFor={name}
        trailing={
          dimension ? (
            <DimensionKeyframe
              controller={controller}
              name={dimension}
              disabled={disabled || (locked && !keyed)}
            />
          ) : undefined
        }
      >
        <PropertyNumberField>
          <BasicNumberInput
            cancelOnEscape
            aria-label={label}
            id={name}
            name={name}
            projectId={shared || keyed ? undefined : controller.projectId}
            beginNumericEdit={
              shared || keyed ? () => keyEditor?.valid ?? edit.valid : undefined
            }
            suffix="m"
            value={value}
            inputMode="decimal"
            range={[min, 10000]}
            readOnly={
              disabled ||
              (!!binding &&
                !!shape.bindings?.some(
                  (b) => b.id === binding[0] && b.field === binding[1],
                ))
            }
            dragSnapSteps={[0.1, 0.01]}
            nudge={({deltaX}) => deltaX * 0.01}
            isValid={(v) => v >= min && v <= 10000}
            temporarilySetValue={(v) =>
              !keyEditor && void edit.apply(update(v), false)
            }
            discardTemporaryValue={controller.cancel}
            permanentlySetValue={(v) =>
              keyEditor
                ? void keyEditor.set(v, sequenced)
                : void edit.apply(update(v))
            }
          />
        </PropertyNumberField>
      </PropertyPanelField>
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
  const label = (key: string) => t('pg.modeling.' + key)
  const commands = readOnly
    ? []
    : modelActions(label, controller, faces, viewport, setTool, setActive)
  const command = (id: string) => commands.find((action) => action.id === id)
  const apply = (next: Solid['shape']) => edit.apply({shape: next, size})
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
  const generated = shape.kind === 'mesh' || !!generator(shape) || !!primitive
  const pushAvailable =
    !!picking &&
    toolsFor(picking).includes('P') &&
    role !== undefined &&
    !!picking.point &&
    !!picking.normal
  const topologyVisible = !!(
    picking?.pinned &&
    picking.anchors &&
    !shape.editable
  )
  const activeDimensions = dimensions.filter((key) =>
    animatedDimension(shape, key),
  )
  const geometryVisible =
    pushAvailable ||
    topologyVisible ||
    !!primitive ||
    activeDimensions.length > 0 ||
    !generated ||
    (!primitive && shape.kind !== 'mesh')
  return (
    <div className="cs-model-inspector">
      <SemanticTools
        controller={controller}
        faces={faces}
        readOnly={readOnly}
      />
      {tool && (!locked || sharedReady) && (
        <ModelTool
          key={tool.group}
          request={tool}
          viewport={viewport}
          controller={controller}
          faces={faces}
          close={closeTool}
        />
      )}
      {geometryVisible && (
        <PropertyPanelSection
          className="cs-model-geometry"
          data-property-section="geometry"
          title={t('pg.modeling.geometry')}
          defaultOpen
        >
          {pushAvailable && picking && role !== undefined && (
            <div className="cs-model-row">
              <Button
                type="button"
                disabled={readOnly}
                onClick={() => {
                  setDirect({
                    face: {
                      point: picking.point!,
                      normal: picking.normal!,
                      role,
                    },
                  })
                  faces.stop()
                }}
              >
                <ArrowsOutLineVertical size={16} aria-hidden />
                {label('push')}
                {picking.mode === 'face' && (
                  <span aria-hidden>· {faceLabel}</span>
                )}
              </Button>
            </div>
          )}
          <TopologyEdit
            viewport={viewport}
            shape={shape}
            apply={apply}
            readOnly={readOnly}
            picking={picking}
          />
          {primitive ? (
            <div className="cs-model-row">
              <Button
                type="button"
                disabled={readOnly}
                onClick={() => {
                  faces.stop()
                  setTool(adjustment(primitive))
                }}
              >
                {
                  primitiveNames()[
                    primitiveKinds.findIndex((k) => k === primitive.op)
                  ]
                }{' '}
                · {t('pg.modeling.dragModifier')}
              </Button>
            </div>
          ) : (
            activeDimensions.map((key) =>
              field(
                key,
                size[key],
                (value) => ({shape, size: {...size, [key]: value}}),
                0.001,
                key,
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
              undefined,
              ['bevel', 'width'],
            )}
          {primitive || shape.kind === 'mesh' ? null : shape.kind ===
            'profile' ? (
            <div className="cs-model-row">
              <Button
                type="button"
                disabled={readOnly}
                onClick={() => {
                  faces.stop()
                  setDraft({
                    initial: {shape, size},
                    edit,
                  })
                }}
              >
                {t('pg.modeling.edit')}
              </Button>
            </div>
          ) : (
            <>
              <div className="cs-model-row">
                <Button
                  type="button"
                  disabled={!command('opening.door')}
                  onClick={command('opening.door')?.run}
                >
                  <Door size={16} aria-hidden />
                  {label('door')}
                </Button>
                <Button
                  type="button"
                  disabled={!command('opening.window')}
                  onClick={command('opening.window')?.run}
                >
                  <SquaresFour size={16} aria-hidden />
                  {label('window')}
                </Button>
              </div>
              {cuts.length > 1 && (
                <div className="cs-model-row">
                  <Select
                    className="cs-ui-input"
                    aria-label={label('opening')}
                    disabled={status !== 'ready'}
                    value={cut.id}
                    onValueChange={(nextValue) => {
                      faces.stop()
                      setActive(nextValue)
                    }}
                  >
                    {cuts.map((c) => (
                      <SelectItem key={c.id} value={c.id}>
                        {c.enabled ? '✓' : '○'} {t('pg.modeling.opening')} #
                        {c.id.slice(7)}
                      </SelectItem>
                    ))}
                  </Select>
                  <Button
                    type="button"
                    disabled={readOnly || index === 0}
                    aria-label={t('pg.modeling.up')}
                    onClick={() => reorder(-1)}
                  >
                    <ArrowUp size={15} />
                  </Button>
                  <Button
                    type="button"
                    disabled={readOnly || index === cuts.length - 1}
                    aria-label={t('pg.modeling.down')}
                    onClick={() => reorder(1)}
                  >
                    <ArrowDown size={15} />
                  </Button>
                </div>
              )}
              {cut && (
                <React.Fragment key={cut.id}>
                  <div className="cs-model-row">
                    <label
                      style={{
                        flex: 1,
                        display: 'flex',
                        alignItems: 'center',
                        gap: 5,
                      }}
                    >
                      <Checkbox
                        disabled={readOnly}
                        checked={cut.enabled}
                        onCheckedChange={() =>
                          void apply(modifyStack(shape, cut.id, 'toggle'))
                        }
                      />
                      {t('pg.modeling.opening')}
                    </label>
                    <Button
                      type="button"
                      disabled={readOnly}
                      onClick={() =>
                        void apply(modifyStack(shape, cut.id, 'delete'))
                      }
                    >
                      {t('pg.modeling.remove')}
                    </Button>
                  </div>
                  {cut.enabled && (
                    <div className="cs-model-row">
                      <Button
                        type="button"
                        disabled={readOnly}
                        onClick={() => {
                          faces.stop()
                          setDirect({id: cut.id})
                        }}
                      >
                        {t('pg.modeling.dragOpening')}
                      </Button>
                    </div>
                  )}
                  {cut.enabled && (
                    <OpeningHandles
                      controller={controller}
                      size={size}
                      cut={cut}
                      cuts={cuts}
                      readOnly={
                        readOnly ||
                        !!shape.bindings?.some((b) => b.id === cut.id)
                      }
                    />
                  )}
                  {field(
                    'cutWidth',
                    cut.width,
                    (v) => withCut({...cut, width: v}),
                    0.001,
                    undefined,
                    [cut.id, 'width'],
                  )}
                  {field(
                    'cutHeight',
                    cut.height,
                    (v) => withCut({...cut, height: v}),
                    0.001,
                    undefined,
                    [cut.id, 'height'],
                  )}
                  {field(
                    'centerX',
                    cut.centerX,
                    (v) => withCut({...cut, centerX: v}),
                    -10000,
                    undefined,
                    [cut.id, 'centerX'],
                  )}
                  {field(
                    'bottom',
                    cut.bottom,
                    (v) => withCut({...cut, bottom: v}),
                    0,
                    undefined,
                    [cut.id, 'bottom'],
                  )}
                </React.Fragment>
              )}
            </>
          )}
        </PropertyPanelSection>
      )}
      {direct && (!locked || sharedReady) && (
        <DirectEdit
          controller={controller}
          target={direct}
          viewport={viewport}
          close={() => setDirect(undefined)}
        />
      )}
      <Modifiers
        booleanFallback={booleanFallback}
        sharedMode={!!shared}
        create={setTool}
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
          if (
            step?.kind === 'operation' ||
            step?.kind === 'constraint' ||
            step?.kind === 'facePaint' ||
            step?.kind === 'meshEdit'
          ) {
            setTool(adjustment(step))
          } else setDirect({modifier})
        }}
        revision={controller.revision()}
        size={size}
        shape={shape}
        viewport={viewport}
        readOnly={readOnly}
        apply={apply}
      />
      {draft && (!locked || sharedReady) && (
        <Sketch
          initial={draft.initial}
          close={() => setDraft(undefined)}
          submit={(solid) => draft.edit.apply(solid)}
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
              {(!locked || sharedReady) &&
                controller.editable &&
                shape.effects?.some(
                  (e) => e.id === failedStep && 'anchors' in e,
                ) && (
                  <Button
                    type="button"
                    onClick={() => void inspection.inspect(failedStep, true)}
                  >
                    {t('pg.modeling.reselect')}
                  </Button>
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
          <Button type="button" onClick={controller.retry}>
            {t('pg.modeling.retry')}
          </Button>
        </div>
      )}
    </div>
  )
}
