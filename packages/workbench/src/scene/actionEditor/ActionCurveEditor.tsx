import React, {useRef, useState} from 'react'
import type {ProjectId} from '@dreamerbird/core'
import {useT} from '@dreamerbird/workbench/i18n'
import {
  CurveEditor,
  EasingPopover,
  handlesFromCssCubicBezierArgs,
  usePopover,
} from '../../runtime'
import {Button} from '../ui/controls'
import {
  defaultActionHandles,
  type ActionEditorKey,
  type ActionEditorKeyRef,
} from './keys'
import type {ActionEditorSession} from './session'

type Curve = Pick<ActionEditorKey, 'interpolation' | 'handles'>
type Props = {
  session: ActionEditorSession
  projectId: ProjectId
  selected: ActionEditorKeyRef
  value: ActionEditorKey
}

function readCurve(text: string | null): Curve | null {
  // The shared editor represents its Hold preset with non-finite handles.
  if (text === '0, 0, Infinity, Infinity') return {interpolation: 'hold'}
  const handles = handlesFromCssCubicBezierArgs(text)
  if (!handles) return null
  return handles[0] === handles[1] && handles[2] === handles[3]
    ? {interpolation: 'linear'}
    : {interpolation: 'bezier', handles}
}

function CurveDraft({
  session,
  projectId,
  selected,
  value,
  canEdit,
  close,
}: Props & {
  canEdit: () => boolean
  close: (reason: string) => void
}) {
  const [display, setDisplay] = useState<Curve>(value)
  return (
    <CurveEditor
      projectId={projectId}
      canEdit={canEdit}
      easing={
        display.interpolation === 'bezier'
          ? [...(display.handles ?? defaultActionHandles)]
          : [0.5, 0.5, 0.5, 0.5]
      }
      hold={display.interpolation === 'hold'}
      onCancel={() => {}}
      onRequestClose={close}
      onEdit={(text, hovering) => {
        const next = readCurve(text)
        if (!hovering && next?.interpolation && canEdit())
          session.setInterpolation(selected, next.interpolation, next.handles)
        setDisplay(next ?? value)
      }}
    />
  )
}

export function ActionCurveEditor(props: Props) {
  const t = useT()
  const trigger = useRef<HTMLButtonElement>(null)
  const popover = usePopover(
    {debugName: 'ActionKeyCurve'},
    (canEdit) => (
      <EasingPopover showPopoverEdgeTriangle={false}>
        <CurveDraft
          {...props}
          canEdit={canEdit}
          close={(reason) => {
            popover.close(reason)
            trigger.current?.focus({preventScroll: true})
          }}
        />
      </EasingPopover>
    ),
    props.projectId,
  )
  return (
    <>
      <Button
        type="button"
        ref={trigger}
        aria-expanded={popover.isOpen}
        onClick={(event) => popover.toggle(event, event.currentTarget)}
      >
        {t('pg.actionEditor.editCurve')}
      </Button>
      {popover.node}
    </>
  )
}
