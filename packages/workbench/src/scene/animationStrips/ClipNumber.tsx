import React, {useCallback, useLayoutEffect, useRef, useState} from 'react'
import {getWorkbenchSync, type IScrub, type ProjectId} from '@dreamerbird/core'
import {Input} from '../ui/controls'
import {useCancelUserEdit, useProjectUserEditing} from '../projectUserEditing'

type Preview = (value: number, scrub: IScrub) => void

// The controller and its timeline see each valid keystroke. A focus session
// (or one label drag) owns exactly one undo step, even across ticker renders.
export function ClipNumber({
  projectId,
  name,
  label,
  value,
  onPreview,
  beginShared,
  disabled,
  onError,
  min = 0,
  max,
  integer = false,
  precision = 3,
}: {
  projectId: ProjectId
  name: string
  label: string
  value: number
  onPreview: Preview
  beginShared?: () => (value: number) => void
  onError?: (cause: unknown | null) => void
  disabled?: boolean
  min?: number
  max?: number
  integer?: boolean
  precision?: number
}) {
  const editing = useProjectUserEditing(projectId)
  const [draft, setDraft] = useState<string>()
  const [focused, setFocused] = useState(false)
  const [invalid, setInvalid] = useState(false)
  const shared = useRef<{
    commit: (next: number) => void
    original: number
    next?: number
  } | null>(null)
  const session = useRef<{
    original: number
    preview: Preview
    guard: () => boolean
    scrub: IScrub
    changed: boolean
  } | null>(null)
  const drag = useRef<{x: number; value: number; last: number} | null>(null)
  const finish = useCallback((commit: boolean) => {
    const pending = shared.current
    shared.current = null
    if (
      commit &&
      pending?.next !== undefined &&
      pending.next !== pending.original
    )
      pending.commit(pending.next)
    const edit = session.current
    session.current = null
    drag.current = null
    if (edit) {
      if (commit && edit.changed && edit.guard()) edit.scrub.commit()
      else edit.scrub.discard()
    }
    setInvalid(false)
    setDraft(undefined)
  }, [])
  useCancelUserEdit(
    editing,
    useCallback(() => finish(false), [finish]),
  )
  useLayoutEffect(() => () => finish(!shared.current), [finish])
  useLayoutEffect(() => {
    if (shared.current && (!beginShared || disabled)) finish(false)
  }, [beginShared, disabled, finish])

  function change(raw: string) {
    if (disabled || (editing.readOnly && !beginShared)) return
    setDraft(raw)
    if (beginShared) {
      shared.current ??= {commit: beginShared(), original: value}
      shared.current.next = undefined
    }
    const next = Number(raw)
    // Recalculate from the original strip, never from an intermediate trim.
    if (session.current?.changed) {
      session.current.scrub.reset()
      session.current.changed = false
    }
    try {
      if (
        !raw.trim() ||
        !Number.isFinite(next) ||
        next < min ||
        (max !== undefined && next > max) ||
        (integer && !Number.isSafeInteger(next))
      )
        throw new RangeError()
      if (shared.current) {
        shared.current.next = next
        setInvalid(false)
        onError?.(null)
        return
      }
      const studio = getWorkbenchSync()
      if (!studio) return finish(false)
      const edit = (session.current ??= {
        original: value,
        preview: onPreview,
        guard: editing.guard(),
        scrub: studio.scrub(),
        changed: false,
      })
      if (!edit.guard()) return finish(false)
      if (next !== edit.original) {
        edit.preview(next, edit.scrub)
        edit.changed = true
      }
      setInvalid(false)
      onError?.(null)
    } catch (cause) {
      setInvalid(true)
      onError?.(cause)
    }
  }
  return (
    <label className="cs-clip-number">
      <span
        onPointerDown={(event) => {
          if (
            disabled ||
            (editing.readOnly && !beginShared) ||
            event.button !== 0 ||
            !event.isPrimary
          )
            return
          event.preventDefault()
          const input =
            event.currentTarget.parentElement?.querySelector('input')
          input?.focus()
          drag.current = {x: event.clientX, value, last: value}
          event.currentTarget.setPointerCapture(event.pointerId)
        }}
        onPointerMove={(event) => {
          if (
            !drag.current ||
            !event.currentTarget.hasPointerCapture(event.pointerId)
          )
            return
          const dx = event.clientX - drag.current.x
          const step = integer ? 0.1 : event.shiftKey ? 0.001 : 0.01
          const raw = drag.current.value + dx * step
          const next = Math.max(
            min,
            Math.min(
              max ?? Infinity,
              integer ? Math.round(raw) : Number(raw.toFixed(6)),
            ),
          )
          if (drag.current.last !== next) {
            drag.current.last = next
            change(String(next))
          }
        }}
        onPointerUp={() => {
          if (drag.current) {
            finish(true)
            if (invalid) onError?.(null)
          }
        }}
        onLostPointerCapture={() => {
          if (drag.current) {
            finish(false)
            onError?.(null)
          }
        }}
      >
        {label}
      </span>
      <Input
        type="number"
        name={name}
        aria-label={label}
        min={Number.isFinite(min) ? min : undefined}
        max={max}
        step={integer ? 1 : 'any'}
        disabled={disabled}
        aria-invalid={invalid}
        value={draft ?? Number(value.toFixed(focused ? 9 : precision))}
        onFocus={(event) => {
          setFocused(true)
          event.currentTarget.select()
        }}
        onChange={(event) => change(event.currentTarget.value)}
        onBlur={() => {
          setFocused(false)
          finish(true)
          if (invalid) onError?.(null)
        }}
        onKeyDown={(event) => {
          if (
            event.nativeEvent.isComposing ||
            !['Escape', 'Enter'].includes(event.key)
          )
            return
          event.stopPropagation()
          event.preventDefault()
          if (event.key === 'Escape') {
            finish(false)
            onError?.(null)
          }
          event.currentTarget.blur()
        }}
      />
    </label>
  )
}
