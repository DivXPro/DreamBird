import {isInsideStudioUi} from './undoShortcuts'
import {viewportChord} from './viewportKeymap'

export type BoxSelectRect = {
  left: number
  top: number
  width: number
  height: number
}

export type BoxSelectMode = 'add' | 'subtract' | 'replace'

/** Shared by viewport gestures and explicit Agent selection. Preserve active order. */
export function mergeObjectSelection<T>(
  current: readonly T[],
  hits: T[],
  mode: BoxSelectMode,
): T[] {
  if (mode === 'replace') return hits
  if (mode === 'add') return [...new Set([...current, ...hits])]
  const remove = new Set(hits)
  return current.filter((item) => !remove.has(item))
}

/** Shift-click toggles just the hit object, keeping the other objects in order. */
export function clickObjectSelection<T>(
  current: readonly T[],
  hit: T,
  shift: boolean,
) {
  if (!shift) return [hit]
  return mergeObjectSelection(
    current,
    [hit],
    current.includes(hit) ? 'subtract' : 'add',
  )
}

const MIN_DRAG_PX = 3

type ActiveDrag = {
  pointerId: number
  button: number
  startX: number
  startY: number
  direct?: boolean
  shiftKey?: boolean
}

function localPoint(canvas: HTMLCanvasElement, event: PointerEvent) {
  const rect = canvas.getBoundingClientRect()
  return {
    x: Math.min(rect.width, Math.max(0, event.clientX - rect.left)),
    y: Math.min(rect.height, Math.max(0, event.clientY - rect.top)),
  }
}

function dragRect(
  drag: ActiveDrag,
  canvas: HTMLCanvasElement,
  event: PointerEvent,
): BoxSelectRect | null {
  const {x, y} = localPoint(canvas, event)
  const width = Math.abs(x - drag.startX)
  const height = Math.abs(y - drag.startY)
  if (width < MIN_DRAG_PX || height < MIN_DRAG_PX) return null
  return {
    left: Math.min(x, drag.startX),
    top: Math.min(y, drag.startY),
    width,
    height,
  }
}

// Window capture records a possible box before the canvas controls see the
// press. A handle that actually starts a drag owns it until release.
export function claimGizmoDrag(canvas: HTMLCanvasElement) {
  canvas.dispatchEvent(new Event('studio-gizmo-drag-start'))
}

export function bindBoxSelect(
  canvas: HTMLCanvasElement,
  select: (rect: BoxSelectRect, mode: BoxSelectMode) => void,
  onRectChange: (rect: BoxSelectRect | null) => void,
  transforming: () => boolean = () => false,
): () => void {
  const view = canvas.ownerDocument.defaultView!
  let pointerOverCanvas = canvas.matches(':hover')
  let armed = false
  let active: ActiveDrag | null = null
  let pending: ActiveDrag | null = null
  const clearPending = () => {
    pending = null
  }
  let suppressClickButton: number | null = null
  let suppressContextMenu = false
  let previousCursor = ''

  const consume = (event: Event) => {
    event.preventDefault()
    event.stopImmediatePropagation()
  }
  const finish = () => {
    pending = null
    if (!armed && !active) return
    armed = false
    active = null
    canvas.style.cursor = previousCursor
    onRectChange(null)
  }
  const onPointerOver = (event: PointerEvent) => {
    pointerOverCanvas = event.target === canvas
  }
  const onPointerOut = (event: PointerEvent) => {
    if (event.target === canvas) pointerOverCanvas = false
  }
  const onKeyDown = (event: KeyboardEvent) => {
    if (transforming()) return
    if (event.code === 'Escape' && pending) {
      pending = null
      return
    }
    if (event.code === 'Escape' && (armed || active)) {
      consume(event)
      finish()
      return
    }
    const chord = viewportChord(event)
    if (armed || active) {
      if (chord && !event.ctrlKey && !event.code.startsWith('Shift'))
        consume(event)
      return
    }
    if (
      chord !== 'B' ||
      event.repeat ||
      !pointerOverCanvas ||
      isInsideStudioUi(event)
    ) {
      return
    }
    consume(event)
    armed = true
    previousCursor = canvas.style.cursor
    canvas.style.cursor = 'crosshair'
  }
  const onPointerDown = (event: PointerEvent) => {
    if (transforming()) return
    if (!active) suppressClickButton = null
    suppressContextMenu = false
    if (event.button !== 0) pending = null
    if (event.button === 2 && (armed || active)) {
      consume(event)
      suppressContextMenu = true
      finish()
      return
    }
    if (active) {
      consume(event)
      return
    }
    if (!armed) {
      if (
        event.target === canvas &&
        event.button === 0 &&
        !event.altKey &&
        !event.ctrlKey &&
        !event.metaKey
      ) {
        const {x, y} = localPoint(canvas, event)
        pending = {
          pointerId: event.pointerId,
          button: event.button,
          startX: x,
          startY: y,
          direct: true,
          shiftKey: event.shiftKey,
        }
      }
      return
    }
    if (event.target !== canvas) {
      finish()
      return
    }
    if (event.button !== 0 && event.button !== 1) return
    consume(event)
    const {x, y} = localPoint(canvas, event)
    armed = false
    active = {
      pointerId: event.pointerId,
      button: event.button,
      startX: x,
      startY: y,
    }
    suppressClickButton = event.button
  }
  const onPointerMove = (event: PointerEvent) => {
    if (pending?.pointerId === event.pointerId) {
      const box = dragRect(pending, canvas, event)
      if (!box) return
      if (transforming()) {
        pending = null
        return
      }
      previousCursor = canvas.style.cursor
      active = pending
      pending = null
      suppressClickButton = active.button
      canvas.style.cursor = 'crosshair'
    }
    if (active?.pointerId !== event.pointerId || !active) return
    consume(event)
    onRectChange(dragRect(active, canvas, event))
  }
  const onPointerUp = (event: PointerEvent) => {
    if (pending?.pointerId === event.pointerId) pending = null
    if (!active || active.pointerId !== event.pointerId) return
    // A direct press reached orbit/transform controls. Let them release
    // their document listeners, then swallow the synthetic click below.
    if (active.direct) event.preventDefault()
    else consume(event)
    const box = dragRect(active, canvas, event)
    const mode = active.direct
      ? active.shiftKey
        ? 'add'
        : 'replace'
      : active.button === 1 || event.shiftKey
        ? 'subtract'
        : 'add'
    finish()
    if (box) select(box, mode)
  }
  const onPointerCancel = (event: PointerEvent) => {
    if (pending?.pointerId === event.pointerId) pending = null
    if (active?.pointerId === event.pointerId) finish()
  }
  const onClick = (event: MouseEvent) => {
    if (
      suppressClickButton !== event.button ||
      (event.target !== canvas && event.detail === 0)
    ) {
      return
    }
    suppressClickButton = null
    consume(event)
  }
  const onContextMenu = (event: MouseEvent) => {
    if (!suppressContextMenu && !armed && !active) return
    suppressContextMenu = false
    consume(event)
    finish()
  }
  const onBlur = (event: Event) => {
    // The capture listener also sees the previously focused button blur
    // between pointerdown and the first move. Only leaving the window cancels.
    if (event.target !== view) return
    pointerOverCanvas = false
    finish()
  }
  canvas.addEventListener('studio-gizmo-drag-start', clearPending)
  const handlers = {
    pointerover: onPointerOver,
    pointerout: onPointerOut,
    keydown: onKeyDown,
    pointerdown: onPointerDown,
    pointermove: onPointerMove,
    pointerup: onPointerUp,
    pointercancel: onPointerCancel,
    click: onClick,
    auxclick: onClick,
    contextmenu: onContextMenu,
    blur: onBlur,
  }
  for (const [type, handler] of Object.entries(handlers)) {
    view.addEventListener(type, handler as EventListener, true)
  }
  return () => {
    canvas.removeEventListener('studio-gizmo-drag-start', clearPending)
    for (const [type, handler] of Object.entries(handlers)) {
      view.removeEventListener(type, handler as EventListener, true)
    }
    finish()
  }
}
