import React, {useLayoutEffect, useRef, useState} from 'react'
import {createPortal} from 'react-dom'
import {Vector2} from 'three'
import {useT} from '@dreamerbird/studio/i18n'
import type {SolidController} from './commands'
import type {Viewport} from './DirectEdit'
import type {FaceSelection} from './selection'
import {appendEffect} from './document'
import {knifeSurface, type KnifePoint} from './knifePath'
import {cancelOnRightClick} from './modalInput'
import {useToolPreview} from './useToolPreview'

type Step = {point: KnifePoint; anchors: number[]}

export function Knife({
  controller,
  faces,
  viewport,
  close,
}: {
  controller: SolidController
  faces: FaceSelection
  viewport: Viewport
  close: () => void
}) {
  const t = useT()
  const dialog = useRef<HTMLDialogElement>(null)
  const [{surface, rect, restore, stamp, time}] = useState(() => {
    const {mesh, canvas} = viewport
    const camera = viewport.camera()
    const rect = canvas.getBoundingClientRect()
    mesh.updateWorldMatrix(true, false)
    camera.updateWorldMatrix(true, false)
    const packet = controller.packet()
    return {
      rect,
      surface:
        packet &&
        controller.isExact() &&
        knifeSurface(packet, camera, mesh.matrixWorld, rect),
      restore: faces.snapshot(),
      stamp: controller.linkStamp(),
      time: controller.object.sheet.sequence.position,
    }
  })
  const {initial, revision, preview, commit, cancel, status, frozen} =
    useToolPreview(controller, close)
  const [steps, setSteps] = useState<Step[]>([])
  const [cursor, setCursor] = useState<KnifePoint>()
  const [rejected, setRejected] = useState(false)
  const last = steps[steps.length - 1]?.point
  const invalid = rejected || (steps.length >= 2 && status === 'invalid')
  const accept =
    steps.length >= 2 &&
    !invalid &&
    (status === 'pending' || status === 'ready')

  useLayoutEffect(() => {
    if (!surface) return cancel()
    const el = dialog.current!
    faces.showPreviewEdges()
    el.showModal()
    el.focus()
    window.addEventListener('resize', cancel)
    return () => {
      window.removeEventListener('resize', cancel)
      el.close()
      faces.stop()
      if (
        controller.revision() === revision &&
        controller.linkStamp() === stamp &&
        controller.object.sheet.sequence.position === time &&
        controller.isExact()
      )
        restore()
    }
  }, [surface, faces, controller, revision, stamp, time, restore, cancel])
  useLayoutEffect(() => {
    if (status === 'ready' || status === 'invalid') faces.showPreviewEdges()
    else if (status === 'saving') faces.stop()
  }, [faces, status])

  function pick(e: React.MouseEvent) {
    if (!surface) return
    const p = new Vector2(e.clientX - rect.left, e.clientY - rect.top)
    if (steps.length > 2 && p.distanceTo(steps[0].point.screen) <= 6)
      return steps[0].point
    return surface.pick(p)
  }

  function update(next: Step[]) {
    if (frozen()) return
    const anchors = next.flatMap((step) => step.anchors)
    if (anchors.length > 512 * 3) return setRejected(true)
    setRejected(false)
    setSteps(next)
    if (next.length >= 2)
      preview({
        ...initial,
        shape: appendEffect(initial.shape, {
          kind: 'meshEdit',
          op: 'knife',
          anchors,
        }),
      })
    else if (steps.length >= 2) preview(undefined)
  }

  function add(e: React.MouseEvent) {
    if (e.button !== 0 || !surface || frozen()) return
    dialog.current?.focus()
    const point = pick(e)
    if (!point) return setRejected(true)
    const span = last ? surface.segment(last, point) : [point.local]
    if (!span) return setRejected(true)
    update([...steps, {point, anchors: span.flatMap((v) => v.toArray())}])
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
          points={steps
            .map(({point: {screen: p}}) => p.x + ',' + p.y)
            .join(' ')}
          stroke={invalid ? '#ff7777' : '#80ffe2'}
          strokeWidth={2}
          fill="none"
        />
        {steps.map(({point: {screen: p}}, i) => (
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
            x1={last.screen.x}
            y1={last.screen.y}
            x2={cursor.screen.x}
            y2={cursor.screen.y}
            stroke="white"
            strokeDasharray="5 4"
          />
        )}
        {cursor && (
          <circle
            cx={cursor.screen.x}
            cy={cursor.screen.y}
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
