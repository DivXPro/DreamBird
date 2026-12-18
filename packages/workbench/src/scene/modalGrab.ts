import {beginInteraction, registerShortcuts} from './interaction'
import {editNumber} from './viewportKeymap'
import {useThree} from '@react-three/fiber'
import {getWorkbenchSync} from '@dreamerbird/core'
import type {IScrub} from '@dreamerbird/core'
import {useCallback, useEffect, useRef, useState} from 'react'
import {Plane, Quaternion, Raycaster, Vector2, Vector3} from 'three'
import type {Object3D} from 'three'
import type {ProjectUserEditing} from './projectUserEditing'
import {readSettings, setTransformStatus} from './viewportSettings'
import {snapPoint} from './viewportSnap'
import {
  constrain,
  resolveTransform,
  type ModalDelta,
  type TransformMode,
} from './modalTransform'

export type {ModalDelta} from './modalTransform'

export type ModalGrabStart = {
  openScrub?: (onInterrupted: () => void) => IScrub | undefined
  startPos: Vector3
  dragging: boolean
  initialPointer?: {x: number; y: number}
  mode?: TransformMode
  orientation?: Quaternion
  exclude?: readonly Object3D[]
  capture: (scrub: IScrub, worldPos: Vector3, delta: ModalDelta) => void
  onEnd?: (committed: boolean) => void
}

let activeSession: ((commit: boolean) => void) | null = null

export function grabInProgress() {
  return !!activeSession
}

/** A pointer press consumed by the modal must not subsequently select or open
 * the context menu of whatever happens to be underneath the pointer. */
function consumeClick(type: 'click' | 'contextmenu') {
  const controller = new AbortController()
  const options = {capture: true, once: true, signal: controller.signal}
  window.addEventListener(
    type,
    (event) => {
      event.preventDefault()
      event.stopImmediatePropagation()
      controller.abort()
    },
    options,
  )
  window.addEventListener('pointerdown', () => controller.abort(), options)
}

/** Object, path and pose edits share one modal and a single Workbench undo step. */
export function useModalGrab(
  editing: ProjectUserEditing,
  interactionMode: 'object' | 'path' | 'pose' = 'object',
) {
  const camera = useThree((s) => s.camera)
  const gl = useThree((s) => s.gl)
  const scene = useThree((s) => s.scene)
  const invalidate = useThree((s) => s.invalidate)
  const [active, setActive] = useState(false)
  const endRef = useRef<((commit: boolean) => void) | null>(null)
  const cancel = useCallback(() => endRef.current?.(false), [])
  useEffect(() => cancel, [cancel, camera, editing, gl])

  const start = useCallback(
    (opts: ModalGrabStart): boolean => {
      if (activeSession || editing.readOnly) return false
      const studio = getWorkbenchSync()
      if (!studio) return false

      const {mode = 'translate', startPos, initialPointer} = opts
      const canvas = gl.domElement
      const settings = readSettings(canvas)
      const local = settings.orientation === 'local'
      const interaction = beginInteraction({
        tool: mode,
        mode: interactionMode,
        element: canvas,
        cancel: () => end(false),
        confirm: () => end(true),
      })
      if (!interaction) return false
      const scrub = opts.openScrub ? opts.openScrub(cancel) : studio.scrub()
      if (!scrub) {
        interaction.end()
        return false
      }
      const canEdit = editing.guard()
      const view = camera.getWorldDirection(new Vector3()).negate()
      const plane = new Plane().setFromNormalAndCoplanarPoint(view, startPos)
      const raycaster = new Raycaster()
      const rect = canvas.getBoundingClientRect()
      const ndc = startPos.clone().project(camera)
      const center = new Vector2(
        rect.left + ((ndc.x + 1) * rect.width) / 2,
        rect.top + ((1 - ndc.y) * rect.height) / 2,
      )
      const intersect = (pointer: Vector2) => {
        raycaster.setFromCamera(
          new Vector2(
            ((pointer.x - rect.left) / rect.width) * 2 - 1,
            1 - ((pointer.y - rect.top) / rect.height) * 2,
          ),
          camera,
        )
        return raycaster.ray.intersectPlane(plane, new Vector3())
      }
      const pointer = initialPointer
        ? new Vector2(initialPointer.x, initialPointer.y)
        : center.clone()
      const anchor = (initialPointer && intersect(pointer)) || startPos
      const translation = new Vector3()
      const radial = pointer.clone().sub(center)
      const radius = radial.length()
      let angle = 0
      let scale = 1
      let constraint: ReturnType<typeof constrain>
      let digits = ''
      let sampled = false
      let moved = false
      let finished = false
      let fine = false
      let ctrl = false

      const end = (commit: boolean) => {
        if (finished) return
        finished = true
        interaction.end()
        offCancel()
        window.removeEventListener('pointermove', onMove)
        window.removeEventListener('pointerdown', onDown, true)
        window.removeEventListener('pointerup', onUp, true)
        window.removeEventListener('pointercancel', cancel, true)
        window.removeEventListener('blur', cancel)
        offKey()
        window.removeEventListener('keyup', onModifier, true)
        window.removeEventListener('contextmenu', onCtxMenu, true)
        activeSession = null
        endRef.current = null
        setActive(false)
        setTransformStatus(canvas, null)
        const committed =
          commit && moved && Number.isFinite(Number(digits)) && canEdit()
        if (committed) scrub.commit()
        else scrub.discard()
        opts.onEnd?.(committed)
        invalidate()
      }

      const apply = () => {
        if (!canEdit()) return end(false)
        const snap = settings.snap !== ctrl
        const target =
          mode === 'translate' &&
          snap &&
          settings.snapTarget !== 'increment' &&
          !digits &&
          sampled
            ? snapPoint(
                scene,
                camera,
                canvas,
                pointer.x,
                pointer.y,
                settings.snapTarget,
                opts.exclude,
              )?.sub(startPos)
            : undefined
        const valid = Number.isFinite(Number(digits))
        const result = resolveTransform({
          mode,
          constraint,
          translation,
          up: new Vector3(0, 1, 0).transformDirection(camera.matrixWorld),
          angle,
          scale,
          view,
          fine,
          target,
          basis:
            (constraint?.local ?? local) && opts.orientation
              ? opts.orientation
              : new Quaternion(),
          digits: valid ? digits : '',
          step: settings.step,
          snap:
            snap &&
            (mode !== 'translate' || settings.snapTarget === 'increment'),
        })
        setTransformStatus(canvas, {
          modal: true,
          mode,
          axis: result.axis,
          value: valid ? result.value : digits,
          fine,
          snap,
        })
        if (!valid || (!result.moved && !moved)) return
        moved = result.moved
        opts.capture(
          scrub,
          startPos.clone().add(result.delta.translation),
          result.delta,
        )
        invalidate()
      }

      const onMove = (ev: PointerEvent) => {
        pointer.set(ev.clientX, ev.clientY)
        if (
          opts.dragging &&
          !sampled &&
          initialPointer &&
          pointer.distanceTo(initialPointer) < 3
        )
          return
        const hit = intersect(pointer)
        if (hit) translation.copy(hit).sub(anchor)
        const next = pointer.clone().sub(center)
        if (radius < 4) {
          // With no radial baseline, map horizontal motion to rotation
          // and an up/right drag to growth, avoiding a zero denominator.
          const dx = pointer.x - (initialPointer?.x ?? center.x)
          const dy = pointer.y - (initialPointer?.y ?? center.y)
          angle = dx / 100
          scale = 1 + (dx - dy) / 200
        } else {
          if (next.lengthSq() && radial.lengthSq())
            angle -= Math.atan2(radial.cross(next), radial.dot(next))
          scale = next.length() / radius
        }
        radial.copy(next)
        sampled = true
        fine = ev.shiftKey
        ctrl = ev.ctrlKey
        apply()
      }

      const onDown = (ev: PointerEvent) => {
        if (ev.button !== 2 && (opts.dragging || ev.button !== 0)) return
        ev.stopImmediatePropagation()
        ev.preventDefault()
        consumeClick(ev.button === 2 ? 'contextmenu' : 'click')
        end(ev.button === 0)
      }
      const onUp = (ev: PointerEvent) => {
        if (opts.dragging && ev.button === 0) end(true)
      }
      const onModifier = (ev: KeyboardEvent) => {
        if (ev.key !== 'Control' && ev.key !== 'Shift') return
        fine = ev.shiftKey
        ctrl = ev.ctrlKey
        apply()
      }
      const onKey = (ev: KeyboardEvent) => {
        if (ev.isComposing || ev.metaKey || ev.altKey) return
        if (ev.key === 'Control' || ev.key === 'Shift') return onModifier(ev)
        const confirm = ev.code === 'Enter' || ev.code === 'NumpadEnter'
        if (ev.code === 'Escape' || confirm) {
          ev.preventDefault()
          ev.stopImmediatePropagation()
          end(confirm)
          return
        }
        const axis = ['KeyX', 'KeyY', 'KeyZ'].indexOf(ev.code)
        if (axis !== -1 && !ev.repeat) {
          constraint = constrain(constraint, axis, ev.shiftKey, local)
        } else {
          const next = editNumber(digits, ev.key)
          if (next !== undefined) digits = next
        }
        // Prevent delete, undo, mode switching etc. from invalidating the
        // baseline before this transaction has finished.
        ev.preventDefault()
        ev.stopImmediatePropagation()
        ctrl = ev.ctrlKey
        apply()
      }
      const onCtxMenu = (ev: Event) => {
        ev.preventDefault()
        ev.stopImmediatePropagation()
        end(false)
      }

      const offCancel = editing.onCancel(() => end(false))
      activeSession = end
      endRef.current = end
      setActive(true)
      window.addEventListener('pointermove', onMove)
      window.addEventListener('pointerdown', onDown, true)
      window.addEventListener('pointerup', onUp, true)
      window.addEventListener('pointercancel', cancel, true)
      window.addEventListener('blur', cancel)
      const offKey = registerShortcuts('capture', onKey)
      window.addEventListener('keyup', onModifier, true)
      window.addEventListener('contextmenu', onCtxMenu, true)
      apply()
      return true
    },
    [camera, cancel, editing, gl, invalidate, scene, interactionMode],
  )

  return {start, active, cancel}
}
