import {RootMotionProperties} from './RootMotionProperties'
import {useT} from '@dreamerbird/studio/i18n'
import React, {useCallback, useRef, useState} from 'react'
import {
  useCancelUserEdit,
  useProjectReadOnly,
  useProjectUserEditing,
} from '../projectUserEditing'
import {AnimationStripOverlapError, stripEndMs} from './model'
import type {AnimationStrip} from './model'
import {commitAnimationStripTiming, moveAnimationStripToTrack} from './storage'
import type {AnimationTracksObject} from './storage'

const clipFields = [
  ['start', 'pg.strips.timelineStart'],
  ['end', 'pg.strips.timelineEnd'],
] as const

const actionFields = [
  ['sourceIn', 'pg.strips.sourceIn'],
  ['sourceOut', 'pg.strips.sourceOut'],
  ['repeat', 'pg.strips.repeat'],
] as const

const fields = [...clipFields, ...actionFields] as const

export function animationStripErrorMessage(
  t: ReturnType<typeof useT>,
  error: unknown,
): string {
  if (error instanceof AnimationStripOverlapError) {
    return t('pg.strips.overlap')
  }
  return t('pg.strips.rangeError')
}

function seconds(ms: number) {
  return Number.isFinite(ms) ? Number((ms / 1000).toFixed(9)).toString() : ''
}

function compactSeconds(value: string) {
  return value ? String(Number(Number(value).toFixed(3))) : ''
}

function milliseconds(value: string) {
  return value.trim() === '' ? NaN : Number(value) * 1000
}

export function AnimationStripProperties({
  object,
  strip,
  name,
  hint,
  assetDurationMs,
  onClose,
  trackId,
  trackName,
  tracks = [],
  onEditAction,
  skeletal = false,
}: {
  object: AnimationTracksObject
  strip: AnimationStrip
  name: string
  hint: string
  assetDurationMs: number
  onClose: () => void
  trackId?: string
  trackName?: string
  tracks?: readonly {id: string; name: string}[]
  onEditAction?: (strip: AnimationStrip) => void
  skeletal?: boolean
}) {
  const t = useT()
  const editing = useProjectUserEditing(object.address?.projectId)
  const readOnly = useProjectReadOnly(editing)
  const original = {
    start: seconds(strip.startMs),
    end: seconds(stripEndMs(strip)),
    sourceIn: seconds(strip.sourceInMs),
    sourceOut: seconds(strip.sourceOutMs),
    repeat: String(strip.repeat ?? 1),
  }
  const [draft, setDraft] = useState(original)
  const [error, setError] = useState('')
  const originalRef = useRef(original)
  originalRef.current = original
  const draftGuard = useRef<(() => boolean) | null>(null)
  const discardDraft = useCallback(() => {
    draftGuard.current = null
    setDraft(originalRef.current)
    setError('')
  }, [])
  useCancelUserEdit(editing, discardDraft)
  const updateDraft: typeof setDraft = (update) => {
    if (editing.readOnly) return
    draftGuard.current ??= editing.guard()
    setDraft(update)
  }
  const startMs =
    draft.start === original.start ? strip.startMs : milliseconds(draft.start)
  const sourceInMs =
    draft.sourceIn === original.sourceIn
      ? strip.sourceInMs
      : milliseconds(draft.sourceIn)
  const sourceOutMs =
    draft.sourceOut === original.sourceOut
      ? strip.sourceOutMs
      : milliseconds(draft.sourceOut)
  const repeat = Number(draft.repeat)
  const duration = compactSeconds(seconds((sourceOutMs - sourceInMs) * repeat))
  const dirty = fields.some(([key]) => draft[key] !== original[key])

  return (
    <form
      data-studio-strip-properties=""
      aria-label={t('pg.strips.properties')}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation()
          if (dirty) discardDraft()
          else onClose()
        }
      }}
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        if (!draftGuard.current?.()) return
        try {
          commitAnimationStripTiming(
            object,
            strip,
            {
              startMs,
              sourceInMs,
              sourceOutMs,
              repeat: repeat === 1 ? undefined : repeat,
            },
            assetDurationMs,
          )
          setError('')
        } catch (error) {
          setError(animationStripErrorMessage(t, error))
        }
      }}
    >
      <header>
        <div className="title">
          <strong title={name}>{name}</strong>
        </div>
        <button
          className="close"
          type="button"
          onClick={onClose}
          aria-label={t('pg.strips.closeProperties')}
        >
          ×
        </button>
      </header>
      <details open>
        <summary>{t('pg.strips.clipSection')}</summary>
        {trackName && tracks.length < 2 && (
          <div className="track">
            <span>{t('pg.strips.moveToTrack')}</span>
            <span title={trackName}>{trackName}</span>
          </div>
        )}
        {trackId && tracks.length > 1 && (
          <label className="track-select">
            {t('pg.strips.moveToTrack')}
            <select
              name="track"
              value={trackId}
              disabled={readOnly || dirty}
              onChange={(event) => {
                if (editing.readOnly) return
                try {
                  moveAnimationStripToTrack(
                    object,
                    strip,
                    event.currentTarget.value,
                    assetDurationMs,
                  )
                  setError('')
                } catch (error) {
                  setError(animationStripErrorMessage(t, error))
                }
              }}
            >
              {tracks.map((track) => (
                <option key={track.id} value={track.id}>
                  {track.name}
                </option>
              ))}
            </select>
          </label>
        )}
        {hint && (
          <div className="hint" role="status">
            {hint}
          </div>
        )}
      </details>
      <details open>
        <summary>{t('pg.strips.time')}</summary>
        <fieldset disabled={readOnly} aria-label={t('pg.strips.time')}>
          {clipFields.map(([field, label]) => (
            <Field
              key={field}
              field={field}
              label={t(label)}
              draft={draft}
              setDraft={updateDraft}
              setError={setError}
            />
          ))}
        </fieldset>
      </details>
      <details open>
        <summary>{t('pg.strips.actionSection')}</summary>
        <fieldset disabled={readOnly} aria-label={t('pg.strips.actionSection')}>
          {actionFields.map(([field, label]) => (
            <Field
              key={field}
              field={field}
              label={t(label)}
              draft={draft}
              setDraft={updateDraft}
              setError={setError}
            />
          ))}
        </fieldset>
      </details>
      {skeletal && (
        <RootMotionProperties
          object={object}
          strip={strip}
          readOnly={readOnly || dirty}
          canEdit={() => editing.guard()()}
        />
      )}
      {error && <div role="alert">{error}</div>}
      <footer>
        <output>{t('pg.strips.duration', {seconds: duration || '—'})}</output>
        {onEditAction && (
          <button
            type="button"
            disabled={readOnly || dirty}
            onClick={() => {
              if (!editing.readOnly) onEditAction(strip)
            }}
          >
            {t('pg.strips.editAction')}
          </button>
        )}
        <button type="submit" disabled={readOnly || !dirty}>
          {t('pg.strips.apply')}
        </button>
      </footer>
    </form>
  )
}

function Field({
  field,
  label,
  draft,
  setDraft,
  setError,
}: {
  field: (typeof fields)[number][0]
  label: string
  draft: Record<(typeof fields)[number][0], string>
  setDraft: React.Dispatch<
    React.SetStateAction<Record<(typeof fields)[number][0], string>>
  >
  setError: React.Dispatch<React.SetStateAction<string>>
}) {
  const [focused, setFocused] = useState(false)
  return (
    <label>
      {label}
      <input
        type="number"
        step={field === 'repeat' ? '1' : 'any'}
        min={field === 'repeat' ? '1' : '0'}
        name={field}
        value={
          focused || field === 'repeat'
            ? draft[field]
            : compactSeconds(draft[field])
        }
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onChange={(event) => {
          const value = event.currentTarget.value
          setError('')
          setDraft((current) => {
            const next = {...current, [field]: value}
            const nextRepeat = Number(next.repeat)
            if (field === 'end') {
              next.sourceOut = seconds(
                (milliseconds(next.end) - milliseconds(next.start)) /
                  nextRepeat +
                  milliseconds(next.sourceIn),
              )
            } else {
              next.end = seconds(
                milliseconds(next.start) +
                  (milliseconds(next.sourceOut) - milliseconds(next.sourceIn)) *
                    nextRepeat,
              )
            }
            return next
          })
        }}
      />
    </label>
  )
}
