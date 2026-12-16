import type {ISheetObject} from '@dreamerbird/core'
import {beginInteraction, getInteractionSnapshot} from '../interaction'
import {prism} from '@dreamerbird/dataverse'
import {usePrism} from '@dreamerbird/react'
import {useFrame, useThree} from '@react-three/fiber'
import {useLayoutEffect, useRef} from 'react'
import {Matrix4, Plane, Raycaster, Vector2, Vector3, type Object3D} from 'three'
import {useProjectUserEditing} from '../projectUserEditing'
import {
  moveMotionKey,
  readMotion,
  sampleMotion,
  type MotionKey,
  type Point,
} from './trajectoryModel'

const svgNS = 'http://www.w3.org/2000/svg'

// Project an editor-only SVG into the canvas host. Its handles receive native
// pointer events without hitting geometry, selection tools or orbit controls.
export function MotionPath({
  object,
  node,
}: {
  object: ISheetObject<any>
  node: Object3D
}) {
  const curves = usePrism(() => {
    const tracks = readMotion(object)
    // A seek may re-evaluate the fallback props while dragging. Keep the
    // captured handle mounted until a track or its static value changes.
    return prism.memo(
      'positionCurves',
      () => tracks,
      tracks.map(({keys, fallback}) => (keys.length ? keys : fallback)),
    )
  }, [object])
  const canvas = useThree((s) => s.gl.domElement)
  const camera = useThree((s) => s.camera)
  const invalidate = useThree((s) => s.invalidate)
  const editing = useProjectUserEditing(object.address.projectId)
  const draw = useRef<() => void>(() => {})
  useFrame(() => draw.current())

  useLayoutEffect(() => {
    const host = canvas.parentElement
    const original = sampleMotion(curves)
    if (!host || !original.keys.length) return
    const overlay = document.createElementNS(svgNS, 'svg')
    overlay.style.cssText =
      'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;overflow:hidden;z-index:4'
    overlay.dataset.motionPath = object.address.objectKey
    const line = document.createElementNS(svgNS, 'path')
    line.style.cssText = 'stroke:#49d1ff;stroke-width:2;fill:none'
    overlay.appendChild(line)
    const sequence = object.sheet.sequence
    let current = original
    const ray = new Raycaster()
    const plane = new Plane()
    const inverse = new Matrix4()
    const point = new Vector3()
    let drag:
      | {
          id: number
          end: () => void
          key: MotionKey
          start: Vector3
          value?: Partial<Point>
        }
      | undefined
    function cursor(event: PointerEvent) {
      const rect = canvas.getBoundingClientRect()
      const x = (event.clientX - rect.left) / rect.width
      const y = (event.clientY - rect.top) / rect.height
      ray.setFromCamera(new Vector2(2 * x - 1, 1 - 2 * y), camera)
      return ray.ray.intersectPlane(plane, new Vector3())?.applyMatrix4(inverse)
    }
    function cancel() {
      if (!drag) return
      const {id, end} = drag
      drag = undefined
      end()
      if (overlay.hasPointerCapture(id)) overlay.releasePointerCapture(id)
      current = original
      invalidate()
    }
    const markers = original.keys.map((key) => {
      const marker = document.createElementNS(svgNS, 'circle')
      marker.style.cssText =
        'pointer-events:all;cursor:move;touch-action:none;stroke:#152135;stroke-width:1.5'
      const title = document.createElementNS(svgNS, 'title')
      title.textContent =
        key.position + ' s · ' + key.axes.join(', ').toUpperCase()
      marker.appendChild(title)
      marker.onpointerdown = (event) => {
        if (
          event.button !== 0 ||
          drag ||
          getInteractionSnapshot().busy ||
          editing.readOnly ||
          !node.parent
        )
          return
        event.preventDefault()
        event.stopPropagation()
        sequence.position = key.position
        invalidate()
        const world = node.parent.matrixWorld
        if (!world.determinant()) return
        inverse.copy(world).invert()
        point.copy(key.value).applyMatrix4(world)
        plane.setFromNormalAndCoplanarPoint(
          camera.getWorldDirection(new Vector3()),
          point,
        )
        const start = cursor(event)
        if (!start) return
        overlay.setPointerCapture(event.pointerId)
        const lease = beginInteraction({
          tool: 'animation.path.move',
          element: canvas,
          cancel,
        })
        if (!lease) {
          overlay.releasePointerCapture(event.pointerId)
          return
        }
        drag = {id: event.pointerId, key, start, end: lease.end}
      }
      overlay.appendChild(marker)
      return marker
    })
    overlay.onpointermove = (event) => {
      if (drag?.id !== event.pointerId) return
      const local = cursor(event)
      if (!local) return
      const {key, start} = drag
      const value: Partial<Point> = {}
      for (const axis of key.axes)
        value[axis] = key.value[axis] + (local[axis] - start[axis])
      drag.value = value
      current = sampleMotion(curves, {position: key.position, value})
      invalidate()
    }
    overlay.onpointerup = (event) => {
      if (drag?.id !== event.pointerId) return
      const {key, value} = drag
      cancel()
      if (
        !value ||
        editing.readOnly ||
        !node.parent ||
        sequence.position !== key.position
      )
        return
      if (!key.axes.some((axis) => key.value[axis] !== value[axis])) return
      // Ignore a stale gesture if another edit replaced the key mid-drag.
      const latest = sampleMotion(readMotion(object)).keys.find(
        (k) => k.position === key.position,
      )
      if (
        !latest ||
        key.axes.some(
          (axis) =>
            !latest.axes.includes(axis) ||
            latest.value[axis] !== key.value[axis],
        )
      )
        return
      moveMotionKey(object, key.position, value)
    }
    overlay.onpointercancel = cancel
    overlay.onlostpointercapture = cancel
    function escape(event: KeyboardEvent) {
      if (drag && event.key === 'Escape') {
        event.stopImmediatePropagation()
        event.preventDefault()
        cancel()
      }
    }
    const unsubscribe = editing.onCancel(cancel)
    window.addEventListener('keydown', escape, true)
    window.addEventListener('blur', cancel)
    host.appendChild(overlay)
    draw.current = () => {
      const parent = node.parent
      overlay.style.display = parent ? '' : 'none'
      if (!parent) return
      parent.updateWorldMatrix(true, false)
      camera.updateMatrixWorld()
      const width = canvas.clientWidth,
        height = canvas.clientHeight
      function project(value: Point) {
        point.copy(value).applyMatrix4(parent!.matrixWorld).project(camera)
        if (!(point.z >= -1 && point.z <= 1)) return false
        point.x = ((point.x + 1) * width) / 2
        point.y = ((1 - point.y) * height) / 2
        return true
      }
      let path = '',
        connected = false
      for (const {value, jump} of current.samples) {
        if (!project(value)) {
          connected = false
          continue
        }
        path +=
          (connected && !jump ? 'L' : 'M') +
          point.x.toFixed(1) +
          ' ' +
          point.y.toFixed(1)
        connected = true
      }
      line.setAttribute('d', path)
      current.keys.forEach(({position, value}, index) => {
        const marker = markers[index]
        const visible = project(value)
        marker.style.display = visible ? '' : 'none'
        if (!visible) return
        marker.setAttribute('cx', String(point.x))
        marker.setAttribute('cy', String(point.y))
        const active = sequence.position === position
        marker.setAttribute('r', active ? '7' : '5')
        marker.setAttribute('fill', active ? '#ffd560' : '#cff6ff')
      })
    }
    invalidate()
    return () => {
      draw.current = () => {}
      unsubscribe()
      cancel()
      window.removeEventListener('keydown', escape, true)
      window.removeEventListener('blur', cancel)
      overlay.remove()
    }
  }, [curves, canvas, camera, invalidate, editing, object, node])
  return null
}
