import {ActionCurveEditor} from './ActionCurveEditor'
import {Button, Input} from '../ui/controls'
import {Select, SelectItem} from '../ui/select'
import {
  ArrowCounterClockwise,
  ArrowClockwise,
  SkipBack,
  SkipForward,
  CaretLeft,
  CaretRight,
  PersonSimple,
  TreeStructure,
  FilmStrip,
  Check,
} from '@phosphor-icons/react'
import {useT} from '@dreamerbird/workbench/i18n'
import React, {useEffect, useRef, useState, useSyncExternalStore} from 'react'
import {Euler, Quaternion} from 'three'
import {
  channelId,
  sameKeyTime,
  type ActionEditorChannelRef,
  type ActionEditorKey,
  type ActionEditorKeyRef,
  type ActionEditorQuaternion,
  type ActionEditorXYZ,
} from './keys'
import {channelLabel} from './labels'
import {
  hasActionEditorPreview,
  type ActionEditorScope,
  type ActionEditorSession,
} from './session'

export type ActionEditorProps = {
  session: ActionEditorSession
  className?: string
  onRequestBoneGizmo?: () => void
  poseEditing?: boolean
  locked?: boolean
  viewportControls?: {record: () => void; cancel: () => void}
}

const seconds = (timeMs: number) => String(Number((timeMs / 1000).toFixed(9)))

const timeValue = (timeMs: number, fps?: number) =>
  fps ? Number(((timeMs * fps) / 1000).toFixed(4)) : Number(seconds(timeMs))

function timeInMilliseconds(value: number, session: ActionEditorSession) {
  const {durationMs, framesPerSecond} = session
  const time = (value * 1000) / (framesPerSecond || 1)
  if (value === timeValue(durationMs, framesPerSecond))
    return framesPerSecond && Number.isInteger(value)
      ? Math.min(time, durationMs)
      : durationMs
  return time
}

const position = (timeMs: number, durationMs: number) =>
  ({'--ae-time': `${(100 * timeMs) / durationMs}%`}) as React.CSSProperties

function targets(
  session: ActionEditorSession,
  selectedBone: string | null,
): ActionEditorChannelRef[] {
  const bones = session
    .getSnapshot()
    .channels.flatMap((channel) =>
      channel.kind === 'bone' ? [channel.boneName] : [],
    )
  if (selectedBone && !bones.includes(selectedBone)) bones.push(selectedBone)
  return [
    ...session.objectChannels.map((kind) => ({kind})),
    ...bones.map((boneName) => ({kind: 'bone' as const, boneName})),
  ]
}

function duplicateTime(
  session: ActionEditorSession,
  ref: ActionEditorKeyRef,
  timeMs: number,
) {
  const step = session.framesPerSecond
    ? 1000 / session.framesPerSecond
    : Math.min(session.durationMs, 1000 / 30)
  const keys = session.getChannel(ref)?.keys ?? []
  const occupied = new Set(
    keys.flatMap((key) => {
      const frame = Math.round((key.timeMs - timeMs) / step)
      return sameKeyTime(timeMs + frame * step, key.timeMs) ? [frame] : []
    }),
  )
  for (const direction of [1, -1]) {
    for (let i = 1; i <= keys.length; i++) {
      const candidate = timeMs + direction * i * step
      if (candidate < 0 || candidate > session.durationMs) break
      if (!occupied.has(direction * i)) return candidate
    }
  }
  return timeMs
}

function keyShortcut(
  event: React.KeyboardEvent,
  session: ActionEditorSession,
  active?: ActionEditorChannelRef,
) {
  const target = event.target as HTMLElement
  if (
    event.nativeEvent.isComposing ||
    event.altKey ||
    target.closest(
      'input,select,textarea,[contenteditable=true],[role=combobox],[data-curve-editor]',
    )
  )
    return
  const {selectedKey, localTimeMs} = session.getSnapshot()
  const key = event.key.toLowerCase()
  if (event.ctrlKey || event.metaKey) {
    if (key === 'z') event.shiftKey ? session.redo() : session.undo()
    else if (key === 'y') session.redo()
    else return
  } else if (key === 'arrowup' || key === 'arrowdown')
    session.navigateKey(key === 'arrowup' ? -1 : 1, active)
  else if (key === 'i' && active) session.recordKey(active)
  else if (
    (key === 'delete' || key === 'backspace' || key === 'x') &&
    selectedKey
  )
    session.deleteKey(selectedKey)
  else if (key === 'd' && event.shiftKey && selectedKey)
    session.duplicateKey(
      selectedKey,
      duplicateTime(session, selectedKey, localTimeMs),
    )
  else if (key === 'escape' && selectedKey) session.seek(localTimeMs)
  else return
  event.preventDefault()
  event.stopPropagation()
}

export function ActionEditorTimeline({
  session,
  className,
  locked,
  poseEditing,
}: ActionEditorProps) {
  const t = useT()
  const snapshot = useSyncExternalStore(session.subscribe, session.getSnapshot)
  const [activeRow, setActiveRow] = useState<string>()
  const [drag, setDrag] = useState<{row: string; id: string; timeMs: number}>()
  const [moveError, setMoveError] = useState(false)
  const pointer = useRef<{x: number; id: number; width: number} | null>(null)
  const suppressClick = useRef(false)
  useEffect(() => {
    if (snapshot.selectedKey) setActiveRow(channelId(snapshot.selectedKey))
  }, [snapshot.selectedKey])
  if (snapshot.status !== 'open') return null
  const {localTimeMs, selectedKey} = snapshot
  const {durationMs, framesPerSecond: fps, sourceInMs, sourceOutMs} = session
  const localTimeLabel = t(
    fps ? 'pg.actionEditor.localFrame' : 'pg.actionEditor.localTime',
  )
  const current = timeValue(localTimeMs, fps)
  const end = timeValue(durationMs, fps)
  const interval = fps ? Math.max(1, Math.round(end / 4)) : end / 4
  // Keep the exact clip endpoint, leaving enough room for its label.
  const ticks = [
    0,
    ...[1, 2, 3]
      .map((i) => i * interval)
      .filter((tick) => tick < end - interval / 2),
    end,
  ]
  const seekFrame = (frame: number) =>
    session.seek(timeInMilliseconds(Math.min(end, Math.max(0, frame)), session))
  const step = (direction: number) =>
    seekFrame(direction > 0 ? Math.floor(current) + 1 : Math.ceil(current) - 1)
  function scrub(timeMs: number) {
    if (!fps) session.seek(timeMs)
    else seekFrame(Math.round((timeMs * fps) / 1000))
  }
  const playhead = (
    <div className="ae-playhead" style={position(localTimeMs, durationMs)} />
  )
  const targetsToShow = poseEditing
    ? snapshot.selectedBone
      ? [{kind: 'bone' as const, boneName: snapshot.selectedBone}]
      : []
    : targets(session, snapshot.selectedBone)
  const active =
    targetsToShow.find(
      (row) =>
        channelId(row) === (selectedKey ? channelId(selectedKey) : activeRow),
    ) ?? targetsToShow[0]
  const poseKeys = new Map<number, number>()
  if (poseEditing) {
    for (const sourceTime of session.sourcePoseKeyTimes)
      poseKeys.set(timeValue(sourceTime, fps), sourceTime)
    for (const channel of snapshot.channels) {
      if (channel.kind !== 'bone') continue
      for (const key of channel.keys)
        poseKeys.set(timeValue(key.timeMs, fps), key.timeMs)
    }
  }
  return (
    <section
      className={['cs-action-panel cs-action-timeline', className]
        .filter(Boolean)
        .join(' ')}
      aria-label={t('pg.actionEditor.timeline')}
      tabIndex={0}
      onKeyDown={(event) => {
        if (locked) return
        if (pointer.current && event.key === 'Escape') {
          pointer.current = null
          suppressClick.current = true
          setDrag(undefined)
          event.preventDefault()
          event.stopPropagation()
        } else if (
          fps &&
          (event.key === 'ArrowLeft' || event.key === 'ArrowRight') &&
          !(event.target as HTMLElement).closest('input')
        ) {
          event.preventDefault()
          event.stopPropagation()
          step(event.key === 'ArrowLeft' ? -1 : 1)
        } else keyShortcut(event, session, active)
      }}
    >
      <header>
        <h2 title={session.name}>
          <FilmStrip size={16} aria-hidden />
          <span>{t('pg.actionEditor.title')}</span>
          {session.name && <strong>{session.name}</strong>}
        </h2>
        <div className="ae-controls">
          <Button
            type="button"
            title={t('pg.actionEditor.undo')}
            aria-label={t('pg.actionEditor.undo')}
            disabled={locked || !snapshot.canUndo}
            onClick={session.undo}
          >
            <ArrowCounterClockwise size={14} aria-hidden />
          </Button>
          <Button
            type="button"
            title={t('pg.actionEditor.redo')}
            aria-label={t('pg.actionEditor.redo')}
            disabled={locked || !snapshot.canRedo}
            onClick={session.redo}
          >
            <ArrowClockwise size={14} aria-hidden />
          </Button>
          <Button
            type="button"
            title={t('pg.actionEditor.previousKey')}
            aria-label={t('pg.actionEditor.previousKey')}
            disabled={locked || !active}
            onClick={() => session.navigateKey(-1, active)}
          >
            <SkipBack size={14} aria-hidden />
          </Button>
          {fps && (
            <Button
              type="button"
              aria-label={t('pg.actionEditor.previousFrame')}
              disabled={locked || current <= 0}
              onClick={() => step(-1)}
            >
              <CaretLeft size={14} aria-hidden />
            </Button>
          )}
          <NumberField
            label={localTimeLabel}
            value={current}
            min={0}
            max={end}
            disabled={locked}
            onChange={seekFrame}
          />
          {fps && (
            <Button
              type="button"
              aria-label={t('pg.actionEditor.nextFrame')}
              disabled={locked || current >= end}
              onClick={() => step(1)}
            >
              <CaretRight size={14} aria-hidden />
            </Button>
          )}
          <Button
            type="button"
            title={t('pg.actionEditor.nextKey')}
            aria-label={t('pg.actionEditor.nextKey')}
            disabled={locked || !active}
            onClick={() => session.navigateKey(1, active)}
          >
            <SkipForward size={14} aria-hidden />
          </Button>
        </div>
      </header>
      {moveError && <p role="alert">{t('pg.actionEditor.moveError')}</p>}
      <div className="ae-track">
        <span>{localTimeLabel}</span>
        <div className="ae-lane ae-ruler">
          {ticks.map((tick) => (
            <span
              className="ae-tick"
              key={tick}
              style={position(tick, end || 1)}
            >
              {Number(tick.toFixed(2))}
            </span>
          ))}
          {playhead}
          <input
            type="range"
            aria-label={t('pg.actionEditor.scrub')}
            aria-valuetext={`${localTimeLabel} ${current}`}
            min={0}
            max={durationMs}
            step="any"
            value={localTimeMs}
            disabled={locked}
            onChange={(event) => scrub(event.currentTarget.valueAsNumber)}
            onKeyDown={(event) => {
              if (!fps || !['ArrowLeft', 'ArrowRight'].includes(event.key))
                return
              event.preventDefault()
              step(event.key === 'ArrowRight' ? 1 : -1)
            }}
          />
        </div>
      </div>
      {poseEditing && (
        <div className="ae-track">
          <span>{t('pg.actionEditor.poseKeys')}</span>
          <div className="ae-lane">
            <div
              className="ae-clip-window"
              style={{
                left: `${(100 * sourceInMs) / durationMs}%`,
                width: `${(100 * (sourceOutMs - sourceInMs)) / durationMs}%`,
              }}
            />
            {playhead}
            {[...poseKeys]
              .sort(([left], [right]) => left - right)
              .map(([time, timeMs]) => {
                const selected = time === current
                const label = t(
                  fps ? 'pg.actionEditor.keyAtFrame' : 'pg.actionEditor.keyAt',
                  {channel: t('pg.actionEditor.pose'), time},
                )
                return (
                  <button
                    key={time}
                    className="ae-key"
                    type="button"
                    style={position(timeMs, durationMs)}
                    aria-label={label}
                    aria-pressed={selected}
                    disabled={locked}
                    title={label}
                    onClick={() => session.seek(timeMs)}
                  >
                    {selected ? '◆' : '◇'}
                  </button>
                )
              })}
          </div>
        </div>
      )}
      {!poseEditing &&
        !targetsToShow.length &&
        session.boneNames.length > 0 && (
          <p>{t('pg.actionEditor.chooseBoneTrack')}</p>
        )}
      {targetsToShow.map((target) => {
        const row = channelId(target)
        const channel = session.getChannel(target)
        const label = channelLabel(t, target)
        return (
          <div className="ae-track" key={row}>
            <button
              type="button"
              disabled={locked}
              className="ae-track-name"
              title={label}
              aria-pressed={active && channelId(active) === row}
              onClick={() => {
                setActiveRow(row)
                session.seek(localTimeMs)
                if (target.kind === 'bone') session.selectBone(target.boneName)
              }}
            >
              {label.replace(/^mixamorig[:_]?/i, '') || label}
            </button>
            <div
              className="ae-lane"
              onDoubleClick={(event) => {
                if (locked || (event.target as HTMLElement).closest('button'))
                  return
                const rect = event.currentTarget.getBoundingClientRect()
                if (!rect.width) return
                scrub(
                  Math.min(
                    1,
                    Math.max(0, (event.clientX - rect.left) / rect.width),
                  ) * durationMs,
                )
                session.recordKey(target)
                setActiveRow(row)
              }}
            >
              <div
                className="ae-clip-window"
                style={{
                  left: `${(100 * sourceInMs) / durationMs}%`,
                  width: `${(100 * (sourceOutMs - sourceInMs)) / durationMs}%`,
                }}
              />
              {playhead}
              {channel?.keys.map((key) => {
                const selected =
                  selectedKey?.keyId === key.id &&
                  channelId(selectedKey) === row
                const keyLabel = t(
                  fps ? 'pg.actionEditor.keyAtFrame' : 'pg.actionEditor.keyAt',
                  {
                    channel: label,
                    time: fps
                      ? timeValue(key.timeMs, fps)
                      : seconds(key.timeMs),
                  },
                )
                return (
                  <button
                    className="ae-key"
                    key={key.id}
                    type="button"
                    style={position(
                      drag?.row === row && drag.id === key.id
                        ? drag.timeMs
                        : key.timeMs,
                      session.durationMs,
                    )}
                    onPointerDown={(event) => {
                      if (locked || event.button !== 0) return
                      const width =
                        event.currentTarget.parentElement!.getBoundingClientRect()
                          .width
                      suppressClick.current = false
                      setMoveError(false)
                      if (!width) return
                      pointer.current = {
                        x: event.clientX,
                        id: event.pointerId,
                        width,
                      }
                      event.currentTarget.setPointerCapture(event.pointerId)
                    }}
                    onPointerMove={(event) => {
                      const start = pointer.current
                      if (!start || start.id !== event.pointerId || locked)
                        return
                      const dx = event.clientX - start.x
                      if (!drag && Math.abs(dx) < 3) return
                      const raw = key.timeMs + (dx * durationMs) / start.width
                      const timeMs = Math.max(
                        0,
                        Math.min(
                          durationMs,
                          fps
                            ? (Math.round((raw * fps) / 1000) * 1000) / fps
                            : raw,
                        ),
                      )
                      setDrag({row, id: key.id, timeMs})
                    }}
                    onLostPointerCapture={() => {
                      pointer.current = null
                      setDrag(undefined)
                    }}
                    onPointerUp={(event) => {
                      if (pointer.current?.id !== event.pointerId) return
                      pointer.current = null
                      if (!drag || locked) return
                      suppressClick.current = true
                      const ref = {...target, keyId: key.id}
                      setMoveError(
                        !(event.altKey
                          ? session.duplicateKey(ref, drag.timeMs)
                          : session.moveKey(ref, drag.timeMs)),
                      )
                      setDrag(undefined)
                      setActiveRow(row)
                    }}
                    aria-label={keyLabel}
                    aria-pressed={selected}
                    disabled={locked}
                    title={keyLabel}
                    onClick={(event) => {
                      if (event.detail && suppressClick.current) return
                      setActiveRow(row)
                      session.selectKey({...target, keyId: key.id})
                    }}
                  >
                    {selected ? '◆' : '◇'}
                  </button>
                )
              })}
            </div>
          </div>
        )
      })}
    </section>
  )
}

type NumberFieldProps = {
  label: string
  value: number
  onChange: (value: number) => void
  min?: number
  max?: number
  required?: boolean
  disabled?: boolean
}

function NumberField({
  label,
  value,
  onChange,
  min,
  max,
  required,
  disabled,
}: NumberFieldProps) {
  const [text, setText] = useState<string | null>(null)
  return (
    <Input
      type="number"
      aria-label={label}
      step="any"
      min={min}
      max={max}
      required={required}
      disabled={disabled}
      value={text ?? value}
      onChange={(event) => {
        const next = event.currentTarget.valueAsNumber
        setText(event.currentTarget.value)
        if (
          Number.isFinite(next) &&
          next >= (min ?? -Infinity) &&
          next <= (max ?? Infinity)
        )
          onChange(next)
      }}
      onBlur={() => setText(null)}
    />
  )
}

function VectorFields({
  label,
  value,
  onChange,
}: Pick<NumberFieldProps, 'label'> & {
  value: ActionEditorXYZ
  onChange: (value: ActionEditorXYZ) => void
}) {
  const t = useT()
  return (
    <div className="ae-vector">
      {(['x', 'y', 'z'] as const).map((axis) => (
        <label key={axis}>
          {axis.toUpperCase()}
          <NumberField
            label={t('pg.actionEditor.component', {
              group: label,
              axis: axis.toUpperCase(),
            })}
            value={Number(value[axis].toFixed(6))}
            onChange={(next) =>
              onChange({x: value.x, y: value.y, z: value.z, [axis]: next})
            }
          />
        </label>
      ))}
    </div>
  )
}

function RotationFields({
  label,
  value,
  onChange,
}: {
  label: string
  value: ActionEditorQuaternion
  onChange: (value: ActionEditorQuaternion) => void
}) {
  const euler = new Euler().setFromQuaternion(
    new Quaternion(value.x, value.y, value.z, value.w),
    'XYZ',
  )
  return (
    <VectorFields
      label={label}
      value={euler}
      onChange={({x, y, z}) => {
        const quaternion = new Quaternion().setFromEuler(
          new Euler(x, y, z, 'XYZ'),
        )
        onChange(quaternion)
      }}
    />
  )
}

function KeyControls({
  session,
  selected,
  item,
  canDelete,
}: {
  session: ActionEditorSession
  selected: ActionEditorKeyRef
  item: ActionEditorKey
  canDelete: boolean
}) {
  const t = useT()
  const fps = session.framesPerSecond
  const {timeMs} = item
  const [time, setTime] = useState(timeValue(timeMs, fps))
  const [error, setError] = useState(false)
  const keyTimeLabel = t(
    fps ? 'pg.actionEditor.keyFrame' : 'pg.actionEditor.keyTime',
  )
  return (
    <form
      className="ae-controls"
      onSubmit={(event) => {
        event.preventDefault()
        setError(!session.moveKey(selected, timeInMilliseconds(time, session)))
      }}
    >
      <label>
        {keyTimeLabel}
        <NumberField
          label={keyTimeLabel}
          value={time}
          onChange={setTime}
          required
        />
      </label>
      <Button type="submit">{t('pg.actionEditor.moveKey')}</Button>
      <Button
        type="button"
        onClick={() => {
          const destination = timeInMilliseconds(time, session)
          setError(
            !session.duplicateKey(
              selected,
              sameKeyTime(destination, timeMs)
                ? duplicateTime(session, selected, timeMs)
                : destination,
            ),
          )
        }}
      >
        {t('pg.actionEditor.duplicateKey')}
      </Button>
      <Button
        type="button"
        disabled={!canDelete}
        title={canDelete ? undefined : t('pg.actionEditor.keepKey')}
        onClick={() => session.deleteKey(selected)}
      >
        {t('pg.actionEditor.deleteKey')}
      </Button>
      <div
        role="group"
        className="ae-controls"
        aria-label={t('pg.actionEditor.interpolation')}
      >
        {(['linear', 'hold', 'bezier'] as const).map((mode) => (
          <Button
            key={mode}
            type="button"
            aria-pressed={(item.interpolation ?? 'linear') === mode}
            onClick={() =>
              session.setInterpolation(
                selected,
                mode,
                mode === 'bezier' ? item.handles : undefined,
              )
            }
          >
            {t(`pg.actionEditor.${mode}`)}
          </Button>
        ))}
        {session.projectId && (
          <ActionCurveEditor
            projectId={session.projectId}
            session={session}
            selected={selected}
            value={item}
          />
        )}
      </div>
      {error && <p role="alert">{t('pg.actionEditor.moveError')}</p>}
    </form>
  )
}

export function ActionEditorInspector({
  session,
  className,
  onRequestBoneGizmo,
  viewportControls,
}: ActionEditorProps) {
  const t = useT()
  const snapshot = useSyncExternalStore(session.subscribe, session.getSnapshot)
  const [scope, setScope] = useState<ActionEditorScope>('strip')
  const [confirming, setConfirming] = useState(false)
  const [applyError, setApplyError] = useState(false)
  const [boneDetails, setBoneDetails] = useState(false)
  useEffect(() => {
    setScope('strip')
    setConfirming(false)
    setApplyError(false)
    setBoneDetails(false)
  }, [session])
  if (snapshot.status !== 'open') return null
  const {selectedBone, selectedKey, localTimeMs, entry, values} = snapshot
  const hasPreview = hasActionEditorPreview(snapshot.preview)
  const showBoneDetails = !onRequestBoneGizmo || boneDetails
  const boneTargets = targets(session, selectedBone).flatMap((channel) =>
    channel.kind === 'bone' ? [channel.boneName] : [],
  )
  const boneNames = [...new Set([...session.boneNames, ...boneTargets])]
  const selectedChannel = selectedKey && session.getChannel(selectedKey)
  const key =
    selectedKey &&
    selectedChannel &&
    selectedChannel.keys.find((item) => item.id === selectedKey.keyId)
  const sceneLabel = session.framesPerSecond
    ? t('pg.actionEditor.sceneFrame', {
        frame: Math.round((entry.sceneTimeMs * session.framesPerSecond) / 1000),
      })
    : t('pg.actionEditor.sceneTime', {time: seconds(entry.sceneTimeMs)})

  function cancel() {
    if (snapshot.isDirty || hasPreview) setConfirming(true)
    else session.cancel()
  }

  function keyButton(target: ActionEditorChannelRef, canRecord: boolean) {
    const channel = session.getChannel(target)
    const atKey = channel?.keys.some((item) =>
      sameKeyTime(item.timeMs, localTimeMs),
    )
    const label = t(
      atKey ? 'pg.actionEditor.updateKey' : 'pg.actionEditor.addKey',
      {
        channel: channelLabel(t, target),
      },
    )
    return (
      <Button
        type="button"
        aria-label={label}
        title={label}
        disabled={!canRecord}
        onClick={() => session.recordKey(target)}
      >
        {atKey ? '◆' : '◇'}
      </Button>
    )
  }

  if (viewportControls) {
    return (
      <section
        className={['cs-action-panel cs-action-inspector', className]
          .filter(Boolean)
          .join(' ')}
        aria-label={t('pg.actionEditor.title')}
        onKeyDown={(event) => {
          if (event.key !== 'Escape') return
          event.stopPropagation()
          viewportControls.cancel()
        }}
      >
        <h2>{t('pg.actionEditor.editInViewport')}</h2>
        <p role="status">{t('pg.actionEditor.viewportPending')}</p>
        <footer>
          <Button type="button" onClick={viewportControls.cancel}>
            {t('pg.actionEditor.discardPreview')}
          </Button>
          <Button
            type="button"
            className="ae-apply"
            onClick={viewportControls.record}
          >
            {t('pg.actionEditor.recordCurrentPose')}
          </Button>
        </footer>
      </section>
    )
  }

  return (
    <section
      className={['cs-action-panel cs-action-inspector', className]
        .filter(Boolean)
        .join(' ')}
      aria-label={t('pg.actionEditor.title')}
      onKeyDown={(event) => {
        if (event.key !== 'Escape')
          return keyShortcut(event, session, selectedKey ?? undefined)
        event.stopPropagation()
        if (confirming) setConfirming(false)
        else cancel()
      }}
    >
      <header>
        <span>
          {sceneLabel} ·{' '}
          {t('pg.actionEditor.loop', {
            iteration: entry.iteration,
            repeat: entry.repeat,
          })}
        </span>
      </header>
      {onRequestBoneGizmo && (
        <div className="ae-pose-tools">
          <Button
            type="button"
            className="ae-apply"
            onClick={() => onRequestBoneGizmo()}
          >
            <PersonSimple size={15} aria-hidden />
            {t('pg.actionEditor.editInViewport')}
          </Button>
          <Button
            type="button"
            aria-expanded={boneDetails}
            onClick={() => {
              if (boneDetails) session.selectBone(null)
              setBoneDetails(!boneDetails)
            }}
          >
            <TreeStructure size={15} aria-hidden />
            {t('pg.actionEditor.boneDetails')}
          </Button>
        </div>
      )}
      {selectedKey && selectedChannel && key && (
        <KeyControls
          key={`${channelId(selectedKey)}:${key.id}:${key.timeMs}`}
          session={session}
          selected={selectedKey}
          item={key}
          canDelete={session.canDeleteKey(selectedKey)}
        />
      )}
      {session.objectChannels.map((kind) => {
        const label = channelLabel(t, {kind})
        const value = values.object[kind]
        return (
          <fieldset className="ae-group" key={kind}>
            <legend>
              {label} {keyButton({kind}, value !== undefined)}
            </legend>
            {kind === 'quaternion'
              ? values.object.quaternion && (
                  <RotationFields
                    label={label}
                    value={values.object.quaternion}
                    onChange={(next) => session.setObjectPreview(kind, next)}
                  />
                )
              : value && (
                  <VectorFields
                    label={label}
                    value={value}
                    onChange={(next) => session.setObjectPreview(kind, next)}
                  />
                )}
          </fieldset>
        )
      })}
      {showBoneDetails && boneNames.length > 0 && (
        <label>
          {t('pg.actionEditor.bone')}
          <Select
            aria-label={t('pg.actionEditor.bone')}
            value={selectedBone ?? ''}
            onValueChange={(value) => session.selectBone(value || null)}
          >
            <SelectItem value="">{t('pg.actionEditor.chooseBone')}</SelectItem>
            {boneNames.map((boneName) => (
              <SelectItem key={boneName} value={boneName}>
                {boneName}
              </SelectItem>
            ))}
          </Select>
        </label>
      )}
      {showBoneDetails &&
        selectedBone &&
        (() => {
          const value = Object.prototype.hasOwnProperty.call(
            values.bones,
            selectedBone,
          )
            ? values.bones[selectedBone]
            : undefined
          return (
            <fieldset className="ae-group" key={selectedBone}>
              <legend>
                {selectedBone}{' '}
                {keyButton(
                  {kind: 'bone', boneName: selectedBone},
                  value !== undefined,
                )}
              </legend>
              {value && (
                <>
                  <label>{t('pg.actionEditor.position')}</label>
                  <VectorFields
                    label={t('pg.actionEditor.position')}
                    value={value.position}
                    onChange={(next) =>
                      session.setBonePreview(selectedBone, {
                        ...value,
                        position: next,
                      })
                    }
                  />
                  <label>{t('pg.actionEditor.quaternion')}</label>
                  <RotationFields
                    label={t('pg.actionEditor.quaternion')}
                    value={value.quaternion}
                    onChange={(next) =>
                      session.setBonePreview(selectedBone, {
                        ...value,
                        quaternion: next,
                      })
                    }
                  />
                  <label>{t('pg.actionEditor.scale')}</label>
                  <VectorFields
                    label={t('pg.actionEditor.scale')}
                    value={value.scale}
                    onChange={(next) =>
                      session.setBonePreview(selectedBone, {
                        ...value,
                        scale: next,
                      })
                    }
                  />
                </>
              )}
            </fieldset>
          )
        })()}
      {snapshot.discardedPreview && (
        <p role="status">{t('pg.actionEditor.previewDiscarded')}</p>
      )}
      {hasPreview && (
        <>
          <p role="status">{t('pg.actionEditor.previewPending')}</p>
          {Object.keys(snapshot.preview.bones).length > 1 && (
            <Button
              type="button"
              onClick={() => {
                for (const boneName of Object.keys(snapshot.preview.bones))
                  session.recordKey({kind: 'bone', boneName})
              }}
            >
              {t('pg.actionEditor.recordPose')}
            </Button>
          )}
          <Button type="button" onClick={session.resetPreview}>
            {t('pg.actionEditor.clearPreview')}
          </Button>
        </>
      )}
      {applyError && <p role="alert">{t('pg.actionEditor.applyError')}</p>}
      {confirming ? (
        <footer>
          <p role="status">{t('pg.actionEditor.confirmDiscard')}</p>
          <Button type="button" onClick={session.cancel}>
            {t('pg.actionEditor.discard')}
          </Button>
          <Button type="button" onClick={() => setConfirming(false)}>
            {t('pg.actionEditor.keepEditing')}
          </Button>
        </footer>
      ) : (
        <footer>
          {session.canApplyToAll && (
            <label>
              {t('pg.actionEditor.scope')}
              <Select
                aria-label={t('pg.actionEditor.scope')}
                value={scope}
                onValueChange={(value) =>
                  setScope(value === 'all' ? 'all' : 'strip')
                }
              >
                <SelectItem value="strip">
                  {t('pg.actionEditor.thisStrip')}
                </SelectItem>
                <SelectItem value="all">
                  {t('pg.actionEditor.allStrips', {
                    count: session.referenceCount,
                  })}
                </SelectItem>
              </Select>
            </label>
          )}
          <Button type="button" onClick={cancel}>
            {t('pg.actionEditor.cancel')}
          </Button>
          <Button
            className="ae-apply"
            type="button"
            disabled={hasPreview}
            onClick={() => {
              try {
                session.apply(scope)
                setApplyError(false)
              } catch {
                setApplyError(true)
              }
            }}
          >
            <Check size={14} aria-hidden />
            {t('pg.actionEditor.apply')}
          </Button>
        </footer>
      )}
    </section>
  )
}

export function ActionEditor({
  session,
  className,
  onRequestBoneGizmo,
}: ActionEditorProps) {
  return (
    <div className={['cs-action-panels', className].filter(Boolean).join(' ')}>
      <ActionEditorTimeline
        session={session}
        poseEditing={Boolean(onRequestBoneGizmo)}
      />
      <ActionEditorInspector
        session={session}
        onRequestBoneGizmo={onRequestBoneGizmo}
      />
    </div>
  )
}
