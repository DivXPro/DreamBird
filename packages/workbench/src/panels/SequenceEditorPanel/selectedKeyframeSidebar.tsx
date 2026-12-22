import type Sheet from '@dreamerbird/core/sheets/Sheet'
import type {BasicKeyframe} from '@dreamerbird/core/types/public'
import {Atom, type Pointer, val} from '@dreamerbird/dataverse'
import {usePrism, useVal} from '@dreamerbird/react'
import getWorkbench from '@dreamerbird/workbench/getWorkbench'
import {usePropLabel, useT} from '@dreamerbird/workbench/i18n'
import {
  isProjectReadOnly,
  useProjectReadOnly,
} from '@dreamerbird/workbench/projectUserEditing'
import BasicNumberInput from '@dreamerbird/workbench/uiComponents/form/BasicNumberInput'
import React, {useLayoutEffect, useState} from 'react'
import {DeterminePropEditorForKeyframeTree} from './DopeSheet/Right/BasicKeyframedTrack/KeyframeEditor/DeterminePropEditorForSingleKeyframe'
import {captureTargets} from './DopeSheet/Right/BasicKeyframedTrack/KeyframeEditor/sharedKeyframe'
import {captureSharedSelection} from './DopeSheet/Right/sharedSelection'
import type {SequenceEditorPanelLayout} from './layout/layout'
import {
  propertyTracks,
  type SequenceEditorTree_PrimitiveProp,
} from './layout/tree'

const handleLabels = [
  'shared.timeline.keyIncomingX',
  'shared.timeline.keyIncomingY',
  'shared.timeline.keyOutgoingX',
  'shared.timeline.keyOutgoingY',
] as const
const handleXRange: [number, number] = [0, 1]

const sheetLayouts = new WeakMap<
  Sheet,
  Atom<Pointer<SequenceEditorPanelLayout> | undefined>
>()

function registeredLayout(sheet: Sheet) {
  const existing = sheetLayouts.get(sheet)
  if (existing) return existing
  const layout = new Atom<Pointer<SequenceEditorPanelLayout> | undefined>(
    undefined,
  )
  sheetLayouts.set(sheet, layout)
  return layout
}

export function hasSelectedKeyframes(sheet: Sheet) {
  const layoutP = val(registeredLayout(sheet).pointer)
  return !!layoutP && !!selectedFrames(layoutP, sheet).frames.length
}

function tracksOf(sheet: Sheet) {
  const {projectId, sheetId} = sheet.address
  return getWorkbench().atomP.historic.coreByProject[projectId].sheetsById[
    sheetId
  ].sequence.tracksByObject
}

function selectedFrames(
  layoutP: Pointer<SequenceEditorPanelLayout>,
  sheet: Sheet,
) {
  const selectionAtom = val(layoutP.selectionAtom)
  const {current, marquee} = val(selectionAtom.pointer)
  const selected = marquee ? marquee.previous : current
  if (!selected) return {frames: []}
  const tracks = tracksOf(sheet)
  const frames = propertyTracks(val(layoutP.tree)).flatMap((leaf) => {
    const {objectKey} = leaf.sheetObject.address
    const selection = selected.byObjectKey[objectKey]?.byTrackId[leaf.trackId]
    if (!selection) return []
    const found = val(tracks[objectKey].trackData[leaf.trackId].keyframes.byId)
    return Object.keys(selection.byKeyframeId)
      .flatMap((id) => {
        const keyframe = found?.[id]
        return keyframe ? [{leaf, keyframe}] : []
      })
      .sort((a, b) => a.keyframe.position - b.keyframe.position)
  })
  return {selected, frames}
}

export default function SelectedKeyframeSidebar({
  layoutP,
}: {
  layoutP: Pointer<SequenceEditorPanelLayout>
}) {
  const t = useT()
  const sheet = useVal(layoutP.sheet)
  const readOnly = useProjectReadOnly(sheet.address.projectId)
  useLayoutEffect(() => {
    const layout = registeredLayout(sheet)
    layout.set(layoutP)
    return () => {
      if (layout.get() === layoutP) layout.set(undefined)
    }
  }, [sheet, layoutP])
  const {frames, selected} = usePrism(
    () => selectedFrames(layoutP, sheet),
    [layoutP, sheet],
  )

  const first = frames[0]?.leaf
  const label = usePropLabel(first?.propConf.label)
  if (!first || !selected) return null

  const layout = val(layoutP)
  const shared = readOnly ? captureSharedSelection(layout, selected) : undefined
  const singleTrack = frames.every(({leaf}) => leaf === first)
  const title = singleTrack
    ? `${first.sheetObject.address.objectKey} · ${
        label ?? first.pathToProp.join('.')
      }`
    : t('shared.timeline.selectedKeys')
  return (
    <aside
      aria-label={title}
      className="timeline-keyframe-sidebar"
      data-selected-keyframes
    >
      <strong>{title}</strong>
      {frames.map(({leaf, keyframe}) => (
        <SelectedKeyframe
          key={JSON.stringify([
            leaf.sheetObject.address.objectKey,
            leaf.trackId,
            keyframe.id,
          ])}
          showTrack={!singleTrack}
          leaf={leaf}
          keyframe={keyframe}
          sheet={sheet}
          layoutP={layoutP}
        />
      ))}
      <button
        type="button"
        disabled={readOnly && !shared}
        onClick={() => {
          if (layout.selectionAtom.get().current !== selected) return
          if (isProjectReadOnly(sheet.address.projectId)) {
            void shared?.remove()
          } else {
            selected.delete()
            layout.selectionAtom.set({current: undefined})
          }
        }}
      >
        {t('shared.timeline.deleteSelectedKeys')}
      </button>
    </aside>
  )
}

function SelectedKeyframe({
  showTrack,
  leaf,
  keyframe,
  sheet,
  layoutP,
}: {
  showTrack: boolean
  leaf: SequenceEditorTree_PrimitiveProp
  keyframe: BasicKeyframe
  sheet: Sheet
  layoutP: Pointer<SequenceEditorPanelLayout>
}) {
  const t = useT()
  const label = usePropLabel(leaf.propConf.label)
  const {projectId, objectKey} = leaf.sheetObject.address
  const readOnly = useProjectReadOnly(projectId)
  const sequence = sheet.getSequence()
  const batch = readOnly ? captureTargets([{leaf, keyframe}], true) : undefined
  const positionRange: [number, number] = [0, sequence.length]

  function currentFrames() {
    return val(
      tracksOf(sheet)[objectKey].trackData[leaf.trackId].keyframes.byId,
    )
  }

  function canEdit() {
    const selection = val(layoutP.selectionAtom).get().current
    return (
      !!selection?.byObjectKey[objectKey]?.byTrackId[leaf.trackId]
        ?.byKeyframeId[keyframe.id] &&
      currentFrames()?.[keyframe.id] === keyframe &&
      readOnly === isProjectReadOnly(projectId) &&
      (!readOnly || (!!batch?.ready() && batch.api.revision() === batch.base))
    )
  }

  function save(
    change:
      | Pick<BasicKeyframe, 'position'>
      | {
          type: NonNullable<BasicKeyframe['type']>
          handles: BasicKeyframe['handles']
        },
  ) {
    if (!canEdit()) return
    if (batch) {
      const {object, operation, property, id} = batch.entries[0]
      const args =
        'position' in change
          ? ['move_key', property, id, change.position]
          : ['curve', property, id, change.type, change.handles]
      void batch.api.submit([{object, operation, args}], batch.base)
      return
    }

    getWorkbench().transaction(({stateEditors}) => {
      stateEditors.coreByProject.historic.sheetsById.sequence.replaceKeyframes({
        ...leaf.sheetObject.address,
        trackId: leaf.trackId,
        keyframes: [{...keyframe, ...change}],
        snappingFunction: (position) => position,
      })
    })
  }

  function validTime(time: number) {
    return (
      Number.isFinite(time) &&
      time >= 0 &&
      time <= sequence.length &&
      !Object.values(currentFrames() ?? {}).some(
        (other) =>
          other &&
          other.id !== keyframe.id &&
          other.position === sequence.closestGridPosition(time),
      )
    )
  }

  const type = keyframe.type ?? 'bezier'
  const timeLabel = t('shared.timeline.keyTime')
  const interpolationLabel = t('shared.timeline.keyInterpolation')
  const disabled = !canEdit()

  return (
    <div
      className="timeline-keyframe-sidebar__frame"
      data-selected-keyframe={keyframe.id}
    >
      {showTrack && (
        <span>
          {objectKey} · {label ?? leaf.pathToProp.join('.')}
        </span>
      )}
      <DeterminePropEditorForKeyframeTree
        type="primitiveProp"
        keyframe={keyframe}
        pathToProp={leaf.pathToProp}
        propConfig={leaf.propConf}
        sheetObject={leaf.sheetObject}
        trackId={leaf.trackId}
        indent={0}
      />
      <div className="timeline-keyframe-sidebar__fields">
        <label>
          {timeLabel}
          <KeyframeNumber
            label={timeLabel}
            value={keyframe.position}
            range={positionRange}
            valid={validTime}
            disabled={disabled}
            step={1 / sequence.subUnitsPerUnit}
            canEdit={canEdit}
            save={(time) => {
              const position = sequence.closestGridPosition(time)
              if (
                validTime(time) &&
                validTime(position) &&
                position !== keyframe.position
              )
                save({position})
            }}
          />
        </label>
        <label>
          {interpolationLabel}
          <select
            aria-label={interpolationLabel}
            disabled={disabled}
            value={type}
            onChange={(event) => {
              const type =
                event.currentTarget.value === 'hold' ? 'hold' : 'bezier'
              save({type, handles: keyframe.handles})
            }}
          >
            <option value="bezier">{t('shared.timeline.keyBezier')}</option>
            <option value="hold">{t('shared.timeline.keyHold')}</option>
          </select>
        </label>
        {handleLabels.map((name, index) => {
          const label = t(name)
          return (
            <label key={name}>
              {label}
              <KeyframeNumber
                label={label}
                value={keyframe.handles[index]}
                range={index % 2 === 0 ? handleXRange : undefined}
                valid={Number.isFinite}
                disabled={disabled || type === 'hold'}
                step={0.01}
                canEdit={canEdit}
                save={(value) => {
                  const handles: BasicKeyframe['handles'] = [
                    ...keyframe.handles,
                  ]
                  if (value === handles[index]) return
                  handles[index] = value
                  save({type, handles})
                }}
              />
            </label>
          )
        })}
      </div>
    </div>
  )
}

function KeyframeNumber({
  label,
  value,
  range,
  valid,
  disabled,
  step,
  canEdit,
  save,
}: {
  label: string
  value: number
  range: [number, number] | undefined
  valid: (value: number) => boolean
  disabled: boolean
  step: number
  canEdit: () => boolean
  save: (value: number) => void
}) {
  const [preview, setPreview] = useState<number>()
  return (
    <BasicNumberInput
      aria-label={label}
      value={preview ?? value}
      range={range}
      isValid={valid}
      disabled={disabled}
      nudge={({deltaX}) => deltaX * step}
      beginNumericEdit={() => canEdit}
      temporarilySetValue={setPreview}
      discardTemporaryValue={() => setPreview(undefined)}
      permanentlySetValue={(value) => {
        setPreview(undefined)
        if (valid(value)) save(value)
      }}
    />
  )
}
