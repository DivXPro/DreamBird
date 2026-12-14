import React, {useLayoutEffect, useRef, useState} from 'react'
import {createPortal} from 'react-dom'
import {Vector2} from 'three'
import {useT} from '@dreamerbird/studio/i18n'
import {
  axes,
  shortcuts,
  solveGesture,
  unit,
  type Gesture,
  type GestureInput,
} from './gesture'

// The input and projection stay relative to the start of the gesture.
// Preview packets can change the object offset or replace the entire mesh.
export function GestureDialog({
  gesture: g,
  close,
}: {
  gesture: Gesture
  close: () => void
}) {
  const t = useT()
  const {controller, tool, pivot, rect, revision} = g
  const dialog = useRef<HTMLDialogElement>(null)
  const [input, set] = useState<GestureInput>({
    axis: g.axis,
    digits: '',
    cursor: g.start,
    snap: false,
    fine: false,
  })
  const [status, report] = useState<'ready' | 'invalid' | 'pending'>('pending')
  const ended = useRef(false)
  const inputRef = useRef(input)
  const closeRef = useRef(close)
  closeRef.current = close
  const constrained = 'GRSK'.includes(tool)
  const label = t('pg.modeling.' + shortcuts[tool])
  const result = solveGesture(g, input)
  const axis = input.axis
  const guide =
    axis &&
    g.proj
      .axisDrag(g.center, unit(axis))
      .tangent.normalize()
      .multiplyScalar(rect.width + rect.height)
  useLayoutEffect(() => {
    const el = dialog.current!
    const view = el.ownerDocument.defaultView!
    let frame = 0,
      serial = 0
    let latest: ReturnType<typeof solveGesture> | undefined
    let valid = false
    const current = () =>
      controller.revision() === revision &&
      controller.linkStamp() === g.stamp &&
      controller.object.sheet.sequence.position === g.time
    function rollback() {
      if (
        controller.revision() === revision &&
        controller.read().status !== 'saving'
      )
        controller.cancel()
    }
    function finish(commit = false, restore = true) {
      if (ended.current) return
      ended.current = true
      g.faces.stop()
      view.cancelAnimationFrame(frame)
      const matches = current()
      if (commit && latest && valid && matches) {
        void controller.change(latest.solid, true, revision).catch(() => {})
      } else {
        rollback()
        if (restore && matches && controller.isExact()) g.restore()
      }
      closeRef.current()
    }
    function update(next: GestureInput) {
      // Releasing Ctrl or moving the pointer after a click must not replace
      // the last sample while its Worker reply is still pending.
      if (ended.current || confirm === serial) return
      inputRef.current = next
      set(next)
      const ticket = ++serial
      valid = false
      pending = true
      report('pending')
      view.cancelAnimationFrame(frame)
      frame = view.requestAnimationFrame(() => {
        if (!current()) {
          finish(false, false)
          return
        }
        const preview = solveGesture(g, next)
        latest = preview
        if (
          (next.digits && !Number.isFinite(Number(next.digits))) ||
          (tool === 'P' && preview.solid.shape === g.shape)
        ) {
          rejectPreview()
          return
        }
        void controller.previewEdit(preview.solid, revision).then(
          (ok) => {
            if (ticket !== serial || ended.current) return
            if (ok && current()) g.faces.showPreviewEdges()
            if (!ok) return rejectPreview()
            valid = true
            pending = false
            report('ready')
            if (confirm === ticket) finish(true)
          },
          () => {
            if (ticket === serial && !ended.current) rejectPreview()
          },
        )
      })
    }
    let confirm = -1
    let pending = false
    function rejectPreview() {
      confirm = -1
      pending = false
      report('invalid')
    }
    const accept = () => {
      if (valid) finish(true)
      else if (pending) confirm = serial
    }
    const cancel = () => finish()
    const key = (e: KeyboardEvent) => {
      if (
        e.isComposing ||
        e.metaKey ||
        e.altKey ||
        (e.ctrlKey && e.key !== 'Control')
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
      else if (constraint && constrained)
        update({
          ...prev,
          axis:
            prev.axis === constraint && (tool === 'G' || tool === 'S')
              ? undefined
              : constraint,
        })
      else if (e.key === 'Control' || e.key === 'Shift')
        update({...prev, snap: e.ctrlKey, fine: e.shiftKey})
      else if (e.key === 'Backspace')
        update({...prev, digits: prev.digits.slice(0, -1)})
      else if (e.key === '-')
        update({
          ...prev,
          digits: prev.digits.startsWith('-')
            ? prev.digits.slice(1)
            : '-' + prev.digits,
        })
      else if (/^[0-9.,]$/.test(e.key) && prev.digits.length < 14) {
        const digits = prev.digits + e.key.replace(',', '.')
        if (/^-?\d*\.?\d*$/.test(digits)) update({...prev, digits})
      }
    }
    const release = (e: KeyboardEvent) => {
      if (e.key === 'Control' || e.key === 'Shift')
        update({...inputRef.current, snap: e.ctrlKey, fine: e.shiftKey})
    }
    const move = (e: PointerEvent) => {
      if (e.target !== el && !(e.target instanceof SVGElement)) return
      const prev = inputRef.current
      if (prev.digits) return
      update({
        ...prev,
        cursor: new Vector2(e.clientX - rect.left, e.clientY - rect.top),
        snap: e.ctrlKey,
        fine: e.shiftKey,
      })
    }
    const choose = (e: MouseEvent) => {
      const action = (e.target as Element).closest('button')?.dataset.action
      if (action === 'cancel') cancel()
      else if (
        action === 'apply' ||
        e.target === el ||
        e.target instanceof SVGElement
      )
        accept()
      else {
        const axis = axes.find((a) => a === action)
        if (axis)
          update({
            ...inputRef.current,
            axis:
              inputRef.current.axis === axis && (tool === 'G' || tool === 'S')
                ? undefined
                : axis,
          })
      }
    }
    const context = (e: MouseEvent) => {
      e.preventDefault()
      cancel()
    }
    const blur = (e: Event) => {
      if (e.target === view) cancel()
    }
    const changed = () => {
      if (!current()) finish(false, false)
    }
    const unsubscribe = controller.subscribe(changed)
    el.showModal()
    el.focus()
    view.addEventListener('keydown', key, true)
    view.addEventListener('keyup', release, true)
    view.addEventListener('blur', blur)
    view.addEventListener('resize', cancel)
    el.addEventListener('pointermove', move)
    el.addEventListener('click', choose)
    el.addEventListener('contextmenu', context)
    el.addEventListener('cancel', cancel)
    if (tool === 'K' || tool === 'L') update(inputRef.current)
    return () => {
      unsubscribe()
      view.cancelAnimationFrame(frame)
      view.removeEventListener('keydown', key, true)
      view.removeEventListener('keyup', release, true)
      view.removeEventListener('blur', blur)
      view.removeEventListener('resize', cancel)
      el.removeEventListener('pointermove', move)
      el.removeEventListener('click', choose)
      el.removeEventListener('contextmenu', context)
      el.removeEventListener('cancel', cancel)
      el.close()
      if (!ended.current) rollback()
    }
  }, [g, controller, revision, rect, tool, constrained])
  return createPortal(
    <dialog
      className="cs-sketch cs-gesture"
      data-viewport
      data-gesture={tool}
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
        {guide && axis && (
          <line
            x1={pivot.x - guide.x}
            x2={pivot.x + guide.x}
            y1={pivot.y - guide.y}
            y2={pivot.y + guide.y}
            stroke={{X: '#ff7979', Y: '#52de99', Z: '#6aa7ff'}[axis]}
            strokeWidth={1.5}
          />
        )}
        <line
          x1={pivot.x}
          y1={pivot.y}
          x2={input.cursor.x}
          y2={input.cursor.y}
          stroke="#fff"
          strokeDasharray="5 4"
        />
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
          {constrained &&
            axes.map((a) => (
              <button key={a} data-action={a} aria-pressed={axis === a}>
                {a}
              </button>
            ))}
          <output>{result.value}</output>
          {input.snap && (
            <span>
              {t(
                result.target
                  ? 'pg.modeling.snapVertex'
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
