import React, {useLayoutEffect, useRef} from 'react'
import {getWorkbenchSync, type IScrub, type ProjectId} from '@dreamerbird/core'
import {useT} from '@dreamerbird/workbench/i18n'
import {
  CurveEditor,
  EasingPopover,
  PLAYBACK_PRESETS,
  handlesFromCssCubicBezierArgs,
  usePopover,
} from '../../runtime'
import {Button} from '../ui/controls'
import {
  isPlaybackCurve,
  playbackCurvePath,
  type PlaybackCurve,
} from './playbackCurve'

const linear: PlaybackCurve = [0.25, 0.25, 0.75, 0.75]

type PlaybackProps = {
  projectId: ProjectId
  value?: PlaybackCurve
  submit?: (curve: PlaybackCurve | undefined) => void
  onChange: (curve: PlaybackCurve | undefined, preview: IScrub) => void
}

function PlaybackSession({
  projectId,
  value,
  submit,
  onChange,
  canEdit,
  close,
}: PlaybackProps & {
  canEdit: () => boolean
  close: (reason: string) => void
}) {
  // Every preview is relative to the strip as it was when the popover opened.
  const original = useRef({value, onChange, submit}).current
  const pending = useRef<null | {curve?: PlaybackCurve}>(null)
  const transaction = useRef<IScrub | null>(null)
  const lastEdit = useRef<string | null>(null)
  const hovering = useRef(false)

  function cancel() {
    pending.current = null
    transaction.current?.discard()
    transaction.current = null
    hovering.current = false
    lastEdit.current = null
  }

  function apply(text: string | null, preview: boolean) {
    pending.current = null
    transaction.current?.discard()
    transaction.current = null
    hovering.current = preview
    if (!preview) lastEdit.current = text
    if (!canEdit() || !text) return
    const handles = handlesFromCssCubicBezierArgs(text)
    if (!isPlaybackCurve(handles)) return
    const [x1, y1, x2, y2] = handles
    const next = x1 === y1 && x2 === y2 ? undefined : handles
    if (
      next ? next.every((n, i) => n === original.value?.[i]) : !original.value
    )
      return
    if (original.submit) {
      if (!preview) pending.current = {curve: next}
      return
    }
    const scrub = getWorkbenchSync()?.scrub()
    if (!scrub) return
    original.onChange(next, scrub)
    transaction.current = scrub
  }

  useLayoutEffect(
    () => () => {
      if (!canEdit()) return cancel()
      if (hovering.current) apply(lastEdit.current, false)
      if (pending.current) original.submit?.(pending.current.curve)
      transaction.current?.commit()
      transaction.current = null
    },
    [],
  )

  return (
    <CurveEditor
      projectId={projectId}
      easing={value ?? linear}
      bounded
      canEdit={canEdit}
      onEdit={apply}
      onCancel={cancel}
      onRequestClose={close}
    />
  )
}

export function PlaybackCurveEditor({
  projectId,
  value,
  disabled,
  synchronized,
  submit,
  onChange,
}: PlaybackProps & {
  disabled: boolean
  synchronized: boolean
}) {
  const t = useT()
  const trigger = useRef<HTMLButtonElement>(null)
  const curve = value ?? linear
  const preset = PLAYBACK_PRESETS.find(
    (item) =>
      handlesFromCssCubicBezierArgs(item.value)?.every(
        (v, i) => curve[i] === v,
      ),
  )
  const names: Record<string, string> = {
    linear: t('pg.characterPath.linear'),
    'In Out': t('pg.strips.easeInOut'),
    'Ease In': t('pg.strips.easeIn'),
    'Ease Out': t('pg.strips.easeOut'),
  }
  const label = preset
    ? names[preset.label] ?? preset.label
    : t('pg.strips.custom')
  const popover = usePopover(
    {debugName: 'PlaybackCurve'},
    (canEdit) => (
      <EasingPopover showPopoverEdgeTriangle={false}>
        <PlaybackSession
          projectId={projectId}
          value={value}
          submit={submit}
          onChange={onChange}
          canEdit={canEdit}
          close={(reason) => {
            popover.close(reason)
            trigger.current?.focus({preventScroll: true})
          }}
        />
      </EasingPopover>
    ),
    submit ? undefined : projectId,
  )
  return (
    <div className="cs-playback">
      <span>{t('pg.strips.playbackCurve')}</span>
      <Button
        ref={trigger}
        className="cs-playback-toggle"
        disabled={disabled}
        aria-label={t('pg.strips.playbackCurve')}
        aria-expanded={popover.isOpen}
        title={t('pg.strips.curveHelp')}
        onClick={(event) => popover.toggle(event, event.currentTarget)}
      >
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
          <path d={playbackCurvePath(curve)} />
        </svg>
        <span>{label}</span>
      </Button>
      {!disabled && popover.node}
      {synchronized && <div className="hint">{t('pg.strips.curveSync')}</div>}
    </div>
  )
}
