import {useDetailSection} from '@dreamerbird/workbench/propEditors/detailSections'
import type {
  PropTypeConfig_Compound,
  PropTypeConfig_Number,
} from '@dreamerbird/core/types/public'

import type {$FixMe} from '@dreamerbird/core/types/public'
import {Atom, getPointerParts} from '@dreamerbird/dataverse'
import type {Pointer} from '@dreamerbird/dataverse'
import last from 'lodash-es/last'
import React, {useMemo} from 'react'
import styled, {css} from 'styled-components'
import {rowIndentationFormulaCSS} from '@dreamerbird/workbench/panels/DetailPanel/DeterminePropEditorForDetail/rowIndentationFormulaCSS'
import {propNameTextCSS} from '@dreamerbird/workbench/propEditors/utils/propNameTextCSS'
import {pointerEventsAutoInNormalMode} from '@dreamerbird/workbench/css'
import DeterminePropEditorForDetail from '@dreamerbird/workbench/panels/DetailPanel/DeterminePropEditorForDetail'
import type SheetObject from '@dreamerbird/core/sheetObjects/SheetObject'
import {useEditingToolsForCompoundProp} from '@dreamerbird/workbench/propEditors/useEditingToolsForCompoundProp'
import type {PropHighlighted} from '@dreamerbird/workbench/panels/SequenceEditorPanel/whatPropIsHighlighted'
import {whatPropIsHighlighted} from '@dreamerbird/workbench/panels/SequenceEditorPanel/whatPropIsHighlighted'
import {deriver} from '@dreamerbird/workbench/utils/derive-utils'
import NumberPropEditor from '@dreamerbird/workbench/propEditors/simpleEditors/NumberPropEditor'
import type {IDetailSimplePropEditorProps} from './DetailSimplePropEditor'
import {
  useEditingToolsForSimplePropInDetailsPanel,
  propertyAnimationState,
} from '@dreamerbird/workbench/propEditors/useEditingToolsForSimpleProp'
import {usePrism} from '@dreamerbird/react'
import {val} from '@dreamerbird/dataverse'
import {HiOutlineChevronRight} from 'react-icons/hi'
import memoizeFn from '@dreamerbird/utils/memoizeFn'
import {collapsedMap} from './collapsedMap'
import useChordial from '@dreamerbird/workbench/uiComponents/chordial/useChodrial'
import {__private} from '@dreamerbird/core'
import {usePropLabel, useT} from '@dreamerbird/workbench/i18n'
import {createStudioSheetItemKey} from '@dreamerbird/workbench/utils/createStudioSheetItemKey'
import {
  findPropertyKeyframeAtPosition,
  togglePropertyKeyframes,
  useSharedPropertyKeys,
} from '@dreamerbird/workbench/propEditors/propertyKeyframes'
import NextPrevKeyframeCursors, {
  KeyframeControlSlot,
} from '@dreamerbird/workbench/propEditors/NextPrevKeyframeCursors'
import {PropertyNumberField} from './PropertyNumberField'
import {PropertyPanelSection} from '@dreamerbird/workbench/uiComponents/propertyPanel'
import {
  useSharedInspector,
  type InspectorSection,
} from '@dreamerbird/workbench/panels/DetailPanel/sharedInspector'

const {isPropConfigComposite} = __private.propTypeUtils

const sectionStyle = css`
  margin-top: 8px;
  padding-inline: 4px;
  background: var(--detail-group-bg);
  border-radius: 6px;
`

const Container = styled.div`
  --step: 8px;
  --left-pad: 4px;
  ${pointerEventsAutoInNormalMode};

  &[data-section='true'] {
    ${sectionStyle};

    &:has(> [data-root]) {
      padding-bottom: 6px;
    }
  }
`

const PropertyList = styled.div`
  &[data-root='true'] > :first-child {
    margin-top: 0;
  }
`

const Header = styled.div`
  min-height: var(--detail-row-height);
  padding-inline-start: ${rowIndentationFormulaCSS};
  display: flex;
  align-items: center;
  gap: 4px;
`

const PropName = deriver(styled.div<{$isHighlighted: PropHighlighted}>`
  flex: 1;
  align-self: stretch;
  display: flex;
  align-items: center;
  min-width: 0;
  cursor: default;
  user-select: none;

  > span {
    display: block;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  ${propNameTextCSS};
  font-size: inherit;
  font-weight: 500;
  text-shadow: none;

  &:hover {
    color: var(--theatre-text-primary);
  }
`)

const CollapseIcon = styled.button<{$isCollapsed: boolean}>`
  width: var(--cs-control-height, 28px);
  height: var(--cs-control-height, 28px);
  margin-inline-end: 2px;
  padding: 0;
  flex: none;
  display: grid;
  place-items: center;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--theatre-text-muted);
  cursor: pointer;

  svg {
    transform: rotate(${({$isCollapsed}) => ($isCollapsed ? 0 : 90)}deg);
  }
  &:hover {
    background: var(--theatre-input-bg);
    color: var(--theatre-text-primary);
  }
  &:focus-visible {
    outline: 1px solid var(--theatre-accent);
  }
`

const transformKeys = ['position', 'rotation', 'scale']
const lensKeys = ['focalLength', 'fov', 'near', 'far', 'zoom']
const sensorKeys = ['sensorFit', 'sensorWidth', 'sensorHeight']
const cameraConstraintKeys = [
  'aimTarget',
  'pathKey',
  'pathProgressMode',
  'pathProgress',
  'pathOffset',
  'pathInfluence',
  'pathOrient',
  'pathTilt',
  'pathRoll',
]

const isVectorProp = memoizeFn((propConfig: PropTypeConfig_Compound<any>) => {
  const props = Object.entries(propConfig.props)

  return (
    props.length <= 3 &&
    props.every(
      ([name, conf]) =>
        conf.type === 'number' && ['x', 'y', 'z'].includes(name),
    )
  )
})

function VectorComponentEditor<TPropTypeConfig extends PropTypeConfig_Number>({
  propConfig,
  pointerToProp,
  obj,
  axis,
  vectorLabel,
}: Pick<
  IDetailSimplePropEditorProps<TPropTypeConfig>,
  'obj' | 'pointerToProp' | 'propConfig'
> & {axis: string; vectorLabel: string}) {
  const inputLabel = `${vectorLabel} ${axis.toUpperCase()}`
  const editingTools = useEditingToolsForSimplePropInDetailsPanel(
    pointerToProp,
    obj,
    propConfig,
  )
  const {targetRef} = useChordial(
    () => ({title: inputLabel, items: editingTools.contextMenuItems}),
    editingTools.sharedProperty ? undefined : obj.address.projectId,
  )

  return (
    <PropertyNumberField
      axis={axis}
      animationState={propertyAnimationState(editingTools)}
      ref={(field) => {
        targetRef.current = field
      }}
    >
      <NumberPropEditor
        editingTools={editingTools}
        propConfig={propConfig}
        value={editingTools.value}
        obj={obj}
        ariaLabel={inputLabel}
      />
    </PropertyNumberField>
  )
}

const InputContainer = styled.div`
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 0 6px 4px;
`

export type ICompoundPropDetailEditorProps<
  TPropTypeConfig extends PropTypeConfig_Compound<any>,
> = {
  propConfig: TPropTypeConfig
  pointerToProp: Pointer<TPropTypeConfig['valueType']>
  obj: SheetObject
  visualIndentation: number
}

function VectorKeyframeButton({
  obj,
  axes,
  label,
  pointer,
}: {
  obj: SheetObject
  axes: string[]
  label: string
  pointer: Pointer<Record<string, number>>
}) {
  const current = usePrism(() => {
    const sequence = obj.sheet.getSequence()
    const at = val(sequence.positionPrism)
    const snapped = sequence.closestGridPosition(at)
    const tracks = axes.map((axis) =>
      sequence.publicApi.getKeyframes(pointer[axis]!),
    )
    if (tracks.every((keys) => !keys.length)) return 'unsequenced' as const
    const keys = tracks.map((keys) =>
      findPropertyKeyframeAtPosition(keys, at, snapped),
    )
    return keys.every(Boolean) ? keys[0]!.position : ('off' as const)
  }, [obj, pointer, axes])
  const shared = useSharedPropertyKeys(
    obj,
    axes.map((axis) => pointer[axis]!),
  )
  const toggle = () =>
    togglePropertyKeyframes(
      obj,
      axes.map((axis) => pointer[axis]!),
    )
  return (
    <NextPrevKeyframeCursors
      projectId={obj.address.projectId}
      detailLabel={label}
      sharedToggle={shared ? toggle : undefined}
      cur={
        typeof current === 'number'
          ? {
              type: 'on',
              itemKey:
                createStudioSheetItemKey.forCompoundPropAggregateKeyframe(
                  obj,
                  getPointerParts(pointer).path,
                  current,
                ),
              toggle,
            }
          : {type: current, toggle}
      }
    />
  )
}

function CompoundPropHeader<
  TPropTypeConfig extends PropTypeConfig_Compound<any>,
>({
  pointerToProp,
  obj,
  propConfig,
  visualIndentation,
  label,
  isVector,
  isCollapsed,
  onToggle,
}: ICompoundPropDetailEditorProps<TPropTypeConfig> & {
  label: string
  isVector: boolean
  isCollapsed: boolean
  onToggle: () => void
}) {
  const t = useT()
  const pathToProp = getPointerParts(pointerToProp).path
  const axes = useMemo(
    () =>
      isVector
        ? Object.entries(propConfig.props)
            .filter(
              ([, conf]) =>
                !conf.hidden &&
                conf.type === 'number' &&
                __private.propTypeUtils.isPropConfSequencable(conf),
            )
            .map(([key]) => key)
        : [],
    [isVector, propConfig],
  )
  const tools = useEditingToolsForCompoundProp(
    pointerToProp as $FixMe,
    obj,
    propConfig,
  )
  const isPropHighlightedD = useMemo(
    () =>
      whatPropIsHighlighted.getIsPropHighlightedD({
        ...obj.address,
        pathToProp,
      }),
    [pointerToProp],
  )
  const {targetRef} = useChordial(
    () => ({
      title: label,
      items: tools.contextMenuItems,
    }),
    tools.sharedProperty ? undefined : obj.address.projectId,
  )

  return (
    <Header style={{'--depth': visualIndentation - 1} as React.CSSProperties}>
      <PropName $isHighlighted={isPropHighlightedD} ref={targetRef}>
        <span>{label}</span>
      </PropName>
      {axes.length > 0 && (
        <KeyframeControlSlot>
          <VectorKeyframeButton
            obj={obj}
            pointer={pointerToProp as Pointer<Record<string, number>>}
            axes={axes}
            label={label}
          />
        </KeyframeControlSlot>
      )}
      {!isVector && (
        <KeyframeControlSlot>{tools.controlIndicators}</KeyframeControlSlot>
      )}
      <CollapseIcon
        type="button"
        $isCollapsed={isCollapsed}
        aria-expanded={!isCollapsed}
        aria-label={label}
        title={t(
          isCollapsed ? 'workspace.track.expand' : 'workspace.track.collapse',
        )}
        onClick={onToggle}
      >
        <HiOutlineChevronRight />
      </CollapseIcon>
    </Header>
  )
}

function DetailCompoundPropEditor<
  TPropTypeConfig extends PropTypeConfig_Compound<any>,
>({
  pointerToProp,
  obj,
  propConfig,
  visualIndentation,
}: ICompoundPropDetailEditorProps<TPropTypeConfig>) {
  const t = useT()
  const label =
    usePropLabel(propConfig.label) ??
    String(last(getPointerParts(pointerToProp).path) ?? '')
  const section = useDetailSection(obj.publicApi)
  const isRoot = visualIndentation === 1
  const isVector = !isRoot && isVectorProp(propConfig)
  const SharedInspector = useSharedInspector(
    isRoot ? obj.address.projectId : undefined,
  )

  const allSubs = Object.entries(propConfig.props).filter(
    ([, conf]) => !conf.hidden,
  )
  const compositeSubs = allSubs.filter(([_, conf]) =>
    isPropConfigComposite(conf),
  )
  const nonCompositeSubs = allSubs.filter(
    ([_, conf]) => !isPropConfigComposite(conf),
  )

  const isCollapsedAtom = useMemo(() => {
    if (isRoot) return undefined
    const existing = collapsedMap.get(pointerToProp)
    if (existing) return existing
    const atom = new Atom(isVector)
    collapsedMap.set(pointerToProp, atom)
    return atom
  }, [pointerToProp, isRoot, isVector])

  const isCollapsed = usePrism(() => {
    return isCollapsedAtom ? val(isCollapsedAtom.pointer) : false
  }, [isCollapsedAtom])

  const renderSub = ([key, config]: (typeof allSubs)[number]) => (
    <DeterminePropEditorForDetail
      key={key}
      propConfig={config}
      pointerToProp={(pointerToProp as $FixMe)[key] as Pointer<$FixMe>}
      obj={obj}
      visualIndentation={visualIndentation + 1}
      vectorLabel={isVector ? label : undefined}
    />
  )
  const renderSharedSection = (section: InspectorSection) =>
    SharedInspector && (
      <SharedInspector
        section={section}
        object={obj.publicApi}
        nativePath={false}
      />
    )
  const renderSection = (
    title: string,
    entries: typeof allSubs,
    extra: React.ReactNode,
  ) =>
    entries.length > 0 && (
      <PropertyPanelSection title={title} defaultOpen>
        {entries.map(renderSub)}
        {extra}
      </PropertyPanelSection>
    )
  const ordered = [...nonCompositeSubs, ...compositeSubs]
  const transform = isRoot
    ? compositeSubs.filter(
        ([key, config]) =>
          transformKeys.includes(key) &&
          config.type === 'compound' &&
          isVectorProp(config),
      )
    : []
  const hasCameraSensor =
    isRoot && nonCompositeSubs.some(([key]) => key === 'sensorFit')
  const sensorFit = usePrism(
    () =>
      hasCameraSensor ? val((pointerToProp as $FixMe).sensorFit) : undefined,
    [pointerToProp, hasCameraSensor],
  )
  const selectOrdered = (keys: string[]) =>
    keys.flatMap((key) => nonCompositeSubs.filter(([name]) => name === key))
  const lens =
    isRoot && nonCompositeSubs.some(([key]) => key === 'fov')
      ? selectOrdered(lensKeys)
      : []
  const sensor = hasCameraSensor ? selectOrdered(sensorKeys) : []
  const constraints = hasCameraSensor ? selectOrdered(cameraConstraintKeys) : []
  const hasPathControls =
    hasCameraSensor && constraints.some(([key]) => key === 'pathProgressMode')
  const visibleConstraints = usePrism(() => {
    if (!hasPathControls) return cameraConstraintKeys
    const camera = pointerToProp as $FixMe
    if (!val(camera.pathKey)) return ['aimTarget', 'pathKey']
    const independent = val(camera.pathProgressMode) === 'independent'
    const followsTangent = val(camera.pathOrient) && !val(camera.aimTarget)
    return cameraConstraintKeys.filter((key) => {
      if (key === 'pathProgress') return independent
      if (key === 'pathTilt') return followsTangent
      return true
    })
  }, [pointerToProp, hasPathControls])
  const characterPath = isRoot
    ? ordered.filter(([key]) => key.startsWith('characterPath'))
    : []
  const grouped = new Set([
    ...characterPath,
    ...transform,
    ...lens,
    ...sensor,
    ...constraints,
  ])
  const other = ordered.filter((entry) => !grouped.has(entry))
  const visibleLens =
    hasCameraSensor && sensorFit !== 'FOV'
      ? lens.filter(([key]) => key !== 'fov')
      : lens

  return (
    <Container data-section={visualIndentation === 2 && !isVector}>
      {isCollapsedAtom && (
        <CompoundPropHeader
          pointerToProp={pointerToProp}
          obj={obj}
          propConfig={propConfig}
          visualIndentation={visualIndentation}
          label={label}
          isVector={isVector}
          isCollapsed={isCollapsed}
          onToggle={() => isCollapsedAtom.set(!isCollapsedAtom.get())}
        />
      )}
      {isVector && isCollapsed && (
        <InputContainer>
          {[...allSubs].map(([subPropKey, subPropConfig]) => {
            return (
              <VectorComponentEditor
                key={'prop-' + subPropKey}
                axis={subPropKey}
                vectorLabel={label}
                // @ts-ignore
                propConfig={subPropConfig}
                pointerToProp={
                  (pointerToProp as $FixMe)[subPropKey] as Pointer<$FixMe>
                }
                obj={obj}
              />
            )
          })}
        </InputContainer>
      )}

      {!isCollapsed && (
        <PropertyList
          data-root={isRoot}
          style={{'--depth': visualIndentation} as React.CSSProperties}
        >
          {renderSection(
            t('workspace.transform'),
            transform,
            renderSharedSection('transform'),
          )}
          {characterPath.length > 0 && (
            <PropertyPanelSection title={t('workspace.motionPath')} defaultOpen>
              {characterPath.map(renderSub)}
            </PropertyPanelSection>
          )}
          {isRoot && section && section.layout === 'sections' && (
            <section.Editor />
          )}
          {isRoot && section && section.layout !== 'sections' && (
            <PropertyPanelSection title={section.title()} defaultOpen>
              <section.Editor />
            </PropertyPanelSection>
          )}
          {renderSharedSection('material')}
          {renderSection(
            t('workspace.lens'),
            SharedInspector ? lens : visibleLens,
            null,
          )}
          {renderSection(t('workspace.cameraSensor'), sensor, null)}
          {renderSection(
            t('workspace.cameraConstraints'),
            constraints.filter(([key]) => visibleConstraints.includes(key)),
            SharedInspector &&
              constraints.some(
                ([key]) => !visibleConstraints.includes(key),
              ) && (
                <details data-path-presets="">
                  <summary>{t('shared.pathDefaults')}</summary>
                  {constraints
                    .filter(([key]) => !visibleConstraints.includes(key))
                    .map(renderSub)}
                </details>
              ),
          )}
          {other.map((entry) => (
            <React.Fragment key={entry[0]}>
              {renderSub(entry)}
              {entry[0] === 'parent' && renderSharedSection('parent')}
            </React.Fragment>
          ))}
        </PropertyList>
      )}
    </Container>
  )
}

export default React.memo(DetailCompoundPropEditor)
