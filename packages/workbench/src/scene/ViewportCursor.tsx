import React, {useLayoutEffect, useMemo, type RefObject} from 'react'
import {useFrame, useThree} from '@react-three/fiber'
import {Vector3} from 'three'
import {grabInProgress} from './modalGrab'
import {
  patchSettings,
  readSettings,
  useViewportSettings,
} from './viewportSettings'
import {cursorPoint} from './viewportSnap'

type Props = {marker: RefObject<SVGSVGElement | null>}

// DOM overlay keeps the reticle pixel-sized and outside Three's picking,
// offscreen rendering, camera previews and exported frames.
export function CursorMarker({marker}: Props) {
  return (
    <svg
      ref={marker}
      aria-hidden="true"
      width="27"
      height="27"
      style={{
        position: 'absolute',
        top: 0,
        left: 0,
        zIndex: 1,
        pointerEvents: 'none',
        visibility: 'hidden',
      }}
    >
      <g transform="translate(13.5 13.5)" fill="none">
        <path d="M-13 0H13 M0 -13V13" stroke="#16161a" />
        <circle r={8} stroke="#16161a" strokeWidth={4} />
        <circle r={8} stroke="white" strokeWidth={2} />
        <circle
          r={8}
          stroke="#f24a54"
          strokeWidth={2}
          strokeDasharray="6.283 6.283"
        />
      </g>
    </svg>
  )
}

export function ViewportCursor({marker}: Props) {
  const canvas = useThree((s) => s.gl.domElement)
  const camera = useThree((s) => s.camera)
  const scene = useThree((s) => s.scene)
  const invalidate = useThree((s) => s.invalidate)
  const {cursor} = useViewportSettings(canvas)
  const point = useMemo(() => new Vector3(), [])
  useLayoutEffect(() => {
    invalidate()
  }, [invalidate, cursor])
  useFrame(({size}) => {
    const el = marker.current
    if (!el) return
    point.fromArray(cursor).project(camera)
    if (
      Math.max(Math.abs(point.x), Math.abs(point.y), Math.abs(point.z)) <= 1
    ) {
      el.style.transform =
        'translate(' +
        (((point.x + 1) * size.width) / 2 - 13.5) +
        'px,' +
        (((1 - point.y) * size.height) / 2 - 13.5) +
        'px)'
      el.style.visibility = 'visible'
    } else el.style.visibility = 'hidden'
  })
  useLayoutEffect(() => {
    function place(event: PointerEvent) {
      if (
        event.button !== 2 ||
        !event.shiftKey ||
        event.altKey ||
        event.metaKey ||
        event.defaultPrevented ||
        grabInProgress()
      )
        return
      event.preventDefault()
      event.stopImmediatePropagation()
      const world = cursorPoint(
        scene,
        camera,
        canvas,
        event,
        readSettings(canvas),
      )
      if (world) patchSettings(canvas, {cursor: world.toArray()})
    }
    function menu(event: MouseEvent) {
      if (!event.shiftKey || event.altKey || event.metaKey) return
      event.preventDefault()
      event.stopImmediatePropagation()
    }
    canvas.addEventListener('pointerdown', place, true)
    canvas.addEventListener('contextmenu', menu, true)
    return () => {
      canvas.removeEventListener('pointerdown', place, true)
      canvas.removeEventListener('contextmenu', menu, true)
    }
  }, [canvas, camera, scene])
  return null
}
