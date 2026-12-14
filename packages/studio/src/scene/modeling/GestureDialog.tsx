import {transformWires} from './duplicate'
import {patchSettings, setTransformStatus} from '../viewportSettings'
import {editNumber} from '../viewportKeymap'
import React, {useLayoutEffect, useRef, useState} from 'react'
import {createPortal} from 'react-dom'
import {Vector2, Vector3} from 'three'
import {operator} from './operators'
import {previewSession, type ToolStatus} from './useToolPreview'
import {changeTogether} from './commands'
import {groupEdits, type MeshGesture} from './multiEdit'
import {useT} from '@dreamerbird/studio/i18n'
import {
  axes,
  solveGesture,
  gestureBasis,
  constrainGesture,
  unit,
  type GestureInput,
} from './gesture'

// The input and projection stay relative to the start of the gesture.
// Preview packets can change the object offset or replace the entire mesh.
export function GestureDialog({
  gesture: g,
  close,
}: {
  gesture: MeshGesture
  close: (slide?: 'edgeSlide' | 'vertexSlide') => void
}) {
  const t = useT()
  const {controller, tool, pivot, rect} = g
  const dialog = useRef<HTMLDialogElement>(null)
  const proportional = g.transform && !g.duplicate && g.settings.proportional
  const [input, set] = useState<GestureInput>({
    axis: g.axis,
    digits: '',
    cursor: g.start,
    snap: g.transform && g.settings.snap,
    fine: false,
    segments: 4,
    radius: proportional ? g.settings.radius ?? 1 : undefined,
  })
  const [status, report] = useState<ToolStatus>('idle')
  const inputRef = useRef(input)
  const closeRef = useRef(close)
  closeRef.current = close
  const constrained = 'GRSK'.includes(tool)
  const label = t(
    'pg.modeling.' +
      (g.duplicate ? 'mesh.duplicateMove' : operator(tool).label),
  )
  const [result, setResult] = useState(() => solveGesture(g, input))
  const local = input.local ?? g.settings.orientation === 'local'
  const inverse = gestureBasis(g, input).clone().invert()
  useLayoutEffect(() => {
    if (!g.transform) return
    const axis = input.plane
      ? axes.filter((a) => a !== input.plane).join('')
      : input.axis
    setTransformStatus(g.canvas, {
      mode: tool === 'G' ? 'translate' : tool === 'R' ? 'rotate' : 'scale',
      axis: axis && axis + (local ? '′' : ''),
      value: result.statusValue,
      snap: input.snap,
      fine: input.fine,
    })
  }, [g, tool, input, local, result.statusValue])
  const axis = input.axis
  const radius =
    input.radius &&
    g.proj
      .project(
        g.center
          .clone()
          .add(
            new Vector3(input.radius, 0, 0).applyMatrix3(
              g.view.clone().invert(),
            ),
          ),
      )
      .distanceTo(pivot)
  const guides = axes
    .filter((a) => (input.plane ? a !== input.plane : a === axis))
    .map((a) => ({
      axis: a,
      guide: g.proj
        .axisDrag(g.center, unit(a).applyMatrix3(inverse))
        .tangent.normalize()
        .multiplyScalar(rect.width + rect.height),
    }))
  useLayoutEffect(() => {
    const el = dialog.current!
    const view = el.ownerDocument.defaultView!
    const members = g.members ?? [g]
    let slide: 'edgeSlide' | 'vertexSlide' | undefined
    const current = () =>
      members.every(
        (m) =>
          m.controller.revision() === m.revision &&
          m.controller.linkStamp() === m.stamp &&
          m.controller.object.sheet.sequence.position === m.time,
      )
    let committed = false
    let resultStep: ReturnType<typeof solveGesture>['step']
    const finish = () => {
      g.faces.stop()
      if (members.every((m) => m.controller.isExact())) {
        if (current()) g.restore()
        else if (committed)
          g.resume?.(
            g.duplicate && resultStep?.tool === 'G'
              ? resultStep.delta
              : undefined,
          )
      }
      closeRef.current(slide)
    }
    const progress = (next: ToolStatus) => {
      if (next === 'ready') g.faces.showPreviewEdges()
      if (next === 'saving') g.faces.stop()
      report(next)
    }
    const session = previewSession<ReturnType<typeof solveGesture>>(
      current,
      () => {
        for (const m of members)
          if (m.controller.revision() === m.revision) m.controller.cancel()
      },
      async ({solid, step}, exact, active) => {
        const edits = g.members
          ? groupEdits(g, solid, step)
          : [{controller, solid, revision: g.revision}]
        if (g.transform && !g.duplicate) {
          for (const edit of edits) {
            const member = members.find((m) => m.controller === edit.controller)
            if (!member?.wirePick) continue
            const shape = transformWires(member, edit.solid.shape)
            if (!shape) {
              edits.length = 0
              break
            }
            edit.solid = {...edit.solid, shape}
          }
        }
        if (!edits.length)
          for (const m of members)
            if (m.controller.revision() === m.revision) m.controller.cancel()
        const ok = await changeTogether(edits, exact, active)
        committed = ok && exact
        if (committed) resultStep = step
        return ok
      },
      finish,
      progress,
      true,
    )
    const {cancel, commit: accept} = session
    function update(next: GestureInput) {
      if (session.frozen()) return
      if (!current()) return cancel()
      inputRef.current = next
      set(next)
      const solved = solveGesture(g, next)
      setResult(solved)
      const {solid} = solved
      const invalid =
        (next.digits && !Number.isFinite(Number(next.digits))) ||
        ((tool === 'P' || g.duplicate) && solid.shape === g.shape)
      session.preview(invalid ? undefined : solved)
    }
    const fixed = 'TJF'.includes(tool)
    function adjust(step: number) {
      const prev = inputRef.current
      if (prev.radius !== undefined) {
        const radius = Math.min(
          10000,
          Math.max(0.001, Number((prev.radius * 1.2 ** step).toPrecision(5))),
        )
        patchSettings(g.canvas, {radius})
        update({...prev, radius})
      }
      if (tool === 'B')
        update({
          ...prev,
          segments: Math.min(16, Math.max(1, (prev.segments ?? 4) + step)),
        })
      if (tool === 'E' || tool === 'I')
        update({
          ...prev,
          companion: Math.max(
            0,
            Number(
              (
                (prev.companion ?? 0) +
                step * (prev.fine ? 0.001 : 0.01)
              ).toFixed(4),
            ),
          ),
        })
    }
    const wheel = (e: WheelEvent) => {
      if ((!proportional && !'BEI'.includes(tool)) || !e.deltaY) return
      e.preventDefault()
      adjust(-Math.sign(e.deltaY))
    }
    const snapping = (ctrl: boolean) =>
      (g.transform && g.settings.snap) !== ctrl
    function constrain(a: (typeof axes)[number], shift: boolean) {
      update(constrainGesture(g, inputRef.current, a, shift))
    }
    const key = (e: KeyboardEvent) => {
      if (
        e.isComposing ||
        e.metaKey ||
        e.altKey ||
        (e.ctrlKey &&
          e.key !== 'Control' &&
          e.key !== 'Shift' &&
          !axes.some((a) => a === e.key.toUpperCase()))
      )
        return
      const prev = inputRef.current
      const name = e.key.toUpperCase()
      const constraint = axes.find((k) => k === name)
      if (e.key === 'Tab') return
      if (
        e.key === 'Enter' &&
        e.target instanceof HTMLButtonElement &&
        e.target.matches(':focus-visible') &&
        !prev.digits
      )
        return
      e.stopImmediatePropagation()
      e.preventDefault()
      if (e.key === 'Escape') cancel()
      else if (e.key === 'Enter') accept()
      else if (
        name === 'G' &&
        tool === 'G' &&
        !g.duplicate &&
        !g.wirePick &&
        !e.repeat &&
        !session.frozen() &&
        g.pick.mode !== 'face'
      ) {
        slide = g.pick.mode === 'edge' ? 'edgeSlide' : 'vertexSlide'
        cancel()
      } else if (fixed) return
      else if (name === 'ARROWUP' || name === 'ARROWDOWN')
        adjust(name === 'ARROWUP' ? 1 : -1)
      else if (constraint && constrained) {
        if (!e.repeat) constrain(constraint, e.shiftKey)
      } else if (e.key === 'Control' || e.key === 'Shift')
        update({...prev, snap: snapping(e.ctrlKey), fine: e.shiftKey})
      else {
        const digits = editNumber(prev.digits, e.key)
        if (digits !== undefined) update({...prev, digits})
      }
    }
    const release = (e: KeyboardEvent) => {
      if (e.key === 'Control' || e.key === 'Shift')
        update({
          ...inputRef.current,
          snap: snapping(e.ctrlKey),
          fine: e.shiftKey,
        })
    }
    const move = (e: PointerEvent) => {
      if (e.target !== el && !(e.target instanceof SVGElement)) return
      const prev = inputRef.current
      if (prev.digits || fixed) return
      update({
        ...prev,
        cursor: new Vector2(e.clientX - rect.left, e.clientY - rect.top),
        snap: snapping(e.ctrlKey),
        fine: e.shiftKey,
      })
    }
    const choose = (e: MouseEvent) => {
      const action = (e.target as Element).closest('button')?.dataset.action
      if (action === 'more' || action === 'less')
        adjust(action === 'more' ? 1 : -1)
      else if (action === 'cancel') cancel()
      else if (
        action === 'apply' ||
        e.target === el ||
        e.target instanceof SVGElement
      )
        accept()
      else {
        const axis = axes.find((a) => a === action)
        if (axis) constrain(axis, e.shiftKey)
      }
    }
    const context = (e: MouseEvent) => {
      e.preventDefault()
      cancel()
    }
    const blur = (e: Event) => {
      if (e.target === view) cancel()
    }
    const unsubscribers = members.map((m) =>
      m.controller.subscribe(() => {
        if (
          !session.frozen() &&
          (!current() || m.controller.read().status !== 'ready')
        )
          cancel()
      }),
    )
    el.showModal()
    el.focus()
    view.addEventListener('keydown', key, true)
    view.addEventListener('keyup', release, true)
    view.addEventListener('blur', blur)
    view.addEventListener('resize', cancel)
    el.addEventListener('wheel', wheel, {passive: false})
    el.addEventListener('pointermove', move)
    el.addEventListener('click', choose)
    el.addEventListener('contextmenu', context)
    el.addEventListener('cancel', cancel)
    if (fixed || tool === 'K' || tool === 'L') update(inputRef.current)
    return () => {
      if (g.transform) setTransformStatus(g.canvas, null)
      unsubscribers.forEach((off) => off())
      session.dispose()
      view.removeEventListener('keydown', key, true)
      view.removeEventListener('keyup', release, true)
      view.removeEventListener('blur', blur)
      view.removeEventListener('resize', cancel)
      el.removeEventListener('wheel', wheel)
      el.removeEventListener('pointermove', move)
      el.removeEventListener('click', choose)
      el.removeEventListener('contextmenu', context)
      el.removeEventListener('cancel', cancel)
      el.close()
    }
  }, [g, controller, rect, tool, constrained, proportional])
  return createPortal(
    <dialog
      className="cs-sketch cs-gesture"
      data-viewport
      data-gesture={tool}
      data-duplicate={g.duplicate || undefined}
      data-mesh-targets={g.members?.length}
      data-status={status}
      aria-label={label}
      ref={dialog}
      style={{
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height,
      }}
    >
      <svg aria-hidden="true">
        {guides.map(({guide, axis}) => (
          <line
            key={axis}
            x1={pivot.x - guide.x}
            x2={pivot.x + guide.x}
            y1={pivot.y - guide.y}
            y2={pivot.y + guide.y}
            stroke={{X: '#ff7979', Y: '#52de99', Z: '#6aa7ff'}[axis]}
            strokeWidth={1.5}
          />
        ))}
        <line
          x1={pivot.x}
          y1={pivot.y}
          x2={input.cursor.x}
          y2={input.cursor.y}
          stroke="#fff"
          strokeDasharray="5 4"
        />
        {radius !== undefined && Number.isFinite(radius) && (
          <circle
            cx={pivot.x}
            cy={pivot.y}
            r={radius}
            stroke="#d8e8ff"
            fill="none"
            strokeDasharray="4 3"
          />
        )}
        <circle cx={pivot.x} cy={pivot.y} r={4} stroke="white" fill="#1b2629" />
        {result.target && (
          <circle
            cx={result.target.x}
            cy={result.target.y}
            r={8}
            stroke="#80ffe2"
            strokeWidth={2}
            fill="none"
          />
        )}
      </svg>
      <div className="cs-sketch-head">
        <div className="cs-sketch-tools">
          <strong>{label}</strong>
          {g.duplicate && <span>{t('pg.modeling.mesh.duplicateHelp')}</span>}
          {constrained &&
            axes.map((a) => (
              <button
                key={a}
                data-action={a}
                aria-pressed={input.plane ? input.plane !== a : axis === a}
              >
                {a}
              </button>
            ))}
          {input.plane && (
            <span data-plane={input.plane}>Shift+{input.plane}</span>
          )}
          {g.transform && (axis || input.plane) && (
            <span data-orientation={local ? 'local' : 'global'}>
              {t(local ? 'pg.viewport.local' : 'pg.viewport.global')}
            </span>
          )}
          <output>{result.value}</output>
          {(proportional || 'BEI'.includes(tool)) && (
            <>
              <span>
                {t(
                  'pg.modeling.' +
                    (proportional
                      ? 'proportional'
                      : tool === 'B'
                        ? 'segments'
                        : tool === 'E'
                          ? 'inset'
                          : 'raise'),
                )}
              </span>
              <button data-action="less" aria-label="− ↓">
                −
              </button>
              <output>
                {tool === 'B'
                  ? input.segments
                  : (input.radius ?? input.companion ?? 0) + ' m'}
              </output>
              <button data-action="more" aria-label="+ ↑">
                +
              </button>
            </>
          )}
          {input.snap && (
            <span>
              {t(
                g.transform
                  ? 'pg.viewport.' +
                      (tool === 'G' ? g.settings.snapTarget : 'increment')
                  : 'pg.modeling.snapGrid',
              )}
            </span>
          )}
          <button
            data-action="apply"
            data-primary
            disabled={status !== 'ready'}
          >
            {t('pg.modeling.apply')} ↵
          </button>
          <button data-action="cancel">{t('pg.modeling.cancel')} Esc</button>
        </div>
        {status === 'invalid' ? (
          <div role="alert">{t('pg.modeling.rejected')}</div>
        ) : (
          <span>
            Ctrl · {t('pg.modeling.snap')}　Shift × 0.1　
            {status === 'pending' &&
            (input.digits || tool === 'K' || tool === 'L')
              ? t('pg.modeling.evaluating')
              : ''}
          </span>
        )}
      </div>
    </dialog>,
    document.body,
  )
}
