import type {IRange} from '@dreamerbird/core/types/public'
import {val, type Pointer} from '@dreamerbird/dataverse'
import {__private} from '@dreamerbird/core'
import {useVal} from '@dreamerbird/react'
import getStudio from '@dreamerbird/studio/getStudio'
import {useT} from '@dreamerbird/studio/i18n'
import type {ContextMenuItem} from '@dreamerbird/studio/uiComponents/chordial/chordialInternals'
import ChevronDown from '@dreamerbird/studio/uiComponents/icons/ChevronDown'
import useMenu from '@dreamerbird/studio/uiComponents/simpleContextMenu/useMenu'
import React from 'react'
import {VscEye, VscGraphLine, VscListTree, VscRecordKeys} from 'react-icons/vsc'
import styled from 'styled-components'
import type {SequenceEditorPanelLayout} from './layout/layout'
import {propertyTracks, type SequenceEditorTree} from './layout/tree'
import {timelineView} from './timelineView'

const MenuButton = styled.button`
  display: inline-flex;
  align-items: center;
  gap: 2px;
  height: 28px;
  padding: 0 5px;
  border: 0;
  border-radius: 3px;
  background: transparent;
  color: inherit;
  font: inherit;
  cursor: pointer;
  &:hover,
  &[aria-expanded='true'] {
    background: var(--theatre-ui-hover, #ffffff14);
    color: var(--theatre-text-primary);
  }
  > svg:first-child {
    display: none;
  }
  @media (max-width: 600px) {
    padding: 0 4px;
    > svg:first-child {
      display: block;
    }
    > span,
    > svg:last-child {
      display: none;
    }
  }
`

function Menu({
  label,
  icon,
  items,
}: {
  label: string
  icon: React.ReactNode
  items: () => ContextMenuItem[]
}) {
  const [node, open, close, expanded] = useMenu({
    items,
    closeOnPointerLeave: false,
  })
  return (
    <>
      <MenuButton
        type="button"
        aria-label={label}
        title={label}
        aria-haspopup="menu"
        aria-expanded={expanded}
        onClick={(event) => {
          if (expanded) return close()
          const rect = event.currentTarget.getBoundingClientRect()
          open({clientX: rect.left, clientY: rect.bottom})
        }}
      >
        {icon}
        <span>{label}</span>
        <ChevronDown width={12} height={12} />
      </MenuButton>
      {node}
    </>
  )
}

function keyframeRange(tree: SequenceEditorTree): IRange | undefined {
  const {projectId, sheetId} = tree.sheet.address
  const tracks = val(
    getStudio().atomP.historic.coreByProject[projectId].sheetsById[sheetId]
      .sequence.tracksByObject,
  )
  let first = Infinity
  let last = -Infinity
  for (const {sheetObject, trackId} of propertyTracks(tree)) {
    const track = tracks?.[sheetObject.address.objectKey]?.trackData[trackId]
    if (!track) continue
    const frames = __private.keyframeUtils.getSortedKeyframesCached(
      track.keyframes,
    )
    if (!frames.length) continue
    first = Math.min(first, frames[0].position)
    last = Math.max(last, frames[frames.length - 1].position)
  }
  if (first === Infinity) return
  const padding = first === last ? 0.5 : (last - first) * 0.08
  return [first - padding, last + padding]
}

export default function TimelineMenus({
  layoutP,
}: {
  layoutP: Pointer<SequenceEditorPanelLayout>
}) {
  const t = useT()
  const sheet = useVal(layoutP.sheet)
  const view = timelineView(sheet)
  const keyframesOnly = useVal(view.pointer.keyframesOnly)
  const curvesOpen = useVal(layoutP.graphEditorDims.isOpen)
  const mode = curvesOpen ? 'curves' : keyframesOnly ? 'keyframes' : 'timeline'
  const labels = {
    timeline: t('workspace.timeline'),
    keyframes: t('workspace.timeline.keyframes'),
    curves: t('workspace.timeline.curves'),
  }

  function editorItems(): ContextMenuItem[] {
    const hasCurves = val(layoutP.graphEditorDims.isAvailable)
    const track = hasCurves
      ? undefined
      : propertyTracks(val(layoutP.tree)).find(
          (row) => row.propConf.type === 'number',
        )
    return (['timeline', 'keyframes', 'curves'] as const).map((choice) => ({
      type: 'normal',
      label: labels[choice],
      selection: {type: 'radio', checked: choice === mode},
      enabled: choice !== 'curves' || hasCurves || !!track,
      callback: () => {
        view.setByPointer(view.pointer.keyframesOnly, choice !== 'timeline')
        const isOpen = choice === 'curves'
        const savedOpen = val(
          getStudio().atomP.historic.panels.sequenceEditor.graphEditor.isOpen,
        )
        if (isOpen ? curvesOpen : !savedOpen) return
        getStudio().transaction(({stateEditors}) => {
          if (isOpen && track) {
            stateEditors.studio.historic.projects.stateByProjectId.stateBySheetId.sequenceEditor.addPropToGraphEditor(
              {
                ...track.sheetObject.address,
                pathToProp: track.pathToProp,
              },
            )
          }
          stateEditors.studio.historic.panels.sequenceEditor.graphEditor.setIsOpen(
            {isOpen},
          )
        })
      },
    }))
  }

  function viewItems(): ContextMenuItem[] {
    const {setRange, width} = val(layoutP.clippedSpace)
    const leftPadding = val(layoutP.scaledSpace.leftPadding)
    const frames = keyframeRange(val(layoutP.tree))
    const toggle = (
      key: 'useTimecode' | 'showMarkers' | 'onlySelected',
    ): ContextMenuItem => ({
      type: 'normal',
      label: t(`workspace.timeline.${key}`),
      selection: {type: 'checkbox', checked: view.get()[key]},
      callback: () =>
        view.reduceByPointer(view.pointer[key], (enabled) => !enabled),
    })
    return [
      {
        type: 'normal',
        label: t('workspace.timeline.frameAll'),
        enabled: !!frames,
        callback: () => frames && setRange(frames),
      },
      {
        type: 'normal',
        label: t('workspace.timeline.frameRange'),
        callback: () =>
          setRange([
            0,
            (sheet.getSequence().length * width) /
              Math.max(1, width - 2 * leftPadding),
          ]),
      },
      {
        type: 'normal',
        label: t('workspace.timeline.center'),
        callback: () => {
          const [start, end] = val(layoutP.clippedSpace.range)
          const half = (end - start) / 2
          const position =
            sheet.getSequence().position +
            (leftPadding * (end - start)) / Math.max(1, width)
          setRange([position - half, position + half])
        },
      },
      {type: 'separator'},
      toggle('useTimecode'),
      toggle('showMarkers'),
      toggle('onlySelected'),
    ]
  }

  return (
    <>
      <Menu
        label={labels[mode]}
        icon={
          mode === 'timeline' ? (
            <VscListTree />
          ) : mode === 'curves' ? (
            <VscGraphLine />
          ) : (
            <VscRecordKeys />
          )
        }
        items={editorItems}
      />
      <Menu
        label={t('workspace.timeline.view')}
        icon={<VscEye />}
        items={viewItems}
      />
    </>
  )
}
