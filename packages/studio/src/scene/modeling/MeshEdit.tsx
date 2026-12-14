import React, {useLayoutEffect, useRef, useState} from 'react'
import {createPortal} from 'react-dom'
import {useT} from '@dreamerbird/studio/i18n'
import {editNumber} from '../viewportKeymap'
import {cancelOnRightClick} from './modalInput'
import {appendEffect, edgeEdit, faceEdit, type MeshEditEffect} from './document'
import type {ToolRequest} from './operators'
import type {FaceSelection} from './selection'
import type {Viewport} from './DirectEdit'
import type {SolidController} from './commands'
import {topologyOf} from './mesh'
import {referenceSelection} from './references'
import {useToolPreview} from './useToolPreview'

export function MeshEdit({
  controller,
  faces,
  viewport,
  initialOp: op,
  edit,
  close,
}: Extract<ToolRequest, {group: 'meshEdit'}> & {
  controller: SolidController
  faces: FaceSelection
  viewport: Viewport
  close: () => void
}) {
  const t = useT()
  const ref = useRef<HTMLDialogElement>(null)
  const {preview, commit, cancel, status, initial, revision, frozen} =
    useToolPreview(controller, close)
  const slide = op === 'vertexSlide' || op === 'edgeSlide'
  const cuts = op === 'subdivideEdges'
  const distance = op === 'mergeDistance'
  const [value, set] = useState(
    String(edit?.amount ?? (cuts ? 1 : distance ? 0.001 : slide ? 0.25 : '')),
  )
  const typed = useRef('')
  const [source] = useState(() => {
    const pick = faces.read()
    const parts = pick?.parts ?? []
    const anchors =
      edgeEdit(op) || faceEdit(op) ? parts.flat() : pick?.anchors ?? []
    const effect: MeshEditEffect = edit ?? {
      kind: 'meshEdit',
      op,
      ...referenceSelection(topologyOf(viewport.mesh.geometry), anchors),
      ...(faceEdit(op) ? {parts: parts.map((p) => p.length / 3)} : {}),
    }
    return {
      effect,
      restore: faces.snapshot(),
      stamp: controller.linkStamp(),
      time: controller.object.sheet.sequence.position,
    }
  })
  function update(next: string) {
    if (frozen()) return
    set(next)
    const effect =
      slide || cuts || distance
        ? {...source.effect, amount: Number(next)}
        : source.effect
    const shape = edit
      ? {
          ...initial.shape,
          effects: initial.shape.effects?.map((e) =>
            e.id === edit.id ? {...edit, ...effect} : e,
          ),
        }
      : appendEffect(initial.shape, effect)
    preview({...initial, shape})
  }
  useLayoutEffect(() => {
    const el = ref.current!
    el.showModal()
    el.focus()
    faces.stop()
    update(value)
    return () => {
      el.close()
      faces.stop()
      const current =
        controller.revision() === revision &&
        controller.linkStamp() === source.stamp &&
        controller.object.sheet.sequence.position === source.time
      if (current && controller.isExact()) source.restore()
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
        <strong>{label}</strong>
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
