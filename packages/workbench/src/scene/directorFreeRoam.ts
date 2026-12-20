import {Euler, Vector3} from 'three'
import type {PerspectiveCamera} from 'three'
import {registerShortcuts} from './interaction'

export const FREE_ROAM_DEFAULT_SPEED = 3
export const FREE_ROAM_MIN_SPEED = 0.5
export const FREE_ROAM_MAX_SPEED = 20
const FAST_MULTIPLIER = 3
const LOOK_SENSITIVITY = 0.0022
const MAX_PITCH = Math.PI / 2 - 0.01
const MAX_FRAME_DELTA = 0.1
const MOVEMENT_CODES = new Set([
  'KeyW',
  'KeyS',
  'KeyA',
  'KeyD',
  'KeyQ',
  'KeyE',
  'ShiftLeft',
  'ShiftRight',
])
const BLOCKED_POINTER_EVENTS = [
  'pointerdown',
  'pointermove',
  'pointerup',
  'pointercancel',
  'click',
  'dblclick',
  'contextmenu',
  'mousedown',
  'mouseup',
] as const

type FreeRoamControls = {
  target: Vector3
  enabled: boolean
  minDistance?: number
  update: () => void
}

type DirectorFreeRoamOptions = {
  camera: PerspectiveCamera
  canvas: HTMLCanvasElement
  controls: FreeRoamControls
  getSpeed: () => number
  onSpeedChange: (speed: number) => void
  onExit: () => void
  invalidate: () => void
}

export type DirectorFreeRoamSession = {
  step: (deltaSeconds: number) => boolean
  stop: () => void
}

function clampSpeed(speed: number) {
  if (!Number.isFinite(speed)) return FREE_ROAM_DEFAULT_SPEED
  return Math.min(FREE_ROAM_MAX_SPEED, Math.max(FREE_ROAM_MIN_SPEED, speed))
}

export function adjustFreeRoamSpeed(speed: number, wheelDelta: number) {
  if (!Number.isFinite(speed)) return clampSpeed(speed)
  if (!Number.isFinite(wheelDelta) || wheelDelta === 0) return speed
  return clampSpeed(speed * Math.exp(-wheelDelta * 0.003))
}

export function requestFreeRoamPointerLock(
  canvas: HTMLCanvasElement,
  shouldKeepLock: () => boolean,
) {
  const request = canvas.requestPointerLock as
    | (() => Promise<void> | void)
    | undefined
  if (!request) return
  try {
    const pending = request.call(canvas)
    if (pending && typeof pending.catch === 'function') {
      const releaseIfInactive = () => {
        if (shouldKeepLock()) return
        const document = canvas.ownerDocument
        if (
          document.pointerLockElement === canvas &&
          typeof document.exitPointerLock === 'function'
        )
          document.exitPointerLock()
      }
      void pending.then(releaseIfInactive, () => undefined)
    }
  } catch {
    return
  }
}

export function startDirectorFreeRoam({
  camera,
  canvas,
  controls,
  getSpeed,
  onSpeedChange,
  onExit,
  invalidate,
}: DirectorFreeRoamOptions): DirectorFreeRoamSession {
  const document = canvas.ownerDocument
  const window = document.defaultView
  const keys = new Set<string>()
  const rotation = new Euler().setFromQuaternion(camera.quaternion, 'YXZ')
  const forward = new Vector3()
  const right = new Vector3()
  const displacement = new Vector3()
  const orbitDistance = Math.max(
    controls.minDistance || 0.1,
    camera.position.distanceTo(controls.target),
  )
  let yaw = rotation.y
  let pitch = Math.max(-MAX_PITCH, Math.min(MAX_PITCH, rotation.x))
  let speed = clampSpeed(getSpeed())
  let stopped = false
  let hadPointerLock = document.pointerLockElement === canvas
  let unlockedPointerActive = false

  controls.enabled = false

  const syncTarget = () => {
    camera.updateMatrixWorld()
    camera.getWorldDirection(forward)
    controls.target
      .copy(camera.position)
      .addScaledVector(forward, orbitDistance)
  }

  const applyLook = (movementX: number, movementY: number) => {
    yaw -= movementX * LOOK_SENSITIVITY
    pitch = Math.max(
      -MAX_PITCH,
      Math.min(MAX_PITCH, pitch - movementY * LOOK_SENSITIVITY),
    )
    camera.quaternion.setFromEuler(rotation.set(pitch, yaw, 0, 'YXZ'))
    syncTarget()
    invalidate()
  }

  const onPointerMove = (event: MouseEvent) => {
    if (document.pointerLockElement !== canvas) {
      if (event.target !== canvas) {
        unlockedPointerActive = false
        return
      }
      if (!unlockedPointerActive) {
        unlockedPointerActive = true
        return
      }
    }
    event.preventDefault()
    event.stopImmediatePropagation()
    if (event.movementX === 0 && event.movementY === 0) return
    applyLook(event.movementX, event.movementY)
  }

  const blockPointer = (event: Event) => {
    const locked = document.pointerLockElement === canvas
    const allowedControl =
      !locked &&
      event.target instanceof Element &&
      !!event.target.closest('.cs-free-roam-hud, .cs-free-roam-toggle')
    if (allowedControl) return
    event.preventDefault()
    event.stopImmediatePropagation()
  }

  const onWheel = (event: WheelEvent) => {
    event.preventDefault()
    event.stopImmediatePropagation()
    if (event.deltaY === 0) return
    speed = adjustFreeRoamSpeed(speed, event.deltaY)
    onSpeedChange(speed)
  }

  const onKeyDown = (event: KeyboardEvent) => {
    event.stopImmediatePropagation()
    if (event.key === 'Escape' || event.code === 'Escape') {
      event.preventDefault()
      clearKeys()
      onExit()
      return
    }
    if (event.metaKey || event.ctrlKey || event.altKey) return
    event.preventDefault()
    if (!MOVEMENT_CODES.has(event.code)) return
    keys.add(event.code)
    invalidate()
  }

  const onKeyUp = (event: KeyboardEvent) => {
    keys.delete(event.code)
  }

  const clearKeys = () => {
    keys.clear()
  }

  const onPointerLockChange = () => {
    const locked = document.pointerLockElement === canvas
    if (hadPointerLock && !locked) onExit()
    hadPointerLock = locked
  }

  const offKeyDown = registerShortcuts('tool', onKeyDown)
  window?.addEventListener('mousemove', onPointerMove, {capture: true})
  window?.addEventListener('keyup', onKeyUp, {capture: true})
  window?.addEventListener('blur', clearKeys)
  canvas.addEventListener('wheel', onWheel, {capture: true, passive: false})
  for (const type of BLOCKED_POINTER_EVENTS) {
    window?.addEventListener(type, blockPointer, {capture: true})
  }
  document.addEventListener('pointerlockchange', onPointerLockChange)

  return {
    step(deltaSeconds) {
      if (stopped) return false
      if (!Number.isFinite(deltaSeconds) || deltaSeconds <= 0) return false
      const dt = Math.min(Math.max(deltaSeconds, 0), MAX_FRAME_DELTA)
      const forwardInput = Number(keys.has('KeyW')) - Number(keys.has('KeyS'))
      const sideInput = Number(keys.has('KeyD')) - Number(keys.has('KeyA'))
      const verticalInput = Number(keys.has('KeyE')) - Number(keys.has('KeyQ'))
      if (forwardInput === 0 && sideInput === 0 && verticalInput === 0) {
        return false
      }
      displacement.set(0, 0, 0)
      if (forwardInput !== 0 || sideInput !== 0) {
        forward.set(-Math.sin(yaw), 0, -Math.cos(yaw))
        right.set(Math.cos(yaw), 0, -Math.sin(yaw))
        displacement
          .addScaledVector(forward, forwardInput)
          .addScaledVector(right, sideInput)
      }
      displacement.y += verticalInput
      displacement.normalize()
      const fast = keys.has('ShiftLeft') || keys.has('ShiftRight')
      camera.position.addScaledVector(
        displacement,
        speed * (fast ? FAST_MULTIPLIER : 1) * dt,
      )
      syncTarget()
      return true
    },
    stop() {
      if (stopped) return
      stopped = true
      offKeyDown()
      window?.removeEventListener('mousemove', onPointerMove, {capture: true})
      window?.removeEventListener('keyup', onKeyUp, {capture: true})
      window?.removeEventListener('blur', clearKeys)
      canvas.removeEventListener('wheel', onWheel, {capture: true})
      for (const type of BLOCKED_POINTER_EVENTS) {
        window?.removeEventListener(type, blockPointer, {capture: true})
      }
      document.removeEventListener('pointerlockchange', onPointerLockChange)
      clearKeys()
      syncTarget()
      controls.update()
      invalidate()
    },
  }
}
