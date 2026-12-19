import {nanoid} from 'nanoid/non-secure'
import {findPropertyKeyframeAtPosition} from '../runtime'
import {getTrackIdForPath} from './agent/keyframeTracks'
import {
  sharedUiEditing,
  type SharedUiEditing,
  type SharedUiEdit,
} from './collaboration/sharedUiEditing'
import {
  beginInteraction,
  registerShortcuts,
  getInteractionSnapshot,
} from './interaction'
import {getWorkbenchSync, val} from '@dreamerbird/core'
import type {IScrub, ISheet, ISheetObject} from '@dreamerbird/core'
import {Euler, MathUtils, Matrix4, Quaternion, Vector3} from 'three'
import type {Object3D, PerspectiveCamera} from 'three'
import type {ProjectUserEditing} from './projectUserEditing'

export function isMouseWheel(event: WheelEvent): boolean {
  return (
    event.deltaMode !== WheelEvent.DOM_DELTA_PIXEL ||
    (Number.isInteger(event.deltaY) && Math.abs(event.deltaY) >= 50)
  )
}

export type CameraMotion =
  | {motion: 'orbit'; deltaTheta: number; deltaPhi: number}
  | {motion: 'pan'; deltaX: number; deltaY: number}
  | {motion: 'dolly'; delta: number}

export type CameraNavigation = {
  cameraKey: string
  navigate: (motion: CameraMotion) => boolean | Promise<boolean>
}

type Motion = CameraMotion['motion']
type Gesture = {
  scrub?: IScrub
  shared?: SharedUiEditing
  base: number
  canEdit: () => boolean
  time: number
  motion: Motion
}

const up = new Vector3(0, 1, 0)
const minDistance = 0.1

function nearestAngle(value: number, previous: number) {
  const turn = 2 * Math.PI
  return value + turn * Math.round((previous - value) / turn)
}

// XYZ 欧拉角有两组等价解。选取靠近上一帧的解，避免关键帧插值绕行一周。
function updateRotation(rotation: Euler, orientation: Quaternion) {
  const {x, y, z} = rotation
  rotation.setFromQuaternion(orientation, 'XYZ')
  const a = nearestAngle(rotation.x, x)
  const b = nearestAngle(rotation.y, y)
  const c = nearestAngle(rotation.z, z)
  const d = nearestAngle(rotation.x + Math.PI, x)
  const e = nearestAngle(Math.PI - rotation.y, y)
  const f = nearestAngle(rotation.z + Math.PI, z)
  if (Math.hypot(a - x, b - y, c - z) <= Math.hypot(d - x, e - y, f - z)) {
    rotation.set(a, b, c)
  } else {
    rotation.set(d, e, f)
  }
}

export function bindCameraViewNavigation({
  canvas,
  camera,
  object,
  sheet,
  editing,
  target,
  aim,
  frameHeight,
  invalidate,
}: {
  canvas: HTMLCanvasElement
  camera: PerspectiveCamera
  object: ISheetObject<any>
  sheet: ISheet
  editing: ProjectUserEditing
  target: Vector3
  aim: Object3D | null
  frameHeight: number
  invalidate: () => void
}) {
  const {sequence} = sheet
  const position = new Vector3()
  const direction = new Vector3()
  const pivot = new Vector3()
  const orientation = new Quaternion()
  const delta = new Quaternion()
  const rotation = new Euler()
  const matrix = new Matrix4()
  const offset = new Vector3()
  let distance = 0
  let gesture: Gesture | null = null
  let drag: {id: number; x: number; y: number; motion: Motion} | null = null
  let owner: ReturnType<typeof beginInteraction>
  function acquire(motion: Motion) {
    owner ??= beginInteraction({
      mode: 'camera',
      tool: 'camera.' + motion,
      cancel,
      confirm: commit,
    })
    return owner?.active()
  }
  let wheelTimer: number | undefined

  function canNavigate() {
    const api = sharedUiEditing(object)
    return api ? api.ready() && api.accepts('camera') : !editing.readOnly
  }

  // Keep a shared preview on the Three camera only. The authority receives
  // one batch for the entire gesture, including any animated components.
  function submit(api: SharedUiEditing, base: number, motion: Motion) {
    const edits: SharedUiEdit[] = []
    const at = sequence.position
    const time = sequence.closestGridPosition(at)
    function append(field: 'position' | 'rotation', vector: Vector3 | Euler) {
      for (const axis of ['x', 'y', 'z'] as const) {
        const path = field + '.' + axis
        const value = vector[axis]
        const pointer = object.props[field][axis]
        const sequenced = !!getTrackIdForPath(pointer, [field, axis])
        const key =
          sequenced &&
          findPropertyKeyframeAtPosition(
            sequence.getKeyframes(pointer),
            at,
            time,
          )
        const args = !sequenced
          ? [path, value]
          : key
            ? ['key', path, key.id, value]
            : ['add_key', path, nanoid(16), time, value]
        edits.push({object, operation: 'camera', args})
      }
    }
    append('position', position)
    if (motion === 'orbit' && !aim) append('rotation', rotation)
    return api.submit(edits, base)
  }

  function finish(commit: boolean) {
    window.clearTimeout(wheelTimer)
    const release = owner
    owner = undefined
    const current = gesture
    gesture = null
    const pointer = drag
    drag = null
    if (pointer && canvas.hasPointerCapture(pointer.id))
      canvas.releasePointerCapture(pointer.id)
    release?.end()
    if (!current) return
    const valid =
      commit && current.canEdit() && current.time === sequence.position
    if (current.shared) {
      const {position: p, rotation: r} = object.value
      camera.position.set(p.x, p.y, p.z)
      if (!aim) camera.rotation.set(r.x, r.y, r.z)
      if (valid) void submit(current.shared, current.base, current.motion)
      else distance = 0
    } else if (valid) current.scrub?.commit()
    else {
      current.scrub?.discard()
      distance = 0
    }
    invalidate()
  }
  const cancel = () => finish(false)
  const commit = () => finish(true)

  function prepare() {
    if (val(sequence.pointer.playing)) sequence.pause()
    const value = object.value
    const p = value.position
    const r = value.rotation
    if (position.x !== p.x || position.y !== p.y || position.z !== p.z)
      distance = 0
    position.set(p.x, p.y, p.z)
    rotation.set(r.x, r.y, r.z, 'XYZ')
    orientation.setFromEuler(rotation)
    if (aim) {
      aim.getWorldPosition(pivot)
      orientation.setFromRotationMatrix(matrix.lookAt(position, pivot, up))
      distance = Math.max(minDistance, position.distanceTo(pivot))
    } else if (!distance) {
      // 沿光轴取旋转中心，启用锁定时保留原构图和相机滚转角。
      direction.set(0, 0, -1).applyQuaternion(orientation)
      offset.subVectors(target, position)
      const depth = offset.dot(direction)
      distance = depth > minDistance ? depth : Math.max(1, offset.length())
    }
  }

  function start(motion: Motion) {
    const studio = getWorkbenchSync()
    if (!studio || !canNavigate() || !acquire(motion)) return
    const shared = sharedUiEditing(object)
    const base = shared?.revision() ?? 0
    prepare()
    gesture = {
      scrub: shared ? undefined : studio.scrub(),
      shared,
      base,
      canEdit: shared
        ? () =>
            shared.ready() &&
            shared.accepts('camera') &&
            shared.revision() === base
        : editing.guard(),
      time: sequence.position,
      motion,
    }
  }

  function move(motion: Motion, x: number, y: number) {
    if ((!x && !y) || (motion === 'dolly' && !y)) return
    if (gesture && gesture.motion !== motion) commit()
    if (!gesture) start(motion)
    if (!gesture) return
    if (!gesture.canEdit() || sequence.position !== gesture.time) {
      cancel()
      return
    }
    const apply = transform(fromPixels(motion, x, y))
    if (gesture.shared) {
      camera.position.copy(position)
      if (!aim && motion === 'orbit') camera.rotation.copy(rotation)
    } else gesture.scrub?.capture(apply)
    invalidate()
  }

  function fromPixels(motion: Motion, x: number, y: number): CameraMotion {
    if (motion === 'orbit') {
      const speed = (2 * Math.PI) / canvas.clientHeight
      return {motion, deltaTheta: x * speed, deltaPhi: y * speed}
    }
    if (motion === 'pan') {
      const scale =
        (2 * distance * Math.tan(MathUtils.degToRad(camera.fov / 2))) /
        frameHeight
      return {motion, deltaX: x * scale, deltaY: -y * scale}
    }
    return {
      motion,
      delta: distance * (1 - Math.exp(MathUtils.clamp(y / 1000, -1, 1))),
    }
  }

  function transform(args: CameraMotion): Parameters<IScrub['capture']>[0] {
    direction.set(0, 0, -1).applyQuaternion(orientation)
    if (args.motion === 'orbit') {
      pivot.copy(position).addScaledVector(direction, distance)
      orientation.premultiply(delta.setFromAxisAngle(up, args.deltaTheta))
      orientation.multiply(
        delta.setFromAxisAngle(offset.set(1, 0, 0), args.deltaPhi),
      )
      direction.set(0, 0, -1).applyQuaternion(orientation)
      position.copy(pivot).addScaledVector(direction, -distance)
      updateRotation(rotation, orientation)
    } else if (args.motion === 'pan') {
      position.add(
        offset.set(args.deltaX, args.deltaY, 0).applyQuaternion(orientation),
      )
      if (aim) {
        aim.getWorldPosition(pivot)
        distance = Math.max(minDistance, position.distanceTo(pivot))
        orientation.setFromRotationMatrix(matrix.lookAt(position, pivot, up))
      }
    } else {
      const next = Math.max(minDistance, distance - args.delta)
      position.addScaledVector(direction, distance - next)
      distance = next
    }
    return ({set}) => {
      set(object.props.position, {x: position.x, y: position.y, z: position.z})
      if (args.motion === 'orbit' && !aim) {
        set(object.props.rotation, {
          x: rotation.x,
          y: rotation.y,
          z: rotation.z,
        })
      }
    }
  }

  function onDown(event: PointerEvent) {
    if (event.button !== 1 || !canNavigate() || drag) return
    event.preventDefault()
    const motion =
      event.ctrlKey || event.metaKey
        ? 'dolly'
        : event.shiftKey
          ? 'pan'
          : 'orbit'
    if (!acquire(motion)) return
    canvas.setPointerCapture(event.pointerId)
    drag = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      motion:
        event.ctrlKey || event.metaKey
          ? 'dolly'
          : event.shiftKey
            ? 'pan'
            : 'orbit',
    }
  }
  function onMove(event: PointerEvent) {
    if (!drag || drag.id !== event.pointerId) return
    const {motion, x, y} = drag
    drag.x = event.clientX
    drag.y = event.clientY
    move(
      motion,
      event.clientX - x,
      (event.clientY - y) * (motion === 'dolly' ? 4 : 1),
    )
  }
  function onUp(event: PointerEvent) {
    if (drag?.id === event.pointerId) finish(event.type === 'pointerup')
  }
  function onWheel(event: WheelEvent) {
    if (!canNavigate()) return
    event.preventDefault()
    event.stopPropagation()
    if (drag) return
    if (event.ctrlKey || isMouseWheel(event)) {
      move(
        'dolly',
        0,
        event.deltaY * (event.ctrlKey ? 6 : event.deltaMode ? 32 : 1),
      )
    } else {
      move(event.shiftKey ? 'pan' : 'orbit', event.deltaX, event.deltaY)
    }
    window.clearTimeout(wheelTimer)
    wheelTimer = window.setTimeout(commit, 180)
  }
  function onKey(event: KeyboardEvent) {
    if (!owner?.active()) return
    if (event.key === 'Escape') {
      event.preventDefault()
      cancel()
    } else if (!drag || event.ctrlKey || event.metaKey) commit()
  }

  const offCancel = editing.onCancel(cancel)
  const controller = new AbortController()
  const {signal} = controller
  window.addEventListener('pointerdown', commit, {capture: true, signal})
  const offKey = registerShortcuts('capture', onKey)
  window.addEventListener('blur', commit, {signal})
  canvas.addEventListener('pointerdown', onDown, {capture: true, signal})
  canvas.addEventListener('pointermove', onMove, {signal})
  canvas.addEventListener('pointerup', onUp, {signal})
  canvas.addEventListener('pointercancel', onUp, {signal})
  canvas.addEventListener('lostpointercapture', onUp, {signal})
  canvas.addEventListener('wheel', onWheel, {
    capture: true,
    passive: false,
    signal,
  })
  function navigate(args: CameraMotion) {
    const studio = getWorkbenchSync()
    if (gesture || drag || !studio || getInteractionSnapshot().busy)
      return false
    const shared = sharedUiEditing(object)
    if (shared && !canNavigate()) return false
    prepare()
    const apply = transform(args)
    if (shared) return submit(shared, shared.revision(), args.motion)
    studio.transaction(apply)
    invalidate()
    return true
  }

  function dispose() {
    controller.abort()
    offKey()
    offCancel()
    cancel()
  }
  return {navigate, dispose}
}
