import {useEffect, useRef, useState} from 'react'
import type React from 'react'
import {resolveSelection, selectionId} from './batch'
import type {ActionEditorKeyRef} from './keys'
import type {ActionEditorSession} from './session'

function additive(event: React.MouseEvent) {
  return event.shiftKey || event.ctrlKey || event.metaKey
}

type Origin = {x: number; y: number; id: number}
type Gesture = Origin &
  (
    | {
        type: 'keys'
        width: number
        anchor: number
        refs: ActionEditorKeyRef[]
        min: number
        max: number
        delta?: number
      }
    | {type: 'box'; append: boolean}
  )
type Box = {left: number; top: number; width: number; height: number}

function rectangle(start: Origin, event: React.PointerEvent): Box {
  return {
    left: Math.min(start.x, event.clientX),
    top: Math.min(start.y, event.clientY),
    width: Math.abs(start.x - event.clientX),
    height: Math.abs(start.y - event.clientY),
  }
}

export function useKeySelection(
  session: ActionEditorSession,
  locked: boolean | undefined,
  setMoveError: (error: boolean) => void,
) {
  const tracks = useRef<HTMLDivElement>(null)
  const pointer = useRef<Gesture | null>(null)
  const suppressClick = useRef(false)
  const [box, setBox] = useState<Box>()
  const [preview, setPreview] = useState<{ids: Set<string>; delta: number}>()
  const {selectedKeys} = session.getSnapshot()
  const selected = new Set(selectedKeys.map(selectionId))

  function cancel() {
    if (!pointer.current) return false
    pointer.current = null
    suppressClick.current = true
    setPreview(undefined)
    setBox(undefined)
    return true
  }
  useEffect(() => {
    cancel()
  }, [locked, session])

  function startBox(event: React.PointerEvent<HTMLDivElement>) {
    if (
      locked ||
      event.button !== 0 ||
      event.currentTarget !== event.target ||
      pointer.current
    )
      return
    event.currentTarget
      .closest<HTMLElement>('.cs-action-timeline')
      ?.focus({preventScroll: true})
    pointer.current = {
      type: 'box',
      append: additive(event),
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
    }
    setMoveError(false)
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  function finishBox(
    gesture: Origin & {append: boolean},
    event: React.PointerEvent,
  ) {
    const area = rectangle(gesture, event)
    const refs = gesture.append ? [...selectedKeys] : []
    if (area.width >= 3 || area.height >= 3) {
      for (const node of tracks.current!.querySelectorAll<HTMLElement>(
        '[data-key-ref]',
      )) {
        const rect = node.getBoundingClientRect()
        const x = rect.left + rect.width / 2
        const y = rect.top + rect.height / 2
        if (
          x >= area.left &&
          x <= area.left + area.width &&
          y >= area.top &&
          y <= area.top + area.height
        ) {
          refs.push(JSON.parse(node.dataset.keyRef!))
        }
      }
    }
    session.selectKeys(refs)
  }

  function keyProps(ref: ActionEditorKeyRef, timeMs: number) {
    const token = selectionId(ref)
    const pressed = selected.has(token)
    return {
      'aria-pressed': pressed,
      'data-key-ref': JSON.stringify(ref),
      onClick(event: React.MouseEvent<HTMLButtonElement>) {
        if (locked || (event.detail && suppressClick.current)) return
        session.selectKey(ref, additive(event))
      },
      onPointerDown(event: React.PointerEvent<HTMLButtonElement>) {
        if (locked || event.button !== 0 || pointer.current) return
        suppressClick.current = false
        setMoveError(false)
        const width =
          event.currentTarget.parentElement!.getBoundingClientRect().width
        if (!width) return
        const refs =
          pressed || additive(event)
            ? [...selectedKeys.filter((key) => selectionId(key) !== token), ref]
            : [ref]
        const keys = resolveSelection(refs, session.getChannel)
        if (!keys) return
        pointer.current = {
          type: 'keys',
          id: event.pointerId,
          x: event.clientX,
          y: event.clientY,
          anchor: timeMs,
          width,
          refs,
          min: keys.reduce((min, {key}) => Math.min(min, key.timeMs), Infinity),
          max: keys.reduce((max, {key}) => Math.max(max, key.timeMs), 0),
        }
        event.currentTarget.setPointerCapture(event.pointerId)
      },
    }
  }

  function move(event: React.PointerEvent) {
    const gesture = pointer.current
    if (locked || !gesture || gesture.id !== event.pointerId) return
    if (gesture.type === 'box') {
      const rect = rectangle(gesture, event)
      const origin = tracks.current!.getBoundingClientRect()
      setBox({
        ...rect,
        left: rect.left - origin.left,
        top: rect.top - origin.top,
      })
      return
    }
    const dx = event.clientX - gesture.x
    if (gesture.delta === undefined && Math.abs(dx) < 3) return
    const {durationMs} = session
    const raw = gesture.anchor + (dx * durationMs) / gesture.width
    const snapped = session.snapTime(raw) - gesture.anchor
    gesture.delta = Math.min(
      durationMs - gesture.max,
      Math.max(-gesture.min, snapped),
    )
    setPreview({
      ids: new Set(gesture.refs.map(selectionId)),
      delta: gesture.delta,
    })
  }

  function end(event: React.PointerEvent) {
    const gesture = pointer.current
    if (!gesture || gesture.id !== event.pointerId) return
    cancel()
    if (locked) return
    if (gesture.type === 'box') finishBox(gesture, event)
    else if (gesture.delta === undefined) suppressClick.current = false
    else if (session.selectKeys(gesture.refs)) {
      setMoveError(
        !(event.altKey
          ? session.duplicateKeys(gesture.delta)
          : session.moveKeys(gesture.delta)),
      )
    }
  }

  return {
    cancel,
    box,
    startBox,
    keyProps,
    trackProps: {
      ref: tracks,
      onPointerMove: move,
      onPointerUp: end,
      onLostPointerCapture: cancel,
      onPointerCancel: cancel,
    },
    previewTime: (ref: ActionEditorKeyRef, timeMs: number) =>
      preview?.ids.has(selectionId(ref)) ? timeMs + preview.delta : timeMs,
  }
}
