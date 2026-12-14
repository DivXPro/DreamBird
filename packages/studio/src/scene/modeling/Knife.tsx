import React, {useLayoutEffect, useRef, useState} from 'react'
import {createPortal} from 'react-dom'
import {Vector2} from 'three'
import {useT} from '@dreamerbird/studio/i18n'
import type {SolidController} from './commands'
import type {Viewport} from './DirectEdit'
import type {FaceSelection} from './selection'
import type {Member} from './multiEdit'
import {knifePaths, knifeScene, knifeSurface, type KnifeSpan} from './knifePath'
import {cancelOnRightClick} from './modalInput'
import type {ToolStatus} from './useToolPreview'
import {knifeSession} from './knifeSession'
import {continuation} from './continuation'

type Step = {point: Vector2; spans: KnifeSpan[]}

export function Knife({
  controller,
  members,
  faces,
  viewport,
  close,
}: {
  members?: Member[]
  controller: SolidController
  faces: FaceSelection
  viewport: Viewport
  close: () => void
}) {
  const t = useT()
  const dialog = useRef<HTMLDialogElement>(null)
  const closeRef = useRef(close)
  closeRef.current = close
  const [status, report] = useState<ToolStatus>('idle')
  const [source] = useState(() => {
    const group = members ?? [{controller, faces}]
    const camera = viewport.camera()
    const rect = viewport.canvas.getBoundingClientRect()
    camera.updateWorldMatrix(true, false)
    const surfaces = group.map(({controller, faces}, index) => {
      const mesh = members ? faces.mesh : viewport.mesh
      mesh.updateWorldMatrix(true, false)
      const packet = controller.packet()
      if (!packet || !controller.isExact() || !mesh.matrixWorld.determinant())
        return
      return knifeSurface(packet, camera, mesh.matrixWorld, rect, index)
    })
    return {
      group,
      rect,
      surface: surfaces.every((s) => !!s) && knifeScene(surfaces),
      restore: faces.snapshot(),
      resume: continuation(group),
      session: knifeSession(group, () => closeRef.current(), report),
    }
  })
  const {surface, rect, session} = source
  const {preview, commit, cancel, frozen} = session
  const [steps, setSteps] = useState<Step[]>([])
  const [cursor, setCursor] = useState<Vector2>()
  const [rejected, setRejected] = useState(false)
  const last = steps[steps.length - 1]?.point
  const invalid = rejected || (steps.length >= 2 && status === 'invalid')
  const accept =
    steps.length >= 2 &&
    !invalid &&
    (status === 'pending' || status === 'ready')

  useLayoutEffect(() => {
    session.activate()
    if (!surface) return cancel()
    const unsubscribe = session.subscribe()
    window.addEventListener('blur', cancel)
    const el = dialog.current!
    faces.showPreviewEdges()
    el.showModal()
    el.focus()
    window.addEventListener('resize', cancel)
    return () => {
      window.removeEventListener('resize', cancel)
      window.removeEventListener('blur', cancel)
      unsubscribe()
      session.dispose()
      el.close()
      faces.stop()
      if (source.group.every((m) => m.controller.isExact())) {
        if (session.committed()) source.resume()
        else if (session.current()) source.restore()
      }
    }
  }, [surface, faces, source, session, cancel])
  useLayoutEffect(() => {
    if (status === 'ready' || status === 'invalid') faces.showPreviewEdges()
    else if (status === 'saving') faces.stop()
  }, [faces, status])

  function pick(e: React.MouseEvent) {
    if (!surface) return
    const p = new Vector2(e.clientX - rect.left, e.clientY - rect.top)
    if (steps.length > 2 && p.distanceTo(steps[0].point) <= 6)
      return steps[0].point
    return surface.pick(p)
  }

  function update(next: Step[]) {
    if (frozen()) return
    const paths = knifePaths(next.map((s) => s.spans))
    setRejected(false)
    setSteps(next)
    if (next.length >= 2 || steps.length >= 2)
      preview(paths.length ? paths : undefined)
  }

  function add(e: React.MouseEvent) {
    if (e.button !== 0 || !surface || frozen()) return
    dialog.current?.focus()
    const point = pick(e)
    if (!point) return setRejected(true)
    const spans = last ? surface.segment(last, point) : []
    if (!spans) return setRejected(true)
    update([...steps, {point, spans}])
  }

  return createPortal(
    <dialog
      ref={dialog}
      className="cs-sketch cs-gesture"
      data-viewport
      data-operation="knife"
      data-status={invalid ? 'invalid' : steps.length < 2 ? 'idle' : status}
      aria-label={t('pg.modeling.knife')}
      style={{
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height,
      }}
      onContextMenu={cancelOnRightClick}
      onCancel={(e) => {
        e.preventDefault()
        cancel()
      }}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.nativeEvent.isComposing) return
        if (e.key === 'Enter' && !(e.target instanceof HTMLButtonElement)) {
          e.preventDefault()
          if (accept) commit()
        } else if (e.key === 'Backspace') {
          e.preventDefault()
          update(steps.slice(0, -1))
        } else if (e.key === 'Escape') {
          e.preventDefault()
          cancel()
        }
      }}
    >
      <svg
        aria-hidden="true"
        onClick={add}
        onPointerMove={(e) => setCursor(pick(e))}
        onPointerLeave={() => setCursor(undefined)}
      >
        <polyline
          points={steps.map(({point: p}) => p.x + ',' + p.y).join(' ')}
          stroke={invalid ? '#ff7777' : '#80ffe2'}
          strokeWidth={2}
          fill="none"
        />
        {steps.map(({point: p}, i) => (
          <circle
            key={i}
            cx={p.x}
            cy={p.y}
            r={4}
            stroke="white"
            fill="#1b2629"
          />
        ))}
        {last && cursor && (
          <line
            x1={last.x}
            y1={last.y}
            x2={cursor.x}
            y2={cursor.y}
            stroke="white"
            strokeDasharray="5 4"
          />
        )}
        {cursor && (
          <circle
            cx={cursor.x}
            cy={cursor.y}
            r={6}
            stroke="#80ffe2"
            strokeWidth={2}
            fill="none"
          />
        )}
      </svg>
      <div className="cs-sketch-head">
        <div className="cs-sketch-tools">
          <strong>{t('pg.modeling.knife')}</strong>
          <output>{steps.length}</output>
          <button
            data-action="apply"
            data-primary
            disabled={!accept}
            onClick={commit}
          >
            {t('pg.modeling.apply')} ↵
          </button>
          <button data-action="cancel" onClick={cancel}>
            {t('pg.modeling.cancel')} Esc
          </button>
        </div>
        {invalid ? (
          <div role="alert">{t('pg.modeling.rejected')}</div>
        ) : (
          <span>
            {t(
              status === 'pending'
                ? 'pg.modeling.evaluating'
                : 'pg.modeling.knifeHelp',
            )}
          </span>
        )}
      </div>
    </dialog>,
    document.body,
  )
}
