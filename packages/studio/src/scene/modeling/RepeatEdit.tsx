import React, {useLayoutEffect, useRef, useState} from 'react'
import {createPortal} from 'react-dom'
import {useT} from '@dreamerbird/studio/i18n'
import type {Viewport} from './DirectEdit'
import type {Member} from './multiEdit'
import type {Effect} from './document'
import type {ToolStatus} from './useToolPreview'
import {cancelOnRightClick} from './modalInput'
import {continuation} from './continuation'
import {fields, repeatSession} from './repeat'

export function RepeatEdit({
  controller,
  members,
  faces,
  viewport,
  edit,
  repeat = false,
  close,
}: Member & {
  members?: Member[]
  viewport: Viewport
  edit: Effect
  repeat?: boolean
  close: () => void
}) {
  const t = useT()
  const dialog = useRef<HTMLDialogElement>(null)
  const closeRef = useRef(close)
  closeRef.current = close
  const [status, report] = useState<ToolStatus>('idle')
  const [values, set] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      Object.entries(fields(edit) ?? {}).map(([key, value]) => [
        key,
        String(value),
      ]),
    ),
  )
  const [source] = useState(() => {
    const group = members ?? [{controller, faces}]
    return {
      group,
      restore: faces.snapshot(),
      resume: continuation(group),
      session: repeatSession(
        group,
        faces,
        viewport,
        edit,
        repeat,
        () => closeRef.current(),
        report,
      ),
    }
  })
  const {session} = source
  function update(next: Record<string, string>) {
    if (!session || session.frozen()) return
    set(next)
    session.preview(
      Object.values(next).includes('')
        ? undefined
        : Object.fromEntries(
            Object.entries(next).map(([k, v]) => [k, Number(v)]),
          ),
    )
  }
  useLayoutEffect(() => {
    if (!session) {
      closeRef.current()
      return
    }
    const el = dialog.current!
    session.activate()
    const unsubscribe = session.subscribe()
    window.addEventListener('blur', session.cancel)
    el.showModal()
    el.focus()
    faces.stop()
    update(values)
    if (repeat) session.commit()
    return () => {
      window.removeEventListener('blur', session.cancel)
      unsubscribe()
      session.dispose()
      el.close()
      faces.stop()
      if (source.group.every((m) => m.controller.isExact())) {
        if (session.current()) source.restore()
        else if (session.committed()) source.resume()
      }
    }
  }, [])
  useLayoutEffect(() => {
    if (status === 'ready' || status === 'invalid') faces.showPreviewEdges()
    else if (status === 'saving') faces.stop()
  }, [faces, status])
  if (!session) return null
  const rect = viewport.canvas.getBoundingClientRect()
  const title = t('pg.modeling.' + (repeat ? 'repeatLast' : 'adjustLast'))
  return createPortal(
    <dialog
      ref={dialog}
      className="cs-gesture cs-operator-menu cs-operator-adjust"
      aria-label={title}
      data-adjust-last={repeat ? undefined : edit.id}
      data-repeat-last={repeat ? edit.id : undefined}
      data-status={status}
      style={{
        position: 'fixed',
        bottom: 'auto',
        left: rect.left + 16,
        top: rect.top + 16,
        margin: 0,
      }}
      onCancel={(e) => {
        e.preventDefault()
        session.cancel()
      }}
      onContextMenu={cancelOnRightClick}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (
          e.key === 'Enter' &&
          !e.nativeEvent.isComposing &&
          !(e.target instanceof HTMLButtonElement)
        ) {
          e.preventDefault()
          session.commit()
        }
      }}
    >
      <div style={{display: 'grid', gap: 8, padding: 8, minWidth: 210}}>
        <strong>
          {title}
          {members && ' × ' + members.length}
        </strong>
        {!repeat &&
          Object.entries(values).map(([key, value]) => (
            <label key={key}>
              {edit.kind === 'move'
                ? key
                : t(
                    'pg.modeling.' +
                      (key === 'factor'
                        ? 'scale'
                        : key === 'ratio'
                          ? 'cutPosition'
                          : key),
                  )}
              <input
                type="number"
                data-field={key}
                step={key === 'segments' ? 1 : 0.01}
                value={value}
                disabled={status === 'saving'}
                onChange={(e) => update({...values, [key]: e.target.value})}
                style={{width: 90, marginLeft: 8}}
              />
            </label>
          ))}
        {status === 'invalid' && (
          <span role="alert">{t('pg.modeling.rejected')}</span>
        )}
        <div className="cs-sketch-tools" style={{display: 'flex', gap: 6}}>
          {!repeat && (
            <button
              type="button"
              data-primary
              disabled={status !== 'ready' && status !== 'pending'}
              onClick={session.commit}
            >
              {t('pg.modeling.apply')}
            </button>
          )}
          <button type="button" onClick={session.cancel}>
            {t('pg.modeling.cancel')}
          </button>
        </div>
      </div>
    </dialog>,
    document.body,
  )
}
