import type {Pointer} from '@dreamerbird/dataverse'
import {useVal} from '@dreamerbird/react'
import {useT} from '@dreamerbird/workbench/i18n'
import type {ContextMenuItem} from '@dreamerbird/workbench/uiComponents/chordial/chordialInternals'
import ChevronDown from '@dreamerbird/workbench/uiComponents/icons/ChevronDown'
import useMenu from '@dreamerbird/workbench/uiComponents/simpleContextMenu/useMenu'
import React from 'react'
import {VscEye, VscGraphLine, VscListTree, VscRecordKeys} from 'react-icons/vsc'
import styled from 'styled-components'
import type {SequenceEditorPanelLayout} from './layout/layout'
import {attachTimelineLayout, timelineControls} from './timelineControls'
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

export default function TimelineMenus({
  layoutP,
}: {
  layoutP: Pointer<SequenceEditorPanelLayout>
}) {
  const t = useT()
  const sheet = useVal(layoutP.sheet)
  React.useLayoutEffect(
    () => attachTimelineLayout(sheet, layoutP),
    [sheet, layoutP],
  )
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
    return (['timeline', 'keyframes', 'curves'] as const).map((choice) => ({
      type: 'normal',
      label: labels[choice],
      selection: {type: 'radio', checked: choice === mode},
      enabled: choice !== 'curves' || timelineControls(sheet).canShowCurves(),
      callback: () => {
        timelineControls(sheet).setMode(choice)
      },
    }))
  }

  function viewItems(): ContextMenuItem[] {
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
        enabled: timelineControls(sheet).canFrameAll(),
        callback: () => timelineControls(sheet).frame('all'),
      },
      {
        type: 'normal',
        label: t('workspace.timeline.frameRange'),
        callback: () => timelineControls(sheet).frame('scene'),
      },
      {
        type: 'normal',
        label: t('workspace.timeline.center'),
        callback: () => timelineControls(sheet).frame('playhead'),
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
