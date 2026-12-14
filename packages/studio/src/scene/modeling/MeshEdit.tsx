import React, {useLayoutEffect, useRef, useState} from 'react'
import {createPortal} from 'react-dom'
import {useT} from '@dreamerbird/studio/i18n'
import {editNumber} from '../viewportKeymap'
import {cancelOnRightClick} from './modalInput'
import type {Member} from './multiEdit'
import type {ToolRequest} from './operators'
import type {FaceSelection} from './selection'
import type {Viewport} from './DirectEdit'
import type {SolidController} from './commands'
import {continuation} from './continuation'
import {meshEditSession} from './meshSession'
import type {ToolStatus} from './useToolPreview'

export function MeshEdit({
  controller,
  members,
  faces,
  viewport,
  initialOp: op,
  edit,
  close,
}: Extract<ToolRequest, {group: 'meshEdit'}> & {
  members?: Member[]
  controller: SolidController
  faces: FaceSelection
  viewport: Viewport
  close: () => void
}) {
  const t = useT()
  const ref = useRef<HTMLDialogElement>(null)
  const closeRef = useRef(close)
  closeRef.current = close
  const [status, report] = useState<ToolStatus>('idle')
  const [source] = useState(() => {
    const group = members ?? [{controller, faces}]
    return {
      group,
      resume: continuation(group),
      restore: faces.snapshot(),
      session: meshEditSession(
        group,
        op,
        edit,
        () => closeRef.current(),
        report,
      ),
    }
  })
  const {preview, commit, cancel, frozen} = source.session
  const slide = op === 'vertexSlide' || op === 'edgeSlide'
  const cuts = op === 'subdivideEdges'
  const distance = op === 'mergeDistance'
  const [value, set] = useState(
    String(edit?.amount ?? (cuts ? 1 : distance ? 0.001 : slide ? 0.25 : '')),
  )
  const typed = useRef('')
  function update(next: string) {
    if (frozen()) return
    set(next)
    preview(slide || cuts || distance ? {amount: Number(next)} : {})
  }
  useLayoutEffect(() => {
    const el = ref.current!
    const session = source.session
    session.activate()
    const unsubscribe = session.subscribe()
    window.addEventListener('blur', cancel)
    el.showModal()
    el.focus()
    faces.stop()
    update(value)
    return () => {
      window.removeEventListener('blur', cancel)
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
  const mouse = useRef<number | undefined>(undefined)
  const rect = viewport.canvas.getBoundingClientRect()
  const label = t('pg.modeling.' + op)
  return createPortal(
    <dialog
      ref={ref}
      className="cs-gesture cs-operator-menu cs-operator-adjust"
      data-mesh-edit={op}
      data-mesh-targets={source.session.count}
      data-status={status}
      data-adjust-last={edit?.id}
      aria-label={label}
      style={{
        position: 'fixed',
        bottom: 'auto',
        left: rect.left + 16,
        top: rect.top + 16,
        margin: 0,
      }}
      onCancel={(e) => {
        e.preventDefault()
        cancel()
      }}
      onContextMenu={cancelOnRightClick}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.nativeEvent.isComposing) return
        if (e.key === 'Enter' && !(e.target instanceof HTMLButtonElement)) {
          e.preventDefault()
          commit()
          return
        }
        if (
          !(slide || cuts || distance) ||
          e.target instanceof HTMLInputElement ||
          e.ctrlKey ||
          e.metaKey ||
          e.altKey
        )
          return
        const next = editNumber(typed.current, e.key)
        if (next !== undefined) {
          e.preventDefault()
          typed.current = next
          update(next)
        }
      }}
      onPointerMove={(e) => {
        if (!slide || typed.current || e.target !== e.currentTarget) return
        if (mouse.current === undefined) mouse.current = e.clientX
        const dx = e.clientX - mouse.current
        mouse.current = e.clientX
        if (!dx) return
        const step = e.ctrlKey ? 10 : 1000
        const next =
          Math.round((Number(value) + dx / (e.shiftKey ? 2000 : 200)) * step) /
          step
        update(String(Math.min(0.999, Math.max(-0.999, next))))
      }}
      onWheel={(e) => {
        if (cuts && !(e.target instanceof HTMLInputElement))
          update(
            String(
              Math.min(8, Math.max(1, Number(value) - Math.sign(e.deltaY))),
            ),
          )
      }}
      onClick={(e) => {
        if (
          e.target === e.currentTarget &&
          (e.clientX > e.currentTarget.getBoundingClientRect().right ||
            e.clientY > e.currentTarget.getBoundingClientRect().bottom)
        )
          commit()
      }}
    >
      <div style={{display: 'grid', gap: 8, padding: 8, minWidth: 210}}>
        <strong>
          {label}
          {members && ' × ' + source.session.count}
        </strong>
        {(slide || distance || cuts) && (
          <label>
            {t(
              'pg.modeling.' +
                (cuts
                  ? 'cutCount'
                  : distance
                    ? 'mergeThreshold'
                    : 'slideFactor'),
            )}
            <input
              aria-label={label}
              type="number"
              min={cuts ? 1 : distance ? 0.000001 : -0.999}
              max={cuts ? 8 : distance ? 10000 : 0.999}
              step={cuts ? 1 : distance ? 0.001 : 0.01}
              value={value}
              onChange={(e) => {
                typed.current = e.target.value
                update(e.target.value)
              }}
              style={{width: 90, marginLeft: 8}}
            />
          </label>
        )}
        {status === 'invalid' && (
          <span role="alert">{t('pg.modeling.rejected')}</span>
        )}
        <div className="cs-sketch-tools" style={{display: 'flex', gap: 6}}>
          <button
            type="button"
            data-primary
            disabled={status !== 'ready' && status !== 'pending'}
            onClick={commit}
          >
            {t('pg.modeling.apply')}
          </button>
          <button type="button" onClick={cancel}>
            {t('pg.modeling.cancel')}
          </button>
        </div>
      </div>
    </dialog>,
    document.body,
  )
}
