import {CubeFocus} from '@phosphor-icons/react'
import {ToolApply, ToolCancel, ToolHint, ToolIcon} from './ModelToolbar'
import {ModelPanel} from './ModelPanel'
import {Input} from '../ui/controls'
import React, {useLayoutEffect, useRef, useState} from 'react'
import {useT} from '@dreamerbird/workbench/i18n'
import {editNumber} from '../viewportKeymap'
import type {Viewport} from './DirectEdit'
import type {Member} from './multiEdit'
import type {ToolRequest} from './operators'
import type {FaceSelection} from './selection'
import type {SolidController} from './commands'
import {continuation} from './continuation'
import {meshEditSession} from './meshSession'
import {editableTool} from './editableMeshTools'
import type {ToolStatus} from './useToolPreview'

export function MeshEdit({
  controller,
  members,
  viewport,
  faces,
  initialOp: op,
  edit,
  close,
}: Extract<ToolRequest, {group: 'meshEdit'}> & {
  members?: Member[]
  viewport: Viewport
  controller: SolidController
  faces: FaceSelection
  close: () => void
}) {
  const t = useT()
  const closeRef = useRef(close)
  closeRef.current = close
  const [status, report] = useState<ToolStatus>('idle')
  const [source] = useState(() => {
    const group = members ?? [{controller, faces}]
    const session = meshEditSession(
      group,
      op,
      edit,
      () => closeRef.current(),
      report,
    )
    return {
      group,
      resume: continuation(group, session.resultSelection),
      restore: faces.snapshot(),
      session,
    }
  })
  const {preview, commit, cancel, frozen} = source.session
  const slide = op === 'vertexSlide' || op === 'edgeSlide'
  const bevel = op === 'bevel'
  const continuous = (slide || bevel) && !edit
  const cuts = op === 'subdivideEdges'
  const distance = op === 'mergeDistance'
  const numeric = slide || cuts || distance || bevel
  const [value, set] = useState(
    String(
      edit?.amount ??
        (cuts ? 1 : distance ? 0.001 : bevel ? 0.05 : slide ? 0.25 : ''),
    ),
  )
  const typed = useRef('')
  function update(next: string) {
    if (frozen()) return
    set(next)
    preview(
      numeric
        ? next.trim() && Number.isFinite(Number(next))
          ? {amount: Number(next)}
          : undefined
        : {},
    )
  }
  useLayoutEffect(() => {
    const session = source.session
    session.activate()
    const unsubscribe = session.subscribe()
    window.addEventListener('blur', cancel)
    faces.stop()
    update(value)
    return () => {
      window.removeEventListener('blur', cancel)
      unsubscribe()
      session.dispose()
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
  // Slides and bevels accept canvas motion while their numeric field is docked.
  const mouse = useRef<number | undefined>(undefined)
  useLayoutEffect(() => {
    if (!continuous) return
    const canvas = viewport.canvas
    const move = (e: PointerEvent) => {
      if (typed.current || e.buttons || frozen()) return
      const dx = e.clientX - (mouse.current ?? e.clientX)
      mouse.current = e.clientX
      if (!dx) return
      const step = e.ctrlKey ? 10 : 1000
      const next =
        Math.round((Number(value) + dx / (e.shiftKey ? 2000 : 200)) * step) /
        step
      update(
        String(
          bevel
            ? Math.max(0.001, next)
            : Math.min(0.999, Math.max(-0.999, next)),
        ),
      )
    }
    const leave = () => {
      mouse.current = undefined
    }
    const confirm = (e: PointerEvent) => {
      if (e.button !== 0 || frozen()) return
      e.preventDefault()
      e.stopImmediatePropagation()
      commit()
    }
    const context = (e: MouseEvent) => {
      e.preventDefault()
      e.stopImmediatePropagation()
      cancel()
    }
    canvas.addEventListener('contextmenu', context, true)
    canvas.addEventListener('pointermove', move)
    canvas.addEventListener('pointerleave', leave)
    canvas.addEventListener('pointerdown', confirm, true)
    return () => {
      canvas.removeEventListener('contextmenu', context, true)
      canvas.removeEventListener('pointermove', move)
      canvas.removeEventListener('pointerleave', leave)
      canvas.removeEventListener('pointerdown', confirm, true)
    }
  })

  const key = source.session.editable ? editableTool(op)?.label : undefined
  const label = t('pg.modeling.' + (key ?? op))
  return (
    <ModelPanel
      tool={op}
      onConfirm={commit}
      dock={edit ? 'last' : 'toolbar'}
      className="cs-gesture cs-operator-menu cs-operator-adjust"
      data-mesh-edit={op}
      data-mesh-targets={source.session.count}
      data-status={status}
      data-adjust-last={edit?.id}
      aria-label={label}
      onDismiss={() => {
        cancel()
      }}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.nativeEvent.isComposing) return
        if (e.key === 'Enter' && !(e.target instanceof HTMLButtonElement)) {
          e.preventDefault()
          commit()
          return
        }
        if (
          !numeric ||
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
      onWheel={(e) => {
        if (cuts && !(e.target instanceof HTMLInputElement))
          update(
            String(
              Math.min(8, Math.max(1, Number(value) - Math.sign(e.deltaY))),
            ),
          )
      }}
    >
      <div style={{display: 'grid', gap: 8, padding: 8, minWidth: 210}}>
        {!edit ? (
          <>
            <ToolIcon icon={CubeFocus} label={label} />
            {members && ' × ' + source.session.count}
          </>
        ) : (
          <strong>
            {label}
            {members && ' × ' + source.session.count}
          </strong>
        )}
        {numeric && (
          <label>
            {t(
              'pg.modeling.' +
                (cuts
                  ? 'cutCount'
                  : distance
                    ? 'mergeThreshold'
                    : bevel
                      ? 'width'
                      : 'slideFactor'),
            )}
            <Input
              aria-label={label}
              type="number"
              min={cuts ? 1 : distance || bevel ? 0.000001 : -0.999}
              max={cuts ? 8 : distance ? 10000 : bevel ? undefined : 0.999}
              step={cuts ? 1 : distance ? 0.001 : 0.01}
              value={value}
              onChange={(e) => {
                typed.current = e.target.value
                update(e.target.value)
              }}
              style={edit ? {width: 90, marginLeft: 8} : undefined}
            />
          </label>
        )}
        {status === 'invalid' && (
          <span role="alert">{t('pg.modeling.rejected')}</span>
        )}
        {continuous ? (
          status !== 'invalid' && (
            <ToolHint>
              <span>Enter · {t('pg.lib.confirm')}</span>
              <span>Esc · {t('pg.modeling.cancel')}</span>
            </ToolHint>
          )
        ) : (
          <div className="cs-sketch-tools" style={{display: 'flex', gap: 6}}>
            <ToolApply
              disabled={status !== 'ready' && status !== 'pending'}
              onClick={commit}
            />
            <ToolCancel onClick={cancel} />
          </div>
        )}
      </div>
    </ModelPanel>
  )
}
