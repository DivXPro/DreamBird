import {registerShortcuts} from './interaction'
import React, {useEffect, useMemo, useRef} from 'react'
import {useFrame, useThree} from '@react-three/fiber'
import {Raycaster, type Mesh, type Vector3} from 'three'
import {computeDropPoint} from './dropPoint'
import {getPlacementSurfaces} from './PlacementManager'
import {createPathMarkerSizer, PATH_MARKER_SIZE_PX} from './pathMarker'
import {registerEditorOnly} from './editorOnly'

export function PathDrawRig({
  onPoint,
  onFinish,
  onCancel,
}: {
  onPoint: (point: Vector3) => void
  onFinish: () => void
  onCancel?: () => void
}) {
  const camera = useThree((s) => s.camera)
  const el = useThree((s) => s.gl.domElement)
  const invalidate = useThree((s) => s.invalidate)
  const marker = useRef<Mesh>(null!)
  const prepareMarkers = useMemo(createPathMarkerSizer, [])
  useFrame(({size}) => {
    const node = marker.current
    if (!node.visible || !node.parent) return
    const resize = prepareMarkers(node.parent, camera, size.height)
    resize(node, PATH_MARKER_SIZE_PX)
  })
  useEffect(() => registerEditorOnly(marker.current), [])
  useEffect(() => {
    const ray = new Raycaster()
    const cursor = el.style.cursor
    el.style.cursor = 'crosshair'
    const locate = (ev: MouseEvent) =>
      computeDropPoint(
        ray,
        camera,
        getPlacementSurfaces(),
        el.getBoundingClientRect(),
        ev.clientX,
        ev.clientY,
      )
    const move = (ev: PointerEvent) => {
      const p = locate(ev)
      marker.current.position.copy(p)
      marker.current.visible = true
      invalidate()
    }
    const leave = () => {
      marker.current.visible = false
      invalidate()
    }
    const intercept = (ev: MouseEvent) => {
      if (ev.button !== 0) return
      ev.stopImmediatePropagation()
      if (ev.type === 'click') onPoint(locate(ev))
    }
    const finish = (ev: KeyboardEvent) => {
      if (
        ev
          .composedPath()
          .some(
            (el) =>
              el instanceof HTMLElement &&
              (el.isContentEditable ||
                el.matches('input,textarea,select,button')),
          )
      )
        return
      if (ev.key !== 'Enter' && ev.key !== 'Escape' && ev.key !== 'Tab') return
      ev.preventDefault()
      ev.stopImmediatePropagation()
      if (ev.key === 'Escape' && onCancel) onCancel()
      else onFinish()
    }
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerleave', leave)
    el.addEventListener('pointerdown', intercept, true)
    el.addEventListener('pointerup', intercept, true)
    el.addEventListener('click', intercept, true)
    const off = registerShortcuts('tool', finish)
    return () => {
      el.style.cursor = cursor
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerleave', leave)
      el.removeEventListener('pointerdown', intercept, true)
      el.removeEventListener('pointerup', intercept, true)
      el.removeEventListener('click', intercept, true)
      off()
    }
  }, [camera, el, invalidate, onFinish, onPoint, onCancel])
  return (
    <mesh ref={marker} visible={false} renderOrder={10000}>
      <circleGeometry args={[0.5, 24]} />
      <meshBasicMaterial
        color="#ffb338"
        toneMapped={false}
        depthTest={false}
        depthWrite={false}
      />
    </mesh>
  )
}
